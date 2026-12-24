/**
 * Pure colour maths shared by preview and export: tone curves, colour wheels, LUT parsing.
 * The compositor's shader consumes what these produce.
 */
import { HSL_RANGES, neutralGrade, type ColorGrade, type Curve, type Wheel } from './model';

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * Evaluate a curve at 256 points with monotone cubic interpolation (Fritsch–Carlson), so a curve
 * never overshoots between its points (no wild bends or banding).
 */
export function sampleCurve(points: Curve): Float32Array {
  const pts = [...points].sort((a, b) => a[0] - b[0]);
  const n = pts.length;
  const out = new Float32Array(256);
  if (n < 2) { for (let i = 0; i < 256; i++) out[i] = i / 255; return out; }
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const d: number[] = [], m: number[] = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1]! - ys[i]!) / Math.max(1e-6, xs[i + 1]! - xs[i]!));
  m[0] = d[0]!; m[n - 1] = d[n - 2]!;
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i]! / d[i]!, b = m[i + 1]! / d[i]!, s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]!; m[i + 1] = t * b * d[i]!; }
  }
  let seg = 0;
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    if (x <= xs[0]!) { out[i] = clamp01(ys[0]!); continue; }
    if (x >= xs[n - 1]!) { out[i] = clamp01(ys[n - 1]!); continue; }
    while (seg < n - 2 && x > xs[seg + 1]!) seg++;
    const h = xs[seg + 1]! - xs[seg]!, t = (x - xs[seg]!) / h;
    const t2 = t * t, t3 = t2 * t;
    const y = (2 * t3 - 3 * t2 + 1) * ys[seg]! + (t3 - 2 * t2 + t) * h * m[seg]! + (-2 * t3 + 3 * t2) * ys[seg + 1]! + (t3 - t2) * h * m[seg + 1]!;
    out[i] = clamp01(y);
  }
  return out;
}

/** 256×1 RGBA table: each channel = its own curve applied after the master curve. */
export function curveTable(curves: ColorGrade['curves']): Uint8Array {
  const master = sampleCurve(curves.master);
  const ch = [sampleCurve(curves.red), sampleCurve(curves.green), sampleCurve(curves.blue)];
  const out = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const m = master[i]!;
    for (let c = 0; c < 3; c++) {
      const curve = ch[c]!, pos = m * 255, lo = Math.floor(pos), hi = Math.min(255, lo + 1), f = pos - lo;
      out[i * 4 + c] = Math.round((curve[lo]! * (1 - f) + curve[hi]! * f) * 255);
    }
    out[i * 4 + 3] = 255;
  }
  return out;
}

export const isIdentityCurve = (c: Curve) => c.length === 2 && c[0]![0] === 0 && c[0]![1] === 0 && c[1]![0] === 1 && c[1]![1] === 1;

/**
 * RGB offset for a colour wheel: the hue the puck points at, minus its luminance (so moving the
 * puck shifts colour without changing brightness), scaled by distance, plus the level.
 */
export function wheelVector(w: Wheel): [number, number, number] {
  const amount = Math.min(1, Math.hypot(w.x, w.y));
  const angle = Math.atan2(w.y, w.x);
  // Hue wheel with red at 0°, counter-clockwise (y up): r, g, b from cosine lobes 120° apart.
  const rgb = [0, 1, 2].map((k) => Math.cos(angle - (k * 2 * Math.PI) / 3)) as [number, number, number];
  const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return rgb.map((c) => (c - luma) * amount * 0.5 + w.level * 0.5) as [number, number, number];
}

/** Hue centres (degrees) of the HSL ranges, in HSL_RANGES order. */
export const HSL_CENTRES = [0, 30, 60, 120, 180, 240, 280, 320];

/** True when a grade changes nothing (lets the shader skip work and tests assert neutrality). */
export function isNeutralGrade(g: ColorGrade): boolean {
  const n = neutralGrade();
  const wheelsNeutral = (['lift', 'gamma', 'gain'] as const).every((k) => g[k].x === 0 && g[k].y === 0 && g[k].level === 0);
  return g.exposure === n.exposure && g.tint === 0 && g.highlights === 0 && g.shadows === 0 && wheelsNeutral && !g.lut
    && HSL_RANGES.every((r) => g.hsl[r].h === 0 && g.hsl[r].s === 0 && g.hsl[r].l === 0)
    && (['master', 'red', 'green', 'blue'] as const).every((c) => isIdentityCurve(g.curves[c]));
}

export interface CubeLut {
  title: string;
  size: number;
  /** RGB triples, red fastest, then green, then blue (the .cube order), values 0..1. */
  data: Float32Array;
}

export class LutError extends Error {}

/** Parse an Adobe/Resolve .cube 3D LUT (sizes 2–65). Domain other than 0..1 is rescaled. */
export function parseCube(text: string): CubeLut {
  let size = 0, title = '';
  let dmin = [0, 0, 0], dmax = [1, 1, 1];
  const values: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [key, ...rest] = line.split(/\s+/);
    if (key === 'TITLE') { title = line.slice(5).trim().replace(/^"|"$/g, ''); continue; }
    if (key === 'LUT_3D_SIZE') { size = Number(rest[0]); continue; }
    if (key === 'LUT_1D_SIZE') throw new LutError('1D LUTs are not supported; use a 3D .cube LUT');
    if (key === 'DOMAIN_MIN') { dmin = rest.map(Number); continue; }
    if (key === 'DOMAIN_MAX') { dmax = rest.map(Number); continue; }
    if (/^[A-Z_]+$/.test(key!)) continue; // other keywords (LUT_IN_VIDEO_RANGE, …)
    const nums = line.split(/\s+/).map(Number);
    if (nums.length !== 3 || nums.some((x) => !Number.isFinite(x))) throw new LutError(`Unreadable LUT line: "${line.slice(0, 40)}"`);
    values.push(...nums);
  }
  if (!Number.isInteger(size) || size < 2 || size > 65) throw new LutError('This .cube file has no valid LUT_3D_SIZE (2–65)');
  if (values.length !== size ** 3 * 3) throw new LutError(`This LUT should have ${size ** 3} entries but has ${values.length / 3}`);
  const data = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const c = i % 3;
    data[i] = clamp01((values[i]! - dmin[c]!) / ((dmax[c]! - dmin[c]!) || 1));
  }
  return { title, size, data };
}

/** Apply a LUT to one colour on the CPU (trilinear), used by tests to check the shader's maths. */
export function applyLut(lut: CubeLut, rgb: [number, number, number]): [number, number, number] {
  const n = lut.size;
  const p = rgb.map((v) => clamp01(v) * (n - 1));
  const i0 = p.map(Math.floor), f = p.map((v, k) => v - i0[k]!);
  const at = (r: number, g: number, b: number, c: number) => lut.data[((Math.min(n - 1, b) * n + Math.min(n - 1, g)) * n + Math.min(n - 1, r)) * 3 + c]!;
  return [0, 1, 2].map((c) => {
    let v = 0;
    for (let dr = 0; dr < 2; dr++) for (let dg = 0; dg < 2; dg++) for (let db = 0; db < 2; db++) {
      const w = (dr ? f[0]! : 1 - f[0]!) * (dg ? f[1]! : 1 - f[1]!) * (db ? f[2]! : 1 - f[2]!);
      v += w * at(i0[0]! + dr, i0[1]! + dg, i0[2]! + db, c);
    }
    return v;
  }) as [number, number, number];
}
