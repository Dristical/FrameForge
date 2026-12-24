import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { app } from 'electron';
import type { ProbeResult } from '../shared/ipc';
import { parseRate, type FfprobeJson } from './probeInterpret';

export type { FfprobeJson } from './probeInterpret';

const run = promisify(execFile);

/** Bundled binary (resources/ffmpeg) in packaged builds, env override, else PATH (development). */
function resolveBinary(name: 'ffmpeg' | 'ffprobe'): string {
  const env = process.env[`FRAMEFORGE_${name.toUpperCase()}`];
  if (env) return env;
  if (app.isPackaged) {
    const bundled = join(process.resourcesPath, 'ffmpeg', `${name}.exe`);
    if (existsSync(bundled)) return bundled;
  }
  return name;
}

export const ffmpegPath = () => resolveBinary('ffmpeg');
export const ffprobePath = () => resolveBinary('ffprobe');

export async function ffprobeJson(file: string): Promise<FfprobeJson> {
  const { stdout } = await run(ffprobePath(), ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], {
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });
  return JSON.parse(stdout) as FfprobeJson;
}

/** Simplified probe used by the spike/export verification. */
export async function probe(file: string): Promise<ProbeResult> {
  const json = await ffprobeJson(file);
  return {
    durationSec: Number(json.format.duration ?? 0),
    streams: json.streams.map((s) => {
      const type = s.codec_type === 'video' || s.codec_type === 'audio' ? s.codec_type : 'other';
      return { type, codec: s.codec_name ?? 'unknown', width: s.width, height: s.height, fps: parseRate(s.avg_frame_rate) };
    }),
  };
}

export interface FfmpegRun {
  /** Resolves on exit code 0; rejects with the tail of stderr otherwise. */
  done: Promise<void>;
  cancel(): void;
}

/**
 * Run ffmpeg. If `durationUs` is given, progress (0..1) is reported from `-progress pipe:1`.
 * `onStdout` receives raw stdout chunks when the caller wants the data (e.g. PCM for waveforms).
 */
export function runFfmpeg(args: string[], opts: { durationUs?: number; onProgress?(p: number): void; onStdout?(chunk: Buffer): void; onLog?(text: string): void; cwd?: string } = {}): FfmpegRun {
  const withProgress = !opts.onStdout && opts.durationUs && opts.onProgress;
  // Analysis filters (silencedetect, showinfo) report at info level; everything else only needs errors.
  const fullArgs = ['-hide_banner', '-nostdin', '-loglevel', opts.onLog ? 'info' : 'error', ...(withProgress ? ['-progress', 'pipe:1'] : []), ...args];
  const child = spawn(ffmpegPath(), fullArgs, { windowsHide: true, cwd: opts.cwd });
  let stderr = '';
  child.stderr.on('data', (d: Buffer) => { const text = d.toString(); opts.onLog?.(text); stderr = (stderr + text).slice(-4000); });
  child.stdout.on('data', (d: Buffer) => {
    if (opts.onStdout) return opts.onStdout(d);
    if (!withProgress) return;
    const m = /out_time_us=(\d+)/.exec(d.toString());
    if (m) opts.onProgress!(Math.min(1, Number(m[1]) / opts.durationUs!));
  });
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', (err) => reject(new Error(`Could not start FFmpeg (${err.message}). Is it installed?`)));
    child.on('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(signal ? 'Cancelled' : stderr.trim().split('\n').slice(-3).join('\n') || `FFmpeg exited with code ${code}`));
    });
  });
  return { done, cancel: () => child.kill() };
}
