/**
 * Runs an export end to end: picks the fastest working path (WebCodecs hardware/software encoder
 * straight to the file, or a high-quality intermediate re-encoded by FFmpeg when this machine
 * can't encode the chosen codec), streams the file to disk and reports progress.
 */
import { CODECS, audioBitrate, fpsRational, outputSize, videoBitrate, type ExportCodec, type ExportQuality } from '@core/exportPresets';

import type { Project } from '@core/model';
import { audibleClips } from '@core/timeline';
import { unfilledSlots } from '@core/templates';
import type { TranscodeJob } from '@shared/ipc';
import { canEncodeDirectly, exportProject, renderStill, type EncodeSettings } from '@engine/exporter';
import type { Variant } from '@engine/mediaSource';
import { ensureLuts } from '../media/luts';
import { ensureProcessedVideo, ensureReversedVideo, ensureTempoAudio, tempoUrl } from '../media/importer';
import { useMedia } from '../state/mediaStore';
import { packsReady } from '../state/packStore';

export interface ExportRequest {
  project: Project;
  fileName: string;
  kind: 'video' | 'audio';
  /** Audio-only exports: uncompressed WAV, or MP3 (encoded by FFmpeg). */
  audioFormat?: 'wav' | 'mp3';
  shortSide: number;
  fps: number;
  codec: ExportCodec;
  quality: ExportQuality;
  start: number;
  end: number;
}

export type ExportMethod = 'direct' | 'ffmpeg' | 'unavailable';

export interface ExportProgress { phase: 'preparing' | 'rendering' | 'encoding'; fraction: number }
export interface ExportResult { path: string; size: number; method: Exclude<ExportMethod, 'unavailable'> }

/** Original media unless the browser can't decode it, then the preview proxy. */
const exportVariant = (assetId: string, reverse: boolean, process = ''): Variant => {
  const rt = useMedia.getState().byAsset[assetId];
  if (process && rt?.process?.[process]?.status === 'done') return `fx-${process}`;
  if (reverse && rt?.reverse?.status === 'done') return 'reverse' as const;
  return rt?.decodable === false ? 'proxy' as const : 'original' as const;
};

export function encodeSettings(r: ExportRequest, codec = r.codec, quality = r.quality): EncodeSettings {
  const { width, height } = outputSize(r.project.settings.width, r.project.settings.height, r.shortSide);
  const info = CODECS[codec];
  return {
    width, height, fps: fpsRational(r.fps), videoCodec: info.webcodecs, audioCodec: info.audio, container: info.container,
    videoBitrate: videoBitrate(width, height, r.fps, quality, codec), audioBitrate: audioBitrate(quality, info.audio), start: r.start, end: r.end,
  };
}

/**
 * E2E/debug switch: route exports through the FFmpeg fallback even when WebCodecs could encode,
 * so the fallback is tested on machines that never need it. Set from the devtools console only.
 */
const forceFfmpeg = () => (globalThis as { ffForceFfmpegExport?: boolean }).ffForceFfmpegExport === true;

/** How a codec would be encoded on this machine (shown in the dialog before exporting). */
export async function exportMethod(codec: ExportCodec, width: number, height: number, fps: number, quality: ExportQuality): Promise<ExportMethod> {
  const info = CODECS[codec];
  const direct = { videoCodec: info.webcodecs, audioCodec: info.audio, width, height, videoBitrate: videoBitrate(width, height, fps, quality, codec), audioBitrate: audioBitrate(quality, info.audio) };
  if (!forceFfmpeg() && (await canEncodeDirectly(direct).catch(() => false))) return 'direct';
  const enc = await window.frameforge.ffmpegEncoders();
  const ffmpegOk = enc.ok && info.ffmpegVideo.some((e) => enc.value.includes(e)) && enc.value.includes(info.ffmpegAudio);
  const intermediate = { videoCodec: 'avc' as const, audioCodec: 'aac' as const, width, height, videoBitrate: videoBitrate(width, height, fps, 'max', 'h264'), audioBitrate: audioBitrate('max', 'aac') };
  const intermediateOk = await canEncodeDirectly(intermediate).catch(() => false);
  return ffmpegOk && intermediateOk ? 'ffmpeg' : 'unavailable';
}

const methodOf = (r: ExportRequest) => {
  const { width, height } = outputSize(r.project.settings.width, r.project.settings.height, r.shortSide);
  return exportMethod(r.codec, width, height, r.fps, r.quality);
};

async function writeExport(path: string, project: Project, settings: EncodeSettings, signal: AbortSignal, onProgress: (f: number) => void) {
  const api = window.frameforge;
  const opened = await api.exportOpen(path);
  if (!opened.ok) throw new Error(opened.error.message);
  const handle = opened.value;
  try {
    await exportProject(project, settings, {
      write: async (position, data) => {
        const res = await api.exportWrite(handle, position, data);
        if (!res.ok) throw new Error(res.error.message);
      },
    }, { tempo: tempoUrl, variantFor: exportVariant, onProgress, signal });
  } catch (err) {
    await api.exportClose(handle, false);
    throw err;
  }
  const closed = await api.exportClose(handle, true);
  if (!closed.ok) throw new Error(closed.error.message);
  return closed.value;
}

/** Ask where to save; null if the user cancelled. */
export async function chooseDestination(r: ExportRequest): Promise<string | null> {
  const ext = r.kind === 'audio' ? (r.audioFormat ?? 'wav') : CODECS[r.codec].container;
  const res = await window.frameforge.chooseExportPath(r.fileName || r.project.name, ext);
  if (!res.ok) throw new Error(res.error.message);
  return res.value;
}

export async function runExport(r: ExportRequest, path: string, signal: AbortSignal, onProgress: (p: ExportProgress) => void): Promise<ExportResult> {
  const api = window.frameforge;
  onProgress({ phase: 'preparing', fraction: 0 });
  const empty = unfilledSlots(r.project);
  if (empty) throw new Error(empty === 1 ? 'This template still has an empty slot. Fill it in the Media tab first.' : `This template still has ${empty} empty slots. Fill them in the Media tab first.`);
  await packsReady(); // fonts from packs must be registered before any text is drawn
  await ensureTempoAudio(audibleClips(r.project).map(({ clip }) => clip));
  if (r.kind !== 'audio') await Promise.all([ensureReversedVideo(r.project), ensureProcessedVideo(r.project), ensureLuts(r.project)]);

  if (r.kind === 'audio' && r.audioFormat === 'mp3') {
    const tmp = await api.tempPath('wav');
    if (!tmp.ok) throw new Error(tmp.error.message);
    await writeExport(tmp.value, r.project, { ...encodeSettings(r), container: 'wav' as const }, signal, (f) => onProgress({ phase: 'rendering', fraction: f * 0.7 }));
    await ffmpegTranscode({ input: tmp.value, output: path, videoEncoder: 'none', audioEncoder: 'libmp3lame', videoBitrate: 0, audioBitrate: MP3_BITRATE[r.quality], durationUs: r.end - r.start }, signal, (p) => onProgress({ phase: 'encoding', fraction: 0.7 + p * 0.3 }));
    return { path, size: 0, method: 'ffmpeg' };
  }
  if (r.kind === 'audio') {
    const s = { ...encodeSettings(r), container: 'wav' as const };
    const out = await writeExport(path, r.project, s, signal, (f) => onProgress({ phase: 'rendering', fraction: f }));
    return { ...out, method: 'direct' };
  }

  const method = await methodOf(r);
  if (method === 'unavailable') throw new Error(`${CODECS[r.codec].label} can't be encoded on this computer. Choose H.264.`);
  if (method === 'direct') {
    const out = await writeExport(path, r.project, encodeSettings(r), signal, (f) => onProgress({ phase: 'rendering', fraction: f }));
    return { ...out, method };
  }

  // Fallback: render a near-lossless H.264 intermediate, then let FFmpeg encode the target codec.
  const tmp = await api.tempPath('mp4');
  if (!tmp.ok) throw new Error(tmp.error.message);
  await writeExport(tmp.value, r.project, encodeSettings(r, 'h264', 'max'), signal, (f) => onProgress({ phase: 'rendering', fraction: f * 0.5 }));
  const target = encodeSettings(r);
  const enc = await api.ffmpegEncoders();
  const videoEncoder = CODECS[r.codec].ffmpegVideo.find((e) => enc.ok && enc.value.includes(e))!;
  await ffmpegTranscode({
    input: tmp.value, output: path, videoEncoder, audioEncoder: CODECS[r.codec].ffmpegAudio,
    videoBitrate: target.videoBitrate, audioBitrate: target.audioBitrate, durationUs: r.end - r.start,
  }, signal, (p) => onProgress({ phase: 'encoding', fraction: 0.5 + p * 0.5 }));
  return { path, size: 0, method };
}

/** MP3 bitrates by export quality. */
export const MP3_BITRATE: Record<ExportQuality, number> = { standard: 128_000, high: 192_000, max: 320_000 };

async function ffmpegTranscode(job: TranscodeJob, signal: AbortSignal, onProgress: (p: number) => void) {
  const api = window.frameforge;
  const off = api.onTranscodeProgress(onProgress);
  const abort = () => void api.cancelTranscode();
  signal.addEventListener('abort', abort);
  try {
    const res = await api.transcode(job);
    if (signal.aborted) throw new Error('Export cancelled');
    if (!res.ok) throw new Error(res.error.message);
  } finally {
    off();
    signal.removeEventListener('abort', abort);
  }
}

/** Save the frame under the playhead as a full-resolution PNG. */
export async function exportFrame(project: Project, t: number): Promise<string | null> {
  const api = window.frameforge;
  const res = await api.chooseExportPath(`${project.name} frame`, 'png');
  if (!res.ok) throw new Error(res.error.message);
  if (!res.value) return null;
  await Promise.all([ensureLuts(project), ensureProcessedVideo(project), packsReady()]);
  const blob = await renderStill(project, t, project.settings.width, project.settings.height, exportVariant);
  const opened = await api.exportOpen(res.value);
  if (!opened.ok) throw new Error(opened.error.message);
  const w = await api.exportWrite(opened.value, 0, new Uint8Array(await blob.arrayBuffer()));
  const closed = await api.exportClose(opened.value, w.ok);
  if (!w.ok) throw new Error(w.error.message);
  if (!closed.ok) throw new Error(closed.error.message);
  return closed.value.path;
}
