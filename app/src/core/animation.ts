import type { Animated, Easing, Keyframe, Transform } from './model';
import type { Micros } from './time';

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function ease(e: Easing, u: number): number {
  const x = clamp01(u);
  switch (e) {
    case 'linear': return x;
    case 'easeIn': return x * x * x;
    case 'easeOut': return 1 - Math.pow(1 - x, 3);
    case 'easeInOut': return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'hold': return 0;
  }
}

/** Overshooting ease used by "pop" text animations. */
export function easeOutBack(u: number): number {
  const x = clamp01(u), c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/** Value of an animated property at clip-relative time `t`. */
export function valueAt(a: Animated, t: Micros): number {
  const k = a.keyframes;
  if (!k?.length) return a.value;
  if (t <= k[0]!.t) return k[0]!.value;
  const last = k[k.length - 1]!;
  if (t >= last.t) return last.value;
  for (let i = 0; i < k.length - 1; i++) {
    const a0 = k[i]!, a1 = k[i + 1]!;
    if (t >= a0.t && t < a1.t) {
      const u = (t - a0.t) / (a1.t - a0.t);
      return a0.value + (a1.value - a0.value) * ease(a0.easing, u);
    }
  }
  return last.value;
}

/** Keyframe at time `t` within `tolerance` µs, if any. */
export function keyframeAt(a: Animated, t: Micros, tolerance: Micros): Keyframe | undefined {
  return a.keyframes?.find((k) => Math.abs(k.t - t) <= tolerance);
}

export interface ResolvedTransform { x: number; y: number; scale: number; rotation: number; opacity: number }

export function resolveTransform(tr: Transform, t: Micros): ResolvedTransform {
  return { x: valueAt(tr.x, t), y: valueAt(tr.y, t), scale: valueAt(tr.scale, t), rotation: valueAt(tr.rotation, t), opacity: valueAt(tr.opacity, t) };
}

/** Shift every keyframe by `delta` µs (used when trimming a clip's start or splitting). */
export function shiftKeyframes(tr: Transform, delta: Micros): void {
  for (const prop of Object.values(tr) as Animated[]) {
    if (prop.keyframes) for (const k of prop.keyframes) k.t += delta;
  }
}
