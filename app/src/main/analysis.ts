/**
 * Media analysis that needs no AI model: beats (spectral flux on decoded PCM), silences (FFmpeg
 * silencedetect) and scene cuts (colour change between tiny frames, see core/scenes). All times are source microseconds.
 */
import { detectBeats, parseSilences } from '../core/beats';
import { detectCuts, frameScores } from '../core/scenes';
import type { AnalysisOptions, AudioAnalysis } from '../shared/ipc';
import { runFfmpeg } from './ffmpeg';

const BEAT_RATE = 22050;
/** Longest stretch analysed in one go (beats need the PCM in memory: ~5 MB per minute). */
const MAX_ANALYSIS_US = 30 * 60 * 1_000_000;

const range = (fromUs: number, toUs: number) => ['-ss', (fromUs / 1e6).toFixed(6), '-t', (Math.min(toUs - fromUs, MAX_ANALYSIS_US) / 1e6).toFixed(6)];

export async function analyzeBeats(path: string, fromUs: number, toUs: number): Promise<AudioAnalysis> {
  const chunks: Buffer[] = [];
  await runFfmpeg([...range(fromUs, toUs), '-i', path, '-vn', '-ac', '1', '-ar', String(BEAT_RATE), '-f', 'f32le', '-'], { onStdout: (c) => chunks.push(c) }).done;
  const buf = Buffer.concat(chunks);
  const samples = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
  const { beats } = detectBeats(new Float32Array(samples), BEAT_RATE);
  return { beats: beats.map((s) => Math.round(fromUs + s * 1e6)) };
}

export async function analyzeSilence(path: string, fromUs: number, toUs: number, opts: AnalysisOptions): Promise<AudioAnalysis> {
  const db = Math.min(-10, Math.max(-80, opts.thresholdDb ?? -35));
  const d = Math.max(0.1, (opts.minSilenceUs ?? 500_000) / 1e6);
  let log = '';
  await runFfmpeg([...range(fromUs, toUs), '-i', path, '-vn', '-af', `silencedetect=noise=${db}dB:d=${d}`, '-f', 'null', '-'], { onLog: (t) => { log += t; } }).done;
  const total = (Math.min(toUs - fromUs, MAX_ANALYSIS_US)) / 1e6;
  return { silences: parseSilences(log, total).map((r) => ({ start: Math.round(fromUs + r.start * 1e6), end: Math.round(fromUs + r.end * 1e6) })) };
}

const SCENE_W = 64, SCENE_H = 36, SCENE_FPS = 15;

export async function detectScenes(path: string, fromUs: number, toUs: number, opts: AnalysisOptions): Promise<number[]> {
  const chunks: Buffer[] = [];
  await runFfmpeg([...range(fromUs, toUs), '-i', path, '-an', '-vf', `fps=${SCENE_FPS},scale=${SCENE_W}:${SCENE_H}:flags=area,format=rgb24`, '-f', 'rawvideo', '-'],
    { onStdout: (c) => chunks.push(c) }).done;
  const buf = Buffer.concat(chunks);
  const scores = frameScores(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), SCENE_W, SCENE_H);
  // Cuts closer than half a second to each other or to the ends are noise (flashes, fades).
  const out: number[] = [];
  for (const k of detectCuts(scores, opts.sensitivity ?? 0.5, SCENE_FPS / 2)) {
    const t = Math.round(fromUs + (k / SCENE_FPS) * 1e6);
    if (t - fromUs > 500_000 && toUs - t > 500_000) out.push(t);
  }
  return out;
}
