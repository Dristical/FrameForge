/**
 * Scene cut detection on tiny RGB frames. Each frame pair is scored by colour-histogram distance
 * and mean pixel difference (so a cut between two shots of similar brightness still counts, which
 * a luma-only score misses), and a cut must stand out from the scores just before it, so fast
 * motion or a moving camera does not read as a cut.
 */

const BINS = 16;
const WINDOW = 8;

function histogram(f: Uint8Array, off: number, n: number): Float32Array {
  const h = new Float32Array(BINS * 3);
  for (let i = 0; i < n; i++) {
    const p = off + i * 3;
    h[f[p]! >> 4]! += 1;
    h[BINS + (f[p + 1]! >> 4)]! += 1;
    h[2 * BINS + (f[p + 2]! >> 4)]! += 1;
  }
  for (let i = 0; i < h.length; i++) h[i]! /= n;
  return h;
}

/** Change between consecutive frames, 0 (identical) … 1 (nothing in common). `scores[0]` is 0. */
export function frameScores(frames: Uint8Array, width: number, height: number): Float32Array {
  const n = width * height, size = n * 3, count = Math.floor(frames.length / size);
  const scores = new Float32Array(count);
  let prev: Float32Array | null = null;
  for (let k = 0; k < count; k++) {
    const off = k * size;
    const h = histogram(frames, off, n);
    if (prev) {
      let hd = 0;
      for (let i = 0; i < h.length; i++) hd += Math.abs(h[i]! - prev[i]!);
      let md = 0;
      for (let i = 0; i < size; i++) md += Math.abs(frames[off + i]! - frames[off - size + i]!);
      scores[k] = (hd / 6 + md / size / 255) / 2 * 1.6;
    }
    prev = h;
  }
  return scores;
}

/**
 * Frame indices where a new shot starts. `sensitivity` 0…1: higher finds softer cuts.
 * Cuts closer than `minGap` frames to each other are merged (flashes, strobes).
 */
export function detectCuts(scores: Float32Array, sensitivity: number, minGap: number): number[] {
  const s = Math.min(1, Math.max(0, sensitivity));
  const threshold = 0.5 - 0.4 * s;
  const contrast = 3.5 - 2 * s;
  const cuts: number[] = [];
  for (let k = 1; k < scores.length; k++) {
    const v = scores[k]!;
    if (v < threshold) continue;
    let sum = 0, m = 0;
    for (let j = Math.max(1, k - WINDOW); j < k; j++) { sum += scores[j]!; m++; }
    const base = m ? sum / m : 0;
    if (v < base * contrast + 0.02) continue;
    const last = cuts[cuts.length - 1];
    if (last !== undefined && k - last < minGap) { if (v > scores[last]!) cuts[cuts.length - 1] = k; continue; }
    cuts.push(k);
  }
  return cuts;
}
