/**
 * Detection tools that run in the main process (FFmpeg / beat analysis) and then apply their
 * result as one undoable command: beat markers, silence removal, scene splits.
 */
import { addMarkers, removeSourceRanges, splitAtSourceTimes } from '@core/commands';
import { isMedia, type MediaClip } from '@core/model';
import { findClip, sourceRangeOf, timelineTimeOf } from '@core/timeline';
import { useEditor } from '../state/editorStore';
import { toast } from '../state/toastStore';

const busy = new Set<string>();

function target(clipId: string): { clip: MediaClip; assetId: string } | null {
  const doc = useEditor.getState().doc;
  const found = doc && findClip(doc.project, clipId);
  if (!found || !isMedia(found.clip)) return null;
  if (found.clip.ramp) { toast.info('Turn off the speed curve first (Speed tab), then try again'); return null; }
  return { clip: found.clip, assetId: found.clip.assetId };
}

async function once<T>(key: string, label: string, work: () => Promise<T>): Promise<T | undefined> {
  if (busy.has(key)) return undefined;
  busy.add(key);
  toast.info(label);
  try { return await work(); } finally { busy.delete(key); }
}

export const isToolBusy = (kind: string, clipId: string) => busy.has(`${kind}:${clipId}`);

/** Mark the beats of a clip's audio on the timeline. */
export async function markBeats(clipId: string) {
  const t = target(clipId);
  if (!t) return;
  const asset = useEditor.getState().doc!.project.assets[t.assetId]!;
  const { from, to } = sourceRangeOf(t.clip, asset);
  await once(`beats:${clipId}`, 'Finding beats…', async () => {
    const r = await window.frameforge.analyzeAudio(t.assetId, 'beats', from, to);
    if (!r.ok) { toast.error(`Couldn't find beats: ${r.error.message}`); return; }
    const { doc, dispatch } = useEditor.getState();
    const now = findClip(doc!.project, clipId)?.clip as MediaClip | undefined;
    if (!now) return;
    const end = now.start + now.duration;
    const times = (r.value.beats ?? []).map((x) => timelineTimeOf(now, asset, x)).filter((x) => x >= now.start && x < end);
    if (!times.length) { toast.info('No clear beats were found in this clip'); return; }
    if (dispatch(addMarkers(times))) toast.success(`Marked ${times.length} beats. Clips now snap to them.`);
  });
}

/** Remove silent stretches from a clip and close the gaps. */
export async function removeSilences(clipId: string, opts: { thresholdDb: number; minSilenceUs: number; padUs: number }) {
  const t = target(clipId);
  if (!t) return;
  const asset = useEditor.getState().doc!.project.assets[t.assetId]!;
  const { from, to } = sourceRangeOf(t.clip, asset);
  await once(`silence:${clipId}`, 'Looking for silences…', async () => {
    const r = await window.frameforge.analyzeAudio(t.assetId, 'silence', from, to, { thresholdDb: opts.thresholdDb, minSilenceUs: opts.minSilenceUs });
    if (!r.ok) { toast.error(`Couldn't check for silences: ${r.error.message}`); return; }
    const ranges = r.value.silences ?? [];
    if (!ranges.length) { toast.info('No silences long enough were found. Try a higher threshold.'); return; }
    const { dispatch } = useEditor.getState();
    const before = useEditor.getState().doc!.project;
    if (dispatch(removeSourceRanges(clipId, ranges, opts.padUs))) {
      const after = useEditor.getState().doc!.project;
      const len = (p: typeof before) => p.tracks.flatMap((x) => x.clips).reduce((m, c) => Math.max(m, c.start + c.duration), 0);
      toast.success(`Removed silences: ${((len(before) - len(after)) / 1e6).toFixed(1)} s shorter. Undo with Ctrl+Z.`);
    }
  });
}

/** Split a video clip wherever the picture cuts to a new shot. */
export async function splitScenes(clipId: string, sensitivity: number) {
  const t = target(clipId);
  if (!t) return;
  const asset = useEditor.getState().doc!.project.assets[t.assetId]!;
  const { from, to } = sourceRangeOf(t.clip, asset);
  await once(`scenes:${clipId}`, 'Finding scene changes…', async () => {
    const r = await window.frameforge.detectScenes(t.assetId, from, to, { sensitivity });
    if (!r.ok) { toast.error(`Couldn't detect scenes: ${r.error.message}`); return; }
    if (!r.value.length) { toast.info('No scene changes were found. Try a higher sensitivity.'); return; }
    if (useEditor.getState().dispatch(splitAtSourceTimes(clipId, r.value))) toast.success(`Split into ${r.value.length + 1} clips at scene changes`);
  });
}
