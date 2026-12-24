/**
 * Clip motion presets (entrance, exit, loop) and the effects that move a clip (camera shake, zoom
 * pulse). Pure functions of time, so preview, export and motion-blur sub-samples agree exactly.
 */
import { clamp01, ease, easeOutBack, type ResolvedTransform } from './animation';
import type { ClipMotion, Fx, LoopMotion, MotionType } from './model';
import type { Micros } from './time';

/** Smooth deterministic noise in −1..1 (value noise with smoothstep). */
export function noise1(x: number, seed = 0): number {
  const h = (n: number) => {
    const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const i = Math.floor(x), f = x - i;
  const u = f * f * (3 - 2 * f);
  return h(i) * (1 - u) + h(i + 1) * u;
}

/** Stable number from a string (clip ids seed per-clip randomness). */
export function seedOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10007) / 10007;
}

/**
 * Apply one entrance/exit movement. `p` runs 0 → 1 as the clip arrives (entering) or 1 → 0 as it
 * leaves, so the same curve plays forwards in and backwards out.
 */
function applyMove(tr: ResolvedTransform, type: MotionType, p: number, entering: boolean, W: number, H: number) {
  const e = ease('easeOut', p);
  switch (type) {
    case 'none': return;
    case 'fade': tr.opacity *= p; return;
    case 'zoomIn': tr.scale *= 0.6 + 0.4 * e; tr.opacity *= clamp01(p * 2); return;
    case 'zoomOut': tr.scale *= 1.4 - 0.4 * e; tr.opacity *= clamp01(p * 2); return;
    case 'slideLeft': tr.x += (1 - e) * W * (entering ? 1 : -1); return;
    case 'slideRight': tr.x -= (1 - e) * W * (entering ? 1 : -1); return;
    case 'slideUp': tr.y += (1 - e) * H * (entering ? 1 : -1); return;
    case 'slideDown': tr.y -= (1 - e) * H * (entering ? 1 : -1); return;
    case 'spin': tr.rotation += (1 - e) * (entering ? -180 : 180); tr.scale *= 0.3 + 0.7 * e; tr.opacity *= clamp01(p * 1.5); return;
    case 'pop': tr.scale *= entering ? 0.4 + 0.6 * easeOutBack(p) : 0.7 + 0.3 * p; tr.opacity *= clamp01(p * 2); return;
  }
}

/** Seconds per cycle of each loop motion at speed 1. */
const LOOP_PERIOD: Record<Exclude<LoopMotion, 'none'>, number> = { kenBurns: 0, pulse: 1.2, wiggle: 0.9, bounce: 0.8, float: 3, spin: 4 };

function applyLoop(tr: ResolvedTransform, type: LoopMotion, speed: number, rel: Micros, duration: Micros, W: number, H: number) {
  if (type === 'none') return;
  const s = rel / 1e6;
  if (type === 'kenBurns') {
    // A slow push in with a gentle drift across the clip's whole length.
    const u = duration > 0 ? clamp01(rel / duration) : 0;
    const k = ease('easeInOut', u);
    tr.scale *= 1 + 0.12 * speed * k;
    tr.x += (k - 0.5) * W * 0.04 * speed;
    tr.y += (0.5 - k) * H * 0.02 * speed;
    return;
  }
  const phase = (s * speed) / LOOP_PERIOD[type] * Math.PI * 2;
  switch (type) {
    case 'pulse': tr.scale *= 1 + 0.06 * (0.5 - 0.5 * Math.cos(phase)); return;
    case 'wiggle': tr.rotation += 6 * Math.sin(phase); return;
    case 'bounce': tr.y -= Math.abs(Math.sin(phase / 2)) * H * 0.04; return;
    case 'float': tr.y += Math.sin(phase) * H * 0.015; tr.x += Math.sin(phase * 0.5) * W * 0.01; return;
    case 'spin': tr.rotation += (s * speed * 360) / LOOP_PERIOD.spin; return;
  }
}

/** Apply a clip's motion presets at clip-relative time `rel` (W/H: project size). */
export function applyMotion(tr: ResolvedTransform, m: ClipMotion | undefined, rel: Micros, duration: Micros, W: number, H: number): void {
  if (!m) return;
  applyLoop(tr, m.loop.type, m.loop.speed, rel, duration, W, H);
  // Entrance and exit never overlap: on short clips each gets at most half the clip.
  const dIn = Math.min(m.in.duration, duration / 2), dOut = Math.min(m.out.duration, duration / 2);
  if (m.in.type !== 'none' && dIn > 0 && rel < dIn) applyMove(tr, m.in.type, clamp01(rel / dIn), true, W, H);
  const left = duration - rel;
  if (m.out.type !== 'none' && dOut > 0 && left < dOut) applyMove(tr, m.out.type, clamp01(left / dOut), false, W, H);
}

/** Effects that move the clip rather than change its pixels. */
export const TRANSFORM_FX = new Set<Fx['type']>(['shake', 'zoomPulse']);

/** Apply camera shake and zoom pulse from an effect stack. */
export function applyTransformFx(tr: ResolvedTransform, fx: readonly Fx[], rel: Micros, W: number, H: number, seed: number): void {
  const s = rel / 1e6;
  for (const f of fx) {
    if (f.amount <= 0) continue;
    if (f.type === 'shake') {
      const hz = 4 + f.speed * 14;
      const mag = f.amount * Math.min(W, H) * 0.035;
      tr.x += noise1(s * hz, seed * 13 + 1) * mag;
      tr.y += noise1(s * hz, seed * 13 + 2) * mag;
      tr.rotation += noise1(s * hz * 0.7, seed * 13 + 3) * f.amount * 2.5;
      tr.scale *= 1 + f.amount * 0.06; // zoom in slightly so the shaking edges stay off-screen
    } else if (f.type === 'zoomPulse') {
      const period = 1.2 - f.speed * 0.9; // 1.2 s … 0.3 s
      const u = (s % period) / period;
      tr.scale *= 1 + f.amount * 0.18 * Math.exp(-u * 6);
    }
  }
}

// ---------------------------------------------------------------- catalogue (labels shown in the app)

export const FX_INFO: Array<{ type: Fx['type']; label: string; description: string; hasSpeed: boolean }> = [
  { type: 'shake', label: 'Camera shake', description: 'Handheld wobble or hard impact shake', hasSpeed: true },
  { type: 'zoomPulse', label: 'Zoom pulse', description: 'Punchy zoom on a steady beat', hasSpeed: true },
  { type: 'flash', label: 'Flash', description: 'Bright white pulses', hasSpeed: true },
  { type: 'rgbSplit', label: 'RGB split', description: 'Colour channels pulled apart', hasSpeed: true },
  { type: 'glitch', label: 'Glitch', description: 'Bursts of torn, shifted slices', hasSpeed: true },
  { type: 'vhs', label: 'VHS', description: 'Tape wobble, colour bleed, scanlines', hasSpeed: true },
  { type: 'grain', label: 'Film grain', description: 'Moving film noise', hasSpeed: true },
  { type: 'lightLeak', label: 'Light leak', description: 'Warm glows drifting across', hasSpeed: true },
  { type: 'flare', label: 'Lens flare', description: 'A light source with glare and ghosts', hasSpeed: true },
  { type: 'bars', label: 'Cinematic bars', description: 'Letterbox bars, up to 2.39:1', hasSpeed: false },
];

export const MOTION_IN: Array<{ value: MotionType; label: string }> = [
  { value: 'none', label: 'None' }, { value: 'fade', label: 'Fade' }, { value: 'zoomIn', label: 'Zoom in' }, { value: 'zoomOut', label: 'Zoom out' },
  { value: 'slideLeft', label: 'Slide from right' }, { value: 'slideRight', label: 'Slide from left' }, { value: 'slideUp', label: 'Slide up' },
  { value: 'slideDown', label: 'Slide down' }, { value: 'spin', label: 'Spin' }, { value: 'pop', label: 'Pop' },
];

export const LOOPS: Array<{ value: LoopMotion; label: string }> = [
  { value: 'none', label: 'None' }, { value: 'kenBurns', label: 'Slow push (Ken Burns)' }, { value: 'pulse', label: 'Pulse' }, { value: 'wiggle', label: 'Wiggle' },
  { value: 'bounce', label: 'Bounce' }, { value: 'float', label: 'Float' }, { value: 'spin', label: 'Spin' },
];
