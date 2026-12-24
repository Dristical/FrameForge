/**
 * Beat detection from mono PCM: spectral-flux onset strength, tempo from its autocorrelation, then a
 * beat grid at that tempo aligned to the strongest onsets. No model, deterministic, fast enough to
 * run on several minutes of audio in well under a second.
 */

export interface BeatResult {
  /** Beat times in seconds from the start of the analysed audio. */
  beats: number[];
  /** Estimated tempo, or 0 when no steady beat was found (beats are then the detected onsets). */
  bpm: number;
}

const FFT_SIZE = 1024;
const HOP = 256;

/** In-place radix-2 FFT magnitudes (re/im are FFT_SIZE long; returns |X| for the first half). */
function fftMag(re: Float64Array, im: Float64Array, out: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci, ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr; im[b] = im[a]! - ti;
        re[a] = re[a]! + tr; im[a] = im[a]! + ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
  for (let k = 0; k < n / 2; k++) out[k] = Math.hypot(re[k]!, im[k]!);
}

/** Onset strength per hop: summed positive change of log-magnitude spectra. */
export function onsetEnvelope(samples: Float32Array): Float64Array {
  const frames = Math.max(0, Math.floor((samples.length - FFT_SIZE) / HOP) + 1);
  const env = new Float64Array(frames);
  const win = new Float64Array(FFT_SIZE).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE));
  const re = new Float64Array(FFT_SIZE), im = new Float64Array(FFT_SIZE);
  let prev = new Float64Array(FFT_SIZE / 2), cur = new Float64Array(FFT_SIZE / 2);
  for (let f = 0; f < frames; f++) {
    const o = f * HOP;
    for (let i = 0; i < FFT_SIZE; i++) { re[i] = samples[o + i]! * win[i]!; im[i] = 0; }
    fftMag(re, im, cur);
    let flux = 0;
    for (let k = 1; k < FFT_SIZE / 2; k++) {
      const v = Math.log1p(100 * cur[k]!);
      const d = v - prev[k]!;
      if (d > 0 && f > 0) flux += d;
      cur[k] = v;
    }
    env[f] = flux;
    [prev, cur] = [cur, prev];
  }
  return env;
}

/** Local peaks above an adaptive threshold, at least `minGap` hops apart. */
function pickPeaks(env: Float64Array, minGap: number): number[] {
  const peaks: number[] = [];
  const W = 8;
  for (let i = 1; i < env.length - 1; i++) {
    const v = env[i]!;
    if (v <= env[i - 1]! || v < env[i + 1]!) continue;
    let sum = 0, n = 0;
    for (let j = Math.max(0, i - W); j <= Math.min(env.length - 1, i + W); j++) { sum += env[j]!; n++; }
    if (v < (sum / n) * 1.3 + 1e-3) continue;
    const last = peaks[peaks.length - 1];
    if (last !== undefined && i - last < minGap) { if (v > env[last]!) peaks[peaks.length - 1] = i; continue; }
    peaks.push(i);
  }
  return peaks;
}

export function detectBeats(samples: Float32Array, sampleRate: number): BeatResult {
  const env = onsetEnvelope(samples);
  const hopSec = HOP / sampleRate;
  // Frame f covers samples f*HOP … f*HOP+FFT_SIZE; an onset shows when it reaches the window's middle.
  const offset = (FFT_SIZE / 2) / sampleRate;
  if (env.length < 16) return { beats: [], bpm: 0 };
  // Normalise and remove the local mean so autocorrelation sees rhythm rather than loudness.
  const mean = env.reduce((a, b) => a + b, 0) / env.length;
  const x = env.map((v) => Math.max(0, v - mean));
  const minGap = Math.round(0.1 / hopSec);
  const onsets = pickPeaks(env, minGap);

  // Tempo: autocorrelation over 60–180 BPM, weighted towards ~120 BPM (a mild prior against octave errors).
  const lagMin = Math.round(60 / 180 / hopSec), lagMax = Math.round(60 / 60 / hopSec);
  let bestLag = 0, best = 0, total = 0;
  for (let lag = lagMin; lag <= Math.min(lagMax, x.length - 1); lag++) {
    let s = 0;
    for (let i = lag; i < x.length; i++) s += x[i]! * x[i - lag]!;
    const bpm = 60 / (lag * hopSec);
    const w = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
    total += s;
    if (s * w > best) { best = s * w; bestLag = lag; }
  }
  const avg = total / Math.max(1, lagMax - lagMin + 1);
  const steady = bestLag > 0 && best > avg * 1.15 && onsets.length >= 4;
  if (!steady) return { beats: onsets.map((i) => i * hopSec + offset), bpm: 0 };

  // Phase: the grid offset that lands on the most onset energy.
  let bestPhase = 0, bestScore = -1;
  for (let ph = 0; ph < bestLag; ph++) {
    let s = 0;
    for (let i = ph; i < x.length; i += bestLag) s += Math.max(x[i]!, x[i - 1] ?? 0, x[i + 1] ?? 0);
    if (s > bestScore) { bestScore = s; bestPhase = ph; }
  }
  // Grid beats, nudged onto a nearby onset when one is within a sixth of a beat.
  const tol = Math.round(bestLag / 6);
  const beats: number[] = [];
  for (let i = bestPhase; i < x.length; i += bestLag) {
    let at = i, nearest = tol + 1;
    for (const o of onsets) { const d = Math.abs(o - i); if (d < nearest) { nearest = d; at = o; } }
    beats.push(at * hopSec + offset);
  }
  return { beats, bpm: Math.round((60 / (bestLag * hopSec)) * 10) / 10 };
}

// ---------------------------------------------------------------- FFmpeg analysis output

/** Parse FFmpeg silencedetect output into ranges (relative to the analysed start). */
export function parseSilences(log: string, totalSec: number): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  let open: number | null = null;
  for (const m of log.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    const t = Math.max(0, Number(m[2]));
    if (m[1] === 'start') open = t;
    else if (open !== null) { out.push({ start: open, end: t }); open = null; }
  }
  if (open !== null && totalSec > open) out.push({ start: open, end: totalSec });
  return out;
}

