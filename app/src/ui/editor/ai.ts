/**
 * Local AI actions: every model runs on this computer (main process / AI host). Each action reads
 * the project, asks main for analysis, and applies the result as one undoable command.
 */
import { groupWords, type CaptionLength, type Word } from '@core/autoCaptions';
import { addAutoCaptions, addTranslatedTrack, applyReframe, applyTrackedPath, placeAsset, syncClips } from '@core/commands';
import { valueAt } from '@core/animation';
import { isMedia, type Clip, type MediaClip, type Project, type TextClip } from '@core/model';
import { cameraPath, reframeKeyframes } from '@core/reframe';
import { audibleClips, clipEnd, sourceRangeOf, timelineTimeOf } from '@core/timeline';
import { LANGUAGE_NAMES, modelById, MODELS, SPEECH_LANGUAGES } from '@shared/models';
import type { Result, TranscribeOptions } from '@shared/ipc';
import { useAi } from '../state/aiStore';
import { useEditor } from '../state/editorStore';
import { toast } from '../state/toastStore';
import { assetFor } from './libraryItems';

const newId = (p: string) => `${p}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
const project = () => useEditor.getState().doc!.project;

function unwrap<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

/** Run an AI task with its progress in the AI store (and only one of each at a time). */
async function task<T>(key: string, fn: () => Promise<T>): Promise<T | undefined> {
  const st = useAi.getState();
  if (key in st.tasks) return undefined;
  st.setTask(key, 0);
  try { return await fn(); } catch (err) { toast.error(err instanceof Error ? err.message : String(err)); return undefined; } finally { useAi.getState().setTask(key, null); }
}

/** Subscribe to model status and AI progress from main. Call once at startup. */
export function listenForAi(): () => void {
  const api = window.frameforge;
  void api.models().then((r) => { if (r.ok) useAi.getState().setModels(r.value); });
  void api.aiCapabilities().then((r) => { if (r.ok) useAi.getState().setCaps(r.value); });
  const offModel = api.onModelStatus((s) => useAi.getState().setModel(s));
  // Main reports progress as "<kind>:<id>"; the UI keys tasks by kind (one of each runs at a time).
  const offProgress = api.onAiProgress((p) => {
    const key = p.task.split(':')[0]!;
    if (key in useAi.getState().tasks) useAi.getState().setTask(key, p.progress);
  });
  return () => { offModel(); offProgress(); };
}

export async function downloadModel(id: string) {
  const r = await window.frameforge.downloadModel(id);
  if (!r.ok && !/cancelled/i.test(r.error.message)) toast.error(`Couldn't download ${modelById(id)?.label ?? id}: ${r.error.message}`);
  else if (r.ok) toast.success(`${modelById(id)?.label} is ready`);
}
export const cancelModel = (id: string) => void window.frameforge.cancelModel(id);
export async function removeModel(id: string) {
  const r = await window.frameforge.removeModel(id);
  if (!r.ok) toast.error(r.error.message);
  const s = await window.frameforge.models();
  if (s.ok) useAi.getState().setModels(s.value);
}

// ---------------------------------------------------------------- auto captions

export interface AutoCaptionOptions { model: TranscribeOptions['model']; language: string; toEnglish: boolean; length: CaptionLength; highlight: string | null }

/**
 * Transcribe every audible clip on the timeline (forward, constant speed) and put the words on a new
 * caption track, timed to where they're heard.
 */
export async function autoCaptions(o: AutoCaptionOptions) {
  return task('transcribe', async () => {
    const p = project();
    const all = audibleClips(p).filter(({ clip }) => clip.volume > 0);
    const usable = all.filter(({ clip }) => !clip.reverse);
    if (!usable.length) throw new Error(all.length ? 'Reversed clips can’t be transcribed' : 'There is no sound on the timeline to caption');
    const words: Word[] = [];
    for (const { clip, asset } of usable) {
      const { from, to } = sourceRangeOf(clip, asset);
      const got = unwrap(await window.frameforge.transcribe(asset.id, from, to, { model: o.model, language: o.language, toEnglish: o.toEnglish }));
      for (const w of got) {
        const start = Math.round(timelineTimeOf(clip, asset, w.start)), end = Math.round(timelineTimeOf(clip, asset, w.end));
        if (end > clip.start && start < clipEnd(clip)) words.push({ text: w.text, start: Math.max(clip.start, start), end: Math.min(clipEnd(clip), end) });
      }
    }
    words.sort((a, b) => a.start - b.start);
    if (!words.length) throw new Error('No speech was recognised. Try the more accurate model or pick the spoken language.');
    const cues = groupWords(words, o.length);
    const lang = o.toEnglish ? 'English' : o.language === 'auto' ? '' : SPEECH_LANGUAGES[o.language];
    if (useEditor.getState().dispatch(addAutoCaptions(cues, { name: lang ? `Captions (${lang})` : 'Auto captions', highlight: o.highlight, template: 'outline' }))) {
      toast.success(`Added ${cues.length} caption${cues.length === 1 ? '' : 's'}`);
    }
  });
}

/** Translation models that can translate from `lang`. */
export const translatorsFrom = (lang: string) => MODELS.filter((m) => m.feature === 'translate' && m.pair?.[0] === lang);

/** Translate a caption track into a new track with the same timing. */
export async function translateTrack(trackId: string, modelId: string) {
  return task('translate', async () => {
    const track = project().tracks.find((t) => t.id === trackId);
    if (!track) return;
    const texts = track.clips.map((c) => (c as TextClip).text.content);
    const out = unwrap(await window.frameforge.translate(texts, modelId));
    const to = modelById(modelId)?.pair?.[1] ?? '';
    useEditor.getState().dispatch(addTranslatedTrack(trackId, out, { name: `Captions (${LANGUAGE_NAMES[to] ?? to})` }));
  });
}

// ---------------------------------------------------------------- text to speech

/** Speak text with a local voice, import the WAV, and put it on a new audio track at the playhead. */
export async function speakToTimeline(text: string, voice: string, speed: number) {
  return task('speak', async () => {
    const path = unwrap(await window.frameforge.speak(text, voice, speed));
    const asset = await assetFor(path);
    if (!asset) return;
    const { timeUs, dispatch, select } = useEditor.getState();
    const clipId = newId('clip');
    if (dispatch(placeAsset(asset.id, timeUs, { clipId, newTrackId: newId('track') }))) select([clipId]);
  });
}

// ---------------------------------------------------------------- audio sync

/** Line up the second selected clip with the first by their sound. */
export async function syncSelectedByAudio() {
  return task('sync', async () => {
    const p = project();
    const sel = useEditor.getState().selection;
    const clips = p.tracks.flatMap((t) => t.clips).filter((c): c is MediaClip => isMedia(c) && sel.includes(c.id) && !!p.assets[c.assetId]?.media.hasAudio);
    if (clips.length !== 2) throw new Error('Select exactly two clips with sound: the one to keep in place first');
    const [ref, other] = [...clips].sort((a, b) => sel.indexOf(a.id) - sel.indexOf(b.id)) as [MediaClip, MediaClip];
    for (const c of [ref, other]) if (c.speed !== 1 || c.reverse || c.ramp) throw new Error('Sync works on clips at normal speed, playing forwards');
    const ra = sourceRangeOf(ref, p.assets[ref.assetId]!), rb = sourceRangeOf(other, p.assets[other.assetId]!);
    const r = unwrap(await window.frameforge.syncAudio({ assetId: ref.assetId, fromUs: ra.from, toUs: ra.to }, { assetId: other.assetId, fromUs: rb.from, toUs: rb.to }));
    if (r.confidence < 1.15) throw new Error('These clips don’t seem to share the same sound');
    if (useEditor.getState().dispatch(syncClips(ref.id, other.id, r.offsetUs))) toast.success(`Synced by sound: “${p.assets[other.assetId]?.name ?? 'clip'}” lined up with “${p.assets[ref.assetId]?.name ?? 'clip'}”`);
  });
}

// ---------------------------------------------------------------- smart reframe

/** Follow the subject of a video clip so it stays in frame on this project's canvas. */
export async function smartReframe(clipId: string, zoom = 1) {
  return task('reframe', async () => {
    const p = project();
    const clip = p.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId) as MediaClip | undefined;
    const asset = clip && p.assets[clip.assetId];
    if (!clip || !asset || asset.kind !== 'video') return;
    if (clip.ramp || clip.reverse) throw new Error('Smart reframe works on clips without a speed curve, playing forwards');
    const { from, to } = sourceRangeOf(clip, asset);
    const subj = unwrap(await window.frameforge.findSubject(asset.id, from, to));
    // Sample times are seconds from `from` in the source; keyframes are clip-relative.
    const path = cameraPath(subj.samples.map((s) => ({ ...s, t: s.t / clip.speed })));
    if (!path.length) throw new Error('No subject was found to follow');
    const res = reframeKeyframes(path, asset.media.width ?? subj.width, asset.media.height ?? subj.height, p.settings.width, p.settings.height, 0, 400_000, zoom);
    if (useEditor.getState().dispatch(applyReframe(clipId, res))) toast.success(subj.method === 'faces' ? 'Reframed to follow faces' : 'Reframed to follow movement');
  });
}

// ---------------------------------------------------------------- motion tracking

/** The topmost visible video clip under `clip` (on a lower track) at time t. */
function videoBelow(p: Project, clip: Clip, t: number): MediaClip | null {
  const idx = p.tracks.findIndex((tr) => tr.clips.some((c) => c.id === clip.id));
  // Video tracks draw in list order, so the ones below come earlier in the list.
  for (let i = idx - 1; i >= 0; i--) {
    const tr = p.tracks[i]!;
    if (tr.hidden || tr.kind !== 'video') continue;
    const c = tr.clips.find((x) => isMedia(x) && x.start <= t && t < clipEnd(x) && p.assets[x.assetId]?.kind === 'video');
    if (c) return c as MediaClip;
  }
  return null;
}

/**
 * Make a clip (text, sticker, overlay) follow what is under it: track the point at its current
 * position in the video below, from the playhead to the end of the clip, and keyframe its position.
 */
export async function trackMotion(clipId: string) {
  return task('track', async () => {
    const p = project();
    const clip = p.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
    if (!clip) return;
    const t0 = Math.max(clip.start, Math.min(useEditor.getState().timeUs, clipEnd(clip) - 1));
    const base = videoBelow(p, clip, t0);
    const asset = base && p.assets[base.assetId];
    if (!base || !asset) throw new Error('Put this clip over a video clip on a lower track, then track it');
    if (base.ramp || base.reverse) throw new Error('The video below needs to play forwards without a speed curve');
    const W = p.settings.width, H = p.settings.height;
    const sw = asset.media.width ?? W, sh = asset.media.height ?? H;
    // How the video below is placed on the canvas (scale/position taken at the playhead; rotation ignored).
    const rel = t0 - base.start;
    const k = Math.min(W / sw, H / sh) * valueAt(base.transform.scale, rel);
    const bx = valueAt(base.transform.x, rel), by = valueAt(base.transform.y, rel);
    const px = valueAt(clip.transform.x, t0 - clip.start), py = valueAt(clip.transform.y, t0 - clip.start);
    const fx = (px - bx) / k / sw + 0.5, fy = (py - by) / k / sh + 0.5;
    if (fx < 0 || fx > 1 || fy < 0 || fy > 1) throw new Error('Move the clip over the part of the video you want it to follow');
    const fromUs = base.in + (t0 - base.start) * base.speed;
    const toUs = base.in + (Math.min(clipEnd(clip), clipEnd(base)) - base.start) * base.speed;
    const r = unwrap(await window.frameforge.trackPoint({ assetId: asset.id, fromUs, toUs, x: fx, y: fy, box: 0.08 }));
    const pts = r.points.map((q) => ({ t: Math.round(timelineTimeOf(base, asset, q.t)), x: bx + (q.x - 0.5) * sw * k, y: by + (q.y - 0.5) * sh * k }));
    if (useEditor.getState().dispatch(applyTrackedPath(clipId, pts))) {
      toast.success(r.lostAt !== null ? `Tracked until ${(r.lostAt / 1e6).toFixed(1)} s in the source, where the target was lost` : 'Tracked to the end of the clip');
    }
  });
}
