/**
 * Import flow: main probes files → assets are added to the project with one undoable command →
 * thumbnails/waveforms are generated in the background → a proxy is built when the original
 * can't be previewed smoothly.
 */
import { allMediaClips } from '@core/compound';
import { addAssets } from '@core/commands';
import { clipProcessKey, type Asset, type MediaClip, type Project } from '@core/model';
import { treatmentOf } from '@engine/audioShared';
import { canDecodeOriginal, releaseAsset, type Variant } from '@engine/mediaSource';
import { plainAudio, processKey, treatmentSlot, type AudioTreatment, type ImportResult, type MediaJobEvent, type Result } from '@shared/ipc';
import { useEditor } from '../state/editorStore';
import { useMedia } from '../state/mediaStore';
import { getEngine } from '../state/engineRef';
import { toast } from '../state/toastStore';

/** Sources heavier than this get a proxy even when they decode. */
const PROXY_MAX_PIXELS = 2560 * 1440;
const PROXY_MAX_BITRATE = 60_000_000;

export async function importFromDialog() { return handleImport(await window.frameforge.importDialog()); }
export async function importPaths(paths: string[]) { return handleImport(await window.frameforge.importPaths(paths)); }

async function handleImport(res: Result<ImportResult>): Promise<Asset[]> {
  if (!res.ok) { toast.error(res.error.message); return []; }
  const { assets, rejected } = res.value;
  for (const r of rejected) toast.error(`Couldn't import ${r.path.split(/[\\/]/).pop()}: ${r.reason}`);
  if (!assets.length) return [];
  useEditor.getState().dispatch(addAssets(assets));
  toast.success(assets.length === 1 ? `Imported ${assets[0]!.name}` : `Imported ${assets.length} files`);
  for (const a of assets) void prepare(a);
  return assets;
}

/** Kick off background work for an asset (also used when a project is reopened). */
export async function prepare(asset: Asset) {
  const api = window.frameforge;
  if (asset.kind !== 'audio') void api.requestMediaJob(asset.id, 'thumbnails');
  if (asset.media.hasAudio) void api.requestMediaJob(asset.id, 'waveform');
  if (asset.kind !== 'video') return;
  const decodable = await canDecodeOriginal(asset.id);
  useMedia.getState().update(asset.id, { decodable });
  const pixels = (asset.media.width ?? 0) * (asset.media.height ?? 0);
  if (!decodable || pixels > PROXY_MAX_PIXELS || (asset.media.bitRate ?? 0) > PROXY_MAX_BITRATE) {
    void api.requestMediaJob(asset.id, 'proxy');
  }
}

/** Route background job results into the media store. Call once at startup. */
export function listenForMediaJobs(): () => void {
  return window.frameforge.onMediaJob(async (e: MediaJobEvent) => {
    const update = useMedia.getState().update;
    if (e.status === 'failed') {
      if (e.job === 'proxy') update(e.assetId, { proxy: { status: 'failed', progress: 0 }, error: e.error });
      if (e.job === 'tempo' && e.treatment) { requestedTempo.delete(`${e.assetId}:${treatmentSlot(e.treatment)}`); toast.error(`Couldn't prepare the clip's processed audio: ${e.error}`); }
      if (e.job === 'reverse') { update(e.assetId, { reverse: { status: 'failed', progress: 0 } }); toast.error(`Couldn't prepare reversed video: ${e.error}`); }
      if (e.job === 'process' && e.process) {
        setProcess(e.assetId, processKey(e.process), { status: 'failed', progress: 0, error: e.error });
        toast.error(`Couldn't prepare the ${e.process.removeBg ? 'cut-out' : 'stabilised'} video: ${e.error}`);
      }
      console.warn(`[media] ${e.job} failed for ${e.assetId}: ${e.error}`);
      return;
    }
    if (e.job === 'tempo') {
      if (e.status === 'done' && e.urls?.tempo && e.treatment) {
        const prev = useMedia.getState().byAsset[e.assetId]?.tempo ?? {};
        update(e.assetId, { tempo: { ...prev, [treatmentSlot(e.treatment)]: e.urls.tempo } });
        getEngine()?.audioSourcesChanged();
      }
      return;
    }
    if (e.job === 'process') {
      if (!e.process) return;
      setProcess(e.assetId, processKey(e.process), { status: e.status, progress: e.status === 'done' ? 1 : e.progress ?? 0 });
      if (e.status === 'done') getEngine()?.invalidateAsset(e.assetId);
      return;
    }
    if (e.job === 'reverse') {
      update(e.assetId, { reverse: { status: e.status, progress: e.status === 'done' ? 1 : e.progress ?? 0 } });
      if (e.status === 'done') getEngine()?.invalidateAsset(e.assetId);
      return;
    }
    if (e.job === 'proxy') {
      update(e.assetId, { proxy: { status: e.status, progress: e.status === 'done' ? 1 : e.progress ?? 0 } });
      if (e.status === 'done') { releaseAsset(e.assetId); getEngine()?.invalidateAsset(e.assetId); }
      return;
    }
    if (e.status !== 'done' || !e.urls) return;
    if (e.job === 'thumbnails') {
      update(e.assetId, { poster: e.urls.poster, strip: e.urls.strip, stripFrames: e.urls.stripFrames ? Number(e.urls.stripFrames) : undefined });
    } else if (e.job === 'waveform' && e.urls.peaks) {
      const buf = await fetch(e.urls.peaks).then((r) => r.arrayBuffer());
      update(e.assetId, { peaks: new Uint8Array(buf) });
    }
  });
}

/**
 * Proxy when ready, otherwise the original. Reversed clips use the reversed file once it's ready
 * (the first request starts making it; until then the original is decoded at the right frame).
 */
export function variantFor(assetId: string, reverse = false, process = ''): Variant {
  const rt = useMedia.getState().byAsset[assetId];
  if (process) {
    if (rt?.process?.[process]?.status === 'done') return `fx-${process}`;
    requestProcess(assetId, process);
  }
  if (reverse) {
    if (rt?.reverse?.status === 'done') return 'reverse';
    requestReverse(assetId);
  }
  return rt?.proxy?.status === 'done' ? 'proxy' : 'original';
}

function setProcess(assetId: string, key: string, state: NonNullable<ReturnType<typeof useMedia.getState>['byAsset'][string]['process']>[string]) {
  const prev = useMedia.getState().byAsset[assetId]?.process ?? {};
  useMedia.getState().update(assetId, { process: { ...prev, [key]: state } });
}

/** Parse a process key back into its settings. */
export const processOf = (key: string) => ({ stabilize: Number(/s(\d+)/.exec(key)?.[1] ?? 0) / 10, removeBg: key.endsWith('m') });

const requestedProcess = new Set<string>();
/** Start preparing a stabilised / cut-out copy (once per asset + settings; a failed one can be retried). */
export function requestProcess(assetId: string, key: string, retry = false) {
  const id = `${assetId}:${key}`;
  if (requestedProcess.has(id) && !retry) return;
  requestedProcess.add(id);
  setProcess(assetId, key, { status: 'running', progress: 0 });
  void window.frameforge.requestMediaJob(assetId, 'process', { process: processOf(key) }).then((r) => {
    if (!r.ok) setProcess(assetId, key, { status: 'failed', progress: 0, error: r.error.message });
  });
}

/** Wait until every processed video clip's prepared file is ready (export never shows the fallback). */
export async function ensureProcessedVideo(project: Project, timeoutMs = 3_600_000): Promise<void> {
  const jobs = [...new Set(allMediaClips(project).filter((c) => project.assets[c.assetId]?.kind === 'video' && !!clipProcessKey(c))
    .map((c) => `${c.assetId}|${clipProcessKey(c)}`))].map((s) => s.split('|') as [string, string]);
  jobs.forEach(([a, k]) => requestProcess(a, k));
  const started = Date.now();
  for (;;) {
    const states = jobs.map(([a, k]) => useMedia.getState().byAsset[a]?.process?.[k]);
    const failed = states.find((s) => s?.status === 'failed');
    if (failed) throw new Error(`A clip's prepared video couldn't be made: ${failed.error ?? 'unknown error'}`);
    if (states.every((s) => s?.status === 'done')) return;
    if (Date.now() - started > timeoutMs) throw new Error('Preparing stabilised / cut-out video took too long');
    await new Promise((r) => setTimeout(r, 250));
  }
}

const requestedReverse = new Set<string>();
function requestReverse(assetId: string) {
  if (requestedReverse.has(assetId)) return;
  requestedReverse.add(assetId);
  useMedia.getState().update(assetId, { reverse: { status: 'running', progress: 0 } });
  void window.frameforge.requestMediaJob(assetId, 'reverse');
}

/** Wait until every reversed video clip's reversed file is ready (export decodes it front to back). */
export async function ensureReversedVideo(project: Project, timeoutMs = 1_800_000): Promise<void> {
  const ids = [...new Set(allMediaClips(project).filter((c) => c.reverse)
    .map((c) => c.assetId).filter((id) => project.assets[id]?.kind === 'video'))];
  ids.forEach(requestReverse);
  const started = Date.now();
  for (;;) {
    const states = ids.map((id) => useMedia.getState().byAsset[id]?.reverse?.status);
    if (states.includes('failed')) throw new Error("A reversed clip's video couldn't be prepared");
    if (states.every((s) => s === 'done')) return;
    if (Date.now() - started > timeoutMs) throw new Error('Preparing reversed video took too long');
    await new Promise((r) => setTimeout(r, 250));
  }
}

const requestedTempo = new Set<string>();

/**
 * URL of prepared audio for an asset (sped up, reversed, noise-reduced or voice-changed), or
 * undefined while it is being prepared (the first call starts the background job; playback picks the
 * file up when it's ready).
 */
export function tempoUrl(assetId: string, treatment: AudioTreatment): string | undefined {
  const t = { ...treatment, speed: Math.round(treatment.speed * 100) / 100 };
  const slot = treatmentSlot(t);
  const url = useMedia.getState().byAsset[assetId]?.tempo?.[slot];
  if (url) return url;
  const id = `${assetId}:${slot}`;
  if (!requestedTempo.has(id)) {
    requestedTempo.add(id);
    void window.frameforge.requestMediaJob(assetId, 'tempo', { treatment: t });
  }
  return undefined;
}

/** Wait until prepared audio for every processed audible clip is ready (export needs it). */
export async function ensureTempoAudio(clips: MediaClip[], timeoutMs = 600_000): Promise<void> {
  const pending = () => clips.filter((c) => !plainAudio(treatmentOf(c)) && !tempoUrl(c.assetId, treatmentOf(c)));
  const started = Date.now();
  while (pending().length) {
    if (Date.now() - started > timeoutMs) throw new Error("Preparing the clips' processed audio took too long");
    await new Promise((r) => setTimeout(r, 250));
  }
}
