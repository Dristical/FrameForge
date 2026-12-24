import { addMarker, deleteClips, detachAudio, groupClips, ungroupClip, insertFreezeFrame, pasteClips, removeMarker, setTransition, splitAllAt, splitClip, type ClipboardEntry } from '@core/commands';
import { isMedia, type MediaClip, type TransitionType } from '@core/model';
import { frameToMicros, snapToFrame } from '@core/time';
import { newId } from '@core/project';
import { DEFAULT_TRANSITION_US } from '@core/text';
import { clipEnd, forwardTimeAt, touchingPrevious } from '@core/timeline';
import { prepare } from '../media/importer';
import { useEditor } from '../state/editorStore';
import { toast } from '../state/toastStore';

/** Selection ids for transitions are "tr:<clipId>" (the clip the transition leads into). */
export const transitionSelId = (clipId: string) => `tr:${clipId}`;
export const markerSelId = (markerId: string) => `marker:${markerId}`;
export const clipIdsOf = (selection: string[]) => selection.filter((s) => !s.startsWith('tr:') && !s.startsWith('marker:'));

/** M: add a marker at the playhead, or remove the one already there. */
export function toggleMarkerAtPlayhead(timeUs: number) {
  const { doc, dispatch, select } = useEditor.getState();
  if (!doc) return;
  const frame = frameToMicros(1, doc.project.settings.fps);
  const existing = doc.project.markers.find((m) => Math.abs(m.t - timeUs) < frame / 2);
  if (existing) { dispatch(removeMarker(existing.id)); select([]); return; }
  const id = newId('marker');
  if (dispatch(addMarker(timeUs, id))) select([markerSelId(id)]);
}

/** Split selected clips at the playhead, or every clip under it when nothing is selected. */
export function splitAtPlayhead() {
  const { doc, selection, timeUs, dispatch } = useEditor.getState();
  if (!doc) return;
  const ids = clipIdsOf(selection);
  const selected = doc.project.tracks.flatMap((t) => t.clips).filter((c) => ids.includes(c.id) && timeUs > c.start && timeUs < clipEnd(c));
  if (selected.length) selected.forEach((c) => dispatch(splitClip(c.id, timeUs)));
  else dispatch(splitAllAt(timeUs));
}

/** Delete the selection: clips (ripple by default so no gaps are left) or a transition. */
export function deleteSelection(ripple = true) {
  const { selection, dispatch, select } = useEditor.getState();
  const transitions = selection.filter((s) => s.startsWith('tr:'));
  transitions.forEach((s) => dispatch(setTransition(s.slice(3), null)));
  const markers = selection.filter((s) => s.startsWith('marker:'));
  markers.forEach((s) => dispatch(removeMarker(s.slice(7))));
  const ids = clipIdsOf(selection);
  if (ids.length) dispatch(deleteClips(ids, ripple));
  if ((transitions.length || markers.length) && !ids.length) select([]);
}

/**
 * Apply a transition: to the given cut, else the cut before the selected clip, else the cut
 * nearest the playhead on any video track.
 */
export function applyTransition(type: TransitionType, targetClipId?: string): boolean {
  const { doc, selection, timeUs, dispatch, select } = useEditor.getState();
  if (!doc) return false;
  const p = doc.project;
  const cuts = p.tracks.filter((t) => t.kind === 'video').flatMap((track) =>
    track.clips.filter((c) => {
      const prev = touchingPrevious(track, c);
      return isMedia(c) && !!prev && isMedia(prev);
    }));
  let target = targetClipId ? cuts.find((c) => c.id === targetClipId) : undefined;
  if (!target) {
    const sel = selection.map((s) => (s.startsWith('tr:') ? s.slice(3) : s));
    target = cuts.find((c) => sel.includes(c.id));
  }
  if (!target && cuts.length) target = [...cuts].sort((a, b) => Math.abs(a.start - timeUs) - Math.abs(b.start - timeUs))[0];
  if (!target) {
    toast.info('Put two clips next to each other on a track to add a transition between them');
    return false;
  }
  const existing = isMedia(target) ? target.transitionIn?.duration : undefined;
  if (dispatch(setTransition(target.id, { type, duration: existing ?? DEFAULT_TRANSITION_US }))) {
    select([transitionSelId(target.id)]);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- clipboard, freeze, detach

const newClipIds = (n: number) => Array.from({ length: n }, () => `clip_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`);

function selectedEntries(): ClipboardEntry[] {
  const { doc, selection } = useEditor.getState();
  if (!doc) return [];
  const ids = new Set(clipIdsOf(selection));
  return doc.project.tracks.flatMap((track) => track.clips.filter((c) => ids.has(c.id)).map((clip) => ({ trackId: track.id, clip })));
}

export function copySelection(): boolean {
  const entries = selectedEntries();
  if (!entries.length) return false;
  useEditor.getState().setClipboard(entries);
  toast.info(entries.length === 1 ? 'Copied 1 clip' : `Copied ${entries.length} clips`);
  return true;
}

export function cutSelection() {
  if (copySelection()) deleteSelection(true);
}

export function pasteAtPlayhead() {
  const { clipboard, timeUs, dispatch, select } = useEditor.getState();
  if (!clipboard.length) { toast.info('Copy a clip first (Ctrl+C)'); return; }
  const ids = newClipIds(clipboard.length);
  if (dispatch(pasteClips(clipboard, timeUs, ids))) select(ids);
}

/** Duplicate the selection right after itself. */
export function duplicateSelection() {
  const entries = selectedEntries();
  if (!entries.length) return;
  const end = Math.max(...entries.map((e) => clipEnd(e.clip)));
  const ids = newClipIds(entries.length);
  const { dispatch, select } = useEditor.getState();
  if (dispatch(pasteClips(entries, end, ids))) select(ids);
}

/** The single selected media clip, or the video clip under the playhead on the top-most visible track. */
function targetVideoClip(): MediaClip | null {
  const { doc, selection, timeUs } = useEditor.getState();
  if (!doc) return null;
  const all = doc.project.tracks.flatMap((t) => t.clips);
  const sel = all.find((c) => clipIdsOf(selection).includes(c.id));
  if (sel && isMedia(sel)) return sel;
  for (const t of [...doc.project.tracks].reverse()) {
    if (t.kind !== 'video') continue;
    const c = t.clips.find((x) => timeUs >= x.start && timeUs < clipEnd(x));
    if (c && isMedia(c) && doc.project.assets[c.assetId]?.kind === 'video') return c;
  }
  return null;
}

export async function freezeFrameAtPlayhead() {
  const clip = targetVideoClip();
  const { doc, timeUs, dispatch, select } = useEditor.getState();
  if (!doc || !clip || doc.project.assets[clip.assetId]?.kind !== 'video') { toast.info('Put the playhead over a video clip to freeze a frame'); return; }
  if (timeUs < clip.start || timeUs >= clipEnd(clip)) { toast.info('Move the playhead over the clip to freeze a frame'); return; }
  const res = await window.frameforge.extractFrame(clip.assetId, forwardTimeAt(clip, doc.project.assets[clip.assetId]!, snapToFrame(timeUs, doc.project.settings.fps)));
  if (!res.ok) { toast.error(`Couldn't capture the frame: ${res.error.message}`); return; }
  const [freeze, right] = newClipIds(2);
  if (dispatch(insertFreezeFrame(clip.id, timeUs, res.value, { freeze, right }))) {
    void prepare(res.value);
    select([freeze!]);
  }
}

export function detachSelectedAudio() {
  const clip = targetVideoClip();
  if (!clip) { toast.info('Select a video clip to detach its audio'); return; }
  const [id] = newClipIds(1);
  if (useEditor.getState().dispatch(detachAudio(clip.id, id))) useEditor.getState().select([id!]);
}

const newIds = (prefix: string, n: number) => Array.from({ length: n }, () => `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`);

/** Ctrl+G: put the selected clips into one compound clip. */
export function groupSelection() {
  const { selection, dispatch, select } = useEditor.getState();
  const ids = clipIdsOf(selection);
  if (ids.length < 2) { toast.info('Select two or more clips to make a compound clip'); return; }
  const [clipId] = newClipIds(1);
  if (dispatch(groupClips(ids, { compoundId: newIds('group', 1)[0], clipId, trackIds: newIds('track', 1) }))) select([clipId!]);
}

/** Ctrl+Shift+G: put a compound clip's contents back on the timeline. */
export function ungroupSelection() {
  const { doc, selection, dispatch, select } = useEditor.getState();
  const id = clipIdsOf(selection).find((s) => doc?.project.tracks.some((t) => t.clips.some((c) => c.id === s && c.type === 'compound')));
  if (!id || !doc) { toast.info('Select a compound clip to ungroup'); return; }
  const before = new Set(doc.project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  if (dispatch(ungroupClip(id, { trackIds: newIds('track', 8), splitIds: newClipIds(64) }))) {
    const after = useEditor.getState().doc!.project.tracks.flatMap((t) => t.clips.map((c) => c.id));
    select(after.filter((c) => !before.has(c)));
  }
}
