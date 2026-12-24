/**
 * Writing exported files. The renderer encodes and streams chunks here; we write them into
 * `<target>.part` and rename on success, so a cancelled or crashed export never leaves a broken
 * file under the user's chosen name. Also hosts the FFmpeg fallback transcode.
 */
import { open, rename, rm, stat, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { TranscodeJob } from '../shared/ipc';
import { ffmpegPath, runFfmpeg, type FfmpegRun } from './ffmpeg';

interface OpenExport { path: string; part: string; handle: FileHandle }
const exports = new Map<number, OpenExport>();
let nextHandle = 1;
let currentTranscode: FfmpegRun | null = null;

export async function exportOpen(path: string): Promise<number> {
  const part = `${path}.part`;
  const handle = await open(part, 'w');
  const id = nextHandle++;
  exports.set(id, { path, part, handle });
  return id;
}

export async function exportWrite(id: number, position: number, data: Uint8Array): Promise<void> {
  const e = exports.get(id);
  if (!e) throw new Error('Export is not open');
  if (!Number.isSafeInteger(position) || position < 0) throw new Error('Bad write position');
  await e.handle.write(data, 0, data.byteLength, position);
}

export async function exportClose(id: number, keep: boolean): Promise<{ path: string; size: number }> {
  const e = exports.get(id);
  if (!e) throw new Error('Export is not open');
  exports.delete(id);
  await e.handle.close();
  if (!keep) {
    await rm(e.part, { force: true });
    return { path: e.path, size: 0 };
  }
  await rm(e.path, { force: true });
  await rename(e.part, e.path);
  return { path: e.path, size: (await stat(e.path)).size };
}

let encoderCache: string[] | null = null;
export async function ffmpegEncoders(): Promise<string[]> {
  if (encoderCache) return encoderCache;
  const { stdout } = await promisify(execFile)(ffmpegPath(), ['-hide_banner', '-encoders'], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  encoderCache = stdout.split('\n').map((l) => /^\s[VAS][A-Z.]{5}\s+(\S+)/.exec(l)?.[1]).filter((x): x is string => !!x);
  return encoderCache;
}

const ALLOWED_VIDEO = new Set(['libx264', 'libx265', 'libvpx-vp9', 'libsvtav1', 'libaom-av1']);
const ALLOWED_AUDIO = new Set(['aac', 'libopus', 'libmp3lame']);

export async function transcode(job: TranscodeJob, onProgress: (p: number) => void): Promise<void> {
  const audioOnly = job.videoEncoder === 'none';
  if ((!audioOnly && !ALLOWED_VIDEO.has(job.videoEncoder)) || !ALLOWED_AUDIO.has(job.audioEncoder)) throw new Error('Unsupported encoder');
  const part = `${job.output}.part${/\.[^.]+$/.exec(job.output)?.[0] ?? ''}`;
  const speed = job.videoEncoder === 'libaom-av1' ? ['-cpu-used', '6', '-row-mt', '1'] : job.videoEncoder === 'libsvtav1' ? ['-preset', '8'] : ['-preset', 'medium'];
  const args = audioOnly ? [
    '-i', job.input, '-map', '0:a:0', '-vn', '-c:a', job.audioEncoder, '-b:a', String(Math.round(job.audioBitrate)), '-y', part,
  ] : [
    '-i', job.input, '-map', '0:v:0', '-map', '0:a:0?',
    '-c:v', job.videoEncoder, '-b:v', String(Math.round(job.videoBitrate)), ...(job.videoEncoder.startsWith('libvpx') ? ['-row-mt', '1', '-deadline', 'good'] : speed),
    ...(job.videoEncoder === 'libx265' ? ['-tag:v', 'hvc1'] : []), '-pix_fmt', 'yuv420p',
    '-c:a', job.audioEncoder, '-b:a', String(Math.round(job.audioBitrate)),
    ...(job.output.endsWith('.mp4') ? ['-movflags', '+faststart'] : []), '-y', part,
  ];
  currentTranscode = runFfmpeg(args, { durationUs: job.durationUs, onProgress });
  try {
    await currentTranscode.done;
    await rm(job.output, { force: true });
    await rename(part, job.output);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  } finally {
    currentTranscode = null;
    await rm(job.input, { force: true });
  }
}

export function cancelTranscode(): void { currentTranscode?.cancel(); }

export const tempPath = (ext: string) => join(tmpdir(), `frameforge-${process.pid}-${Date.now().toString(36)}.${ext.replace(/[^a-z0-9]/gi, '')}`);
