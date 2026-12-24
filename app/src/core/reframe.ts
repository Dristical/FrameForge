/**
 * Smart reframe and tracking → keyframes. A subject path (from face detection, motion, or the
 * object tracker) becomes a smooth "camera operator" path: it ignores small wobbles inside a dead
 * zone, follows with a gentle ease, holds through short misses, and never shows past the frame edge.
 */
import type { Keyframe } from './model';
import type { Micros } from './time';

export interface SubjectSample {
  /** Seconds from the start of the analysed range. */
  t: number;
  /** Subject centre as fractions of the source picture (0..1), or null when nothing was found. */
  x: number | null;
  y: number | null;
}

export interface CameraPoint { t: number; cx: number; cy: number }

/**
 * Smooth camera centre (fractions of the source) at every sample. The whole clip is known in
 * advance, so smoothing runs forwards and backwards and averages the two: the camera eases without
 * trailing behind the subject.
 */
export function cameraPath(samples: SubjectSample[], opts: { deadZone?: number; follow?: number } = {}): CameraPoint[] {
  const dead = opts.deadZone ?? 0.06;
  const follow = opts.follow ?? 0.25;
  const found = samples.filter((s) => s.x !== null && s.y !== null);
  if (!found.length) return [];
  // Fill gaps by holding the last (or first) known position.
  let lx = found[0]!.x!, ly = found[0]!.y!;
  const filled = samples.map((s) => {
    if (s.x !== null && s.y !== null) { lx = s.x; ly = s.y; }
    return { t: s.t, x: lx, y: ly };
  });
  // Median of 5 removes one-sample detector glitches.
  const med = (arr: number[]) => [...arr].sort((a, b) => a - b)[Math.floor(arr.length / 2)]!;
  const clean = filled.map((s, i) => {
    const win = filled.slice(Math.max(0, i - 2), i + 3);
    return { t: s.t, x: med(win.map((w) => w.x)), y: med(win.map((w) => w.y)) };
  });
  // Only re-aim when the subject leaves the dead zone around where the camera is pointing.
  let tx = clean[0]!.x, ty = clean[0]!.y;
  const aims = clean.map((s) => {
    if (Math.abs(s.x - tx) > dead) tx = s.x;
    if (Math.abs(s.y - ty) > dead) ty = s.y;
    return { x: tx, y: ty };
  });
  const ease = (vals: number[]) => {
    const fwd = [...vals], back = [...vals];
    for (let i = 1; i < vals.length; i++) fwd[i] = fwd[i - 1]! + (vals[i]! - fwd[i - 1]!) * follow;
    for (let i = vals.length - 2; i >= 0; i--) back[i] = back[i + 1]! + (vals[i]! - back[i + 1]!) * follow;
    return vals.map((_, i) => (fwd[i]! + back[i]!) / 2);
  };
  const xs = ease(aims.map((a) => a.x)), ys = ease(aims.map((a) => a.y));
  return clean.map((s, i) => ({ t: s.t, cx: xs[i]!, cy: ys[i]! }));
}

export interface ReframeResult {
  /** Clip scale (1 = fit inside the canvas) that fills the canvas. */
  scale: number;
  x: Keyframe[];
  y: Keyframe[];
}

/**
 * Keyframes that keep the camera point centred on a W×H canvas for a srcW×srcH clip, scaled to
 * fill (times relative to the clip start, offset by `startUs`). Keyframes are thinned to at most
 * one per `everyUs` and wherever the path turns.
 */
export function reframeKeyframes(path: CameraPoint[], srcW: number, srcH: number, W: number, H: number, startUs: Micros, everyUs: Micros = 400_000, extraZoom = 1): ReframeResult {
  const contain = Math.min(W / srcW, H / srcH);
  const cover = Math.max(W / srcW, H / srcH) * extraZoom;
  const scale = cover / contain;
  const dispW = srcW * cover, dispH = srcH * cover;
  const maxX = Math.max(0, (dispW - W) / 2), maxY = Math.max(0, (dispH - H) / 2);
  const xs: Keyframe[] = [], ys: Keyframe[] = [];
  let lastT = -Infinity;
  path.forEach((p, i) => {
    const t = startUs + Math.round(p.t * 1e6);
    const last = i === path.length - 1;
    if (!last && t - lastT < everyUs) return;
    lastT = t;
    const x = Math.round(Math.min(maxX, Math.max(-maxX, -(p.cx - 0.5) * dispW))) || 0;
    const y = Math.round(Math.min(maxY, Math.max(-maxY, -(p.cy - 0.5) * dispH))) || 0;
    xs.push({ t, value: x, easing: 'easeInOut' });
    ys.push({ t, value: y, easing: 'easeInOut' });
  });
  const dedupe = (k: Keyframe[]) => k.filter((kf, i) => i === 0 || i === k.length - 1 || kf.value !== k[i - 1]!.value || kf.value !== k[i + 1]!.value);
  return { scale, x: dedupe(xs), y: dedupe(ys) };
}
