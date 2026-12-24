/**
 * How timeline time maps to source-media time for a media clip: constant speed, speed curves
 * (ramps) and reverse playback. Everything that needs "which source frame is shown" goes through
 * here (render plan, trims, splits, freeze frames, audio), so the mapping can't drift.
 */
import type { Asset, MediaClip, SpeedPoint } from './model';
import { frameToMicros, type Micros } from './time';

export const RAMP_MIN = 0.1;
export const RAMP_MAX = 8;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Speed at position u (0..1) of a ramp; constant beyond the ends. */
export function rampSpeedAt(points: readonly SpeedPoint[], u: number): number {
  if (u <= points[0]!.u) return points[0]!.speed;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!, b = points[i + 1]!;
    if (u <= b.u) return b.u === a.u ? b.speed : a.speed + ((b.speed - a.speed) * (u - a.u)) / (b.u - a.u);
  }
  return points[points.length - 1]!.speed;
}

/** ∫₀ᵘ speed(v) dv for a piecewise-linear ramp (extrapolated with the end speeds outside 0..1). */
export function rampIntegral(points: readonly SpeedPoint[], u: number): number {
  if (u <= 0) return u * points[0]!.speed;
  let area = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!, b = points[i + 1]!;
    if (u <= a.u) break;
    const end = Math.min(u, b.u);
    area += ((rampSpeedAt(points, a.u) + rampSpeedAt(points, end)) / 2) * (end - a.u);
  }
  const last = points[points.length - 1]!;
  if (u > last.u) area += (u - last.u) * last.speed;
  return area;
}

/** Average speed over the clip: source span ÷ timeline duration. */
export const averageSpeed = (clip: Pick<MediaClip, 'speed' | 'ramp'>): number => (clip.ramp ? rampIntegral(clip.ramp, 1) : clip.speed);

/** Speed at the clip's first / last frame (used when trimming outwards). */
export const startSpeed = (clip: Pick<MediaClip, 'speed' | 'ramp'>) => (clip.ramp ? clip.ramp[0]!.speed : clip.speed);
export const endSpeed = (clip: Pick<MediaClip, 'speed' | 'ramp'>) => (clip.ramp ? clip.ramp[clip.ramp.length - 1]!.speed : clip.speed);

/** Source µs advanced at clip-relative timeline time `rel` (may be outside 0..duration). */
export function sourceOffset(clip: Pick<MediaClip, 'speed' | 'ramp' | 'duration'>, rel: Micros): Micros {
  if (!clip.ramp) return Math.round(rel * clip.speed);
  return Math.round(clip.duration * rampIntegral(clip.ramp, rel / clip.duration));
}

/** How much source media the clip covers. */
export const sourceSpan = (clip: Pick<MediaClip, 'speed' | 'ramp' | 'duration'>): Micros => sourceOffset(clip, clip.duration);

/**
 * Time in the *original* (forward) media shown at clip-relative time `rel`. For reversed clips the
 * clip's position is measured in the reversed media and converted back here.
 */
export function forwardSourceTime(clip: MediaClip, asset: Pick<Asset, 'kind' | 'media'>, rel: Micros): Micros {
  const r = clip.in + sourceOffset(clip, rel);
  if (!clip.reverse || asset.kind === 'image') return r;
  return asset.media.durationUs - frameDuration(asset) - r;
}

/** Length of one source frame (30 fps assumed when unknown). */
export const frameDuration = (asset: Pick<Asset, 'media'>): Micros => frameToMicros(1, { num: Math.round(asset.media.fps || 30), den: 1 });

/**
 * The part of a ramp between positions a and b (fractions of the clip, may lie outside 0..1),
 * renormalised to 0..1. Used when splitting or trimming a clip with a speed curve.
 */
export function sliceRamp(points: readonly SpeedPoint[], a: number, b: number): SpeedPoint[] {
  const out: SpeedPoint[] = [{ u: 0, speed: rampSpeedAt(points, a) }];
  for (const p of points) if (p.u > a && p.u < b) out.push({ u: (p.u - a) / (b - a), speed: p.speed });
  out.push({ u: 1, speed: rampSpeedAt(points, b) });
  return out;
}

/** Validate and tidy a ramp: sorted, clamped, endpoints at 0 and 1, at most 16 points. */
export function normalizeRamp(points: readonly SpeedPoint[]): SpeedPoint[] {
  const pts = [...points]
    .map((p) => ({ u: clamp(p.u, 0, 1), speed: Math.round(clamp(p.speed, RAMP_MIN, RAMP_MAX) * 100) / 100 }))
    .sort((x, y) => x.u - y.u)
    .slice(0, 16);
  if (!pts.length) return [{ u: 0, speed: 1 }, { u: 1, speed: 1 }];
  if (pts[0]!.u > 0) pts.unshift({ u: 0, speed: pts[0]!.speed });
  if (pts[pts.length - 1]!.u < 1) pts.push({ u: 1, speed: pts[pts.length - 1]!.speed });
  return pts;
}

export interface RampPreset { id: string; label: string; points: SpeedPoint[] }

/** Speed curve presets (original shapes; edit any point afterwards). */
export const RAMP_PRESETS: RampPreset[] = [
  { id: 'rampUp', label: 'Speed up', points: [{ u: 0, speed: 0.5 }, { u: 1, speed: 2.5 }] },
  { id: 'rampDown', label: 'Slow down', points: [{ u: 0, speed: 2.5 }, { u: 1, speed: 0.5 }] },
  { id: 'hero', label: 'Hero moment', points: [{ u: 0, speed: 2 }, { u: 0.35, speed: 2 }, { u: 0.5, speed: 0.3 }, { u: 0.65, speed: 2 }, { u: 1, speed: 2 }] },
  { id: 'rush', label: 'Rush', points: [{ u: 0, speed: 0.6 }, { u: 0.4, speed: 0.6 }, { u: 0.5, speed: 4 }, { u: 0.6, speed: 0.6 }, { u: 1, speed: 0.6 }] },
  { id: 'pulse', label: 'Pulse', points: [{ u: 0, speed: 1 }, { u: 0.25, speed: 3 }, { u: 0.5, speed: 0.5 }, { u: 0.75, speed: 3 }, { u: 1, speed: 1 }] },
];
