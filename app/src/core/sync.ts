/**
 * Audio sync: how far one recording is shifted against another, by cross-correlating their
 * loudness-change envelopes (robust to different microphones, levels and EQ). FFT-based, so a
 * minute of audio aligns in well under a second.
 */

export const SYNC_RATE = 4000;
const HOP = 40;              // 10 ms envelope frames at 4 kHz

/** Positive loudness changes per 10 ms frame, normalised to zero mean and unit variance. */
export function syncEnvelope(x: Float32Array): Float32Array {
  const n = Math.floor(x.length / HOP);
  const e = new Float32Array(n);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < HOP; j++) { const v = x[i * HOP + j]!; s += v * v; }
    const db = Math.log10(1e-9 + s / HOP);
    e[i] = Math.max(0, db - prev);
    prev = db;
  }
  let mean = 0;
  for (const v of e) mean += v;
  mean /= n || 1;
  let sd = 0;
  for (let i = 0; i < n; i++) { e[i] = e[i]! - mean; sd += e[i]! * e[i]!; }
  sd = Math.sqrt(sd / (n || 1)) || 1;
  for (let i = 0; i < n; i++) e[i] = e[i]! / sd;
  return e;
}

function fft(re: Float64Array, im: Float64Array, invert: boolean) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI / len) * (invert ? 1 : -1);
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ar = re[i + j]!, ai = im[i + j]!;
        const br = re[i + j + len / 2]! * cr - im[i + j + len / 2]! * ci;
        const bi = re[i + j + len / 2]! * ci + im[i + j + len / 2]! * cr;
        re[i + j] = ar + br; im[i + j] = ai + bi;
        re[i + j + len / 2] = ar - br; im[i + j + len / 2] = ai - bi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
  if (invert) for (let i = 0; i < n; i++) { re[i] = re[i]! / n; im[i] = im[i]! / n; }
}

/**
 * Offset (seconds) to add to `b`'s position so it lines up with `a`: if the same sound is at 3 s in
 * `a` and 1 s in `b`, the result is +2. `confidence` compares the peak with the next best lag
 * (above ~1.5 is a clear match).
 */
export function findOffset(a: Float32Array, b: Float32Array, maxLagSec = 60): { offsetSec: number; confidence: number } {
  const ea = syncEnvelope(a), eb = syncEnvelope(b);
  const maxLag = Math.round(maxLagSec * SYNC_RATE / HOP);
  let size = 1;
  while (size < ea.length + eb.length) size <<= 1;
  const ar = new Float64Array(size), ai = new Float64Array(size), br = new Float64Array(size), bi = new Float64Array(size);
  ar.set(ea); br.set(eb);
  fft(ar, ai, false); fft(br, bi, false);
  // corr[k] = Σ a[i+k]·b[i]: multiply A by conj(B).
  for (let i = 0; i < size; i++) {
    const r = ar[i]! * br[i]! + ai[i]! * bi[i]!, im = ai[i]! * br[i]! - ar[i]! * bi[i]!;
    ar[i] = r; ai[i] = im;
  }
  fft(ar, ai, true);
  let best = -Infinity, bestLag = 0;
  const lagAt = (k: number) => (k <= size / 2 ? k : k - size);
  for (let k = 0; k < size; k++) {
    const lag = lagAt(k);
    if (Math.abs(lag) > maxLag) continue;
    // Normalise by overlap so short overlaps at extreme lags don't win by luck.
    const overlap = Math.max(1, Math.min(ea.length, eb.length + lag) - Math.max(0, lag));
    const v = ar[k]! / Math.sqrt(overlap);
    if (v > best) { best = v; bestLag = lag; }
  }
  let second = -Infinity;
  for (let k = 0; k < size; k++) {
    const lag = lagAt(k);
    if (Math.abs(lag) > maxLag || Math.abs(lag - bestLag) < 10) continue;
    const overlap = Math.max(1, Math.min(ea.length, eb.length + lag) - Math.max(0, lag));
    second = Math.max(second, ar[k]! / Math.sqrt(overlap));
  }
  return { offsetSec: (bestLag * HOP) / SYNC_RATE, confidence: second > 0 ? best / second : best > 0 ? 10 : 0 };
}
