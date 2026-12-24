/**
 * Object tracking on small grey frames: normalised cross-correlation of a template around the
 * last position, with a slowly refreshed template so gradual changes in look are followed, and a
 * confidence score so a lost target stops the track instead of wandering off.
 */

export interface TrackPoint { x: number; y: number; score: number }

export interface TrackOptions {
  /** Half size of the template, pixels. */
  half: number;
  /** How far (pixels) the target may move between frames. */
  search: number;
  /** Below this correlation the target counts as lost. */
  minScore?: number;
}

function ncc(f: Uint8Array, w: number, cx: number, cy: number, t: Float32Array, half: number, tMean: number, tNorm: number): number {
  const size = half * 2 + 1;
  let sum = 0, sum2 = 0, cross = 0;
  for (let j = 0; j < size; j++) {
    const row = (cy - half + j) * w + cx - half;
    for (let i = 0; i < size; i++) {
      const v = f[row + i]!;
      sum += v; sum2 += v * v; cross += v * t[j * size + i]!;
    }
  }
  const n = size * size;
  const mean = sum / n;
  const norm = Math.sqrt(Math.max(1e-6, sum2 - n * mean * mean));
  return (cross - n * mean * tMean) / (norm * tNorm);
}

function template(f: Uint8Array, w: number, cx: number, cy: number, half: number): { t: Float32Array; mean: number; norm: number } {
  const size = half * 2 + 1;
  const t = new Float32Array(size * size);
  let sum = 0;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) { const v = f[(cy - half + j) * w + cx - half + i]!; t[j * size + i] = v; sum += v; }
  const mean = sum / t.length;
  let s2 = 0;
  for (const v of t) s2 += (v - mean) * (v - mean);
  return { t, mean, norm: Math.sqrt(Math.max(1e-6, s2)) };
}

/**
 * Track the patch centred on `start` through `frames` (each w×h grey). Returns one point per frame
 * until the target is lost or leaves the picture.
 */
export function trackPatch(frames: Uint8Array[], w: number, h: number, start: { x: number; y: number }, o: TrackOptions): TrackPoint[] {
  const { half, search } = o;
  const minScore = o.minScore ?? 0.5;
  const clampX = (x: number) => Math.min(w - half - 1, Math.max(half, x));
  const clampY = (y: number) => Math.min(h - half - 1, Math.max(half, y));
  let x = clampX(Math.round(start.x)), y = clampY(Math.round(start.y));
  if (!frames.length) return [];
  let tpl = template(frames[0]!, w, x, y, half);
  const first = tpl;
  const out: TrackPoint[] = [{ x, y, score: 1 }];
  let vx = 0, vy = 0;
  for (let k = 1; k < frames.length; k++) {
    const f = frames[k]!;
    // Search around the predicted position (constant velocity), coarse then fine.
    const px = clampX(Math.round(x + vx)), py = clampY(Math.round(y + vy));
    let best = -2, bx = px, by = py;
    for (let dy = -search; dy <= search; dy += 2) for (let dx = -search; dx <= search; dx += 2) {
      const cx = clampX(px + dx), cy = clampY(py + dy);
      const s = ncc(f, w, cx, cy, tpl.t, half, tpl.mean, tpl.norm);
      if (s > best) { best = s; bx = cx; by = cy; }
    }
    const cx0 = bx, cy0 = by;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const cx = clampX(cx0 + dx), cy = clampY(cy0 + dy);
      const s = ncc(f, w, cx, cy, tpl.t, half, tpl.mean, tpl.norm);
      if (s > best) { best = s; bx = cx; by = cy; }
    }
    if (best < minScore) break;
    vx = 0.6 * vx + 0.4 * (bx - x); vy = 0.6 * vy + 0.4 * (by - y);
    x = bx; y = by;
    out.push({ x, y, score: best });
    // Refresh the template a little each frame, anchored to the first look so it can't drift onto the background.
    const now = template(f, w, x, y, half);
    const t = new Float32Array(now.t.length);
    for (let i = 0; i < t.length; i++) t[i] = 0.6 * tpl.t[i]! + 0.25 * now.t[i]! + 0.15 * first.t[i]!;
    let sum = 0;
    for (const v of t) sum += v;
    const mean = sum / t.length;
    let s2 = 0;
    for (const v of t) s2 += (v - mean) * (v - mean);
    tpl = { t, mean, norm: Math.sqrt(Math.max(1e-6, s2)) };
  }
  return out;
}
