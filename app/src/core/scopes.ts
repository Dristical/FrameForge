/**
 * Video scopes, computed from the rendered frame's RGBA pixels (the same frame preview shows and
 * export writes). Values are the encoded 8-bit levels, as broadcast scopes show them; luma and
 * colour difference use BT.709 weights.
 */

export interface ScopeFrame { data: ArrayLike<number>; width: number; height: number }
export type ScopeChannel = 'y' | 'r' | 'g' | 'b';

export const luma709 = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Count of pixels at each level 0–255, per channel and for luma. */
export function histogram(f: ScopeFrame): Record<ScopeChannel, Uint32Array> {
  const out = { y: new Uint32Array(256), r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256) };
  const d = f.data;
  for (let i = 0, n = f.width * f.height * 4; i < n; i += 4) {
    const r = d[i]!, g = d[i + 1]!, b = d[i + 2]!;
    out.r[r]!++; out.g[g]!++; out.b[b]!++;
    out.y[Math.round(luma709(r, g, b))]!++;
  }
  return out;
}

/**
 * Waveform: for each of `columns` vertical slices of the frame, how many pixels sit at each level.
 * Index [column * 256 + level]. Level 0 is black.
 */
export function waveform(f: ScopeFrame, columns: number, channel: ScopeChannel = 'y'): Uint32Array {
  const out = new Uint32Array(columns * 256);
  const d = f.data;
  const k = columns / f.width;
  for (let y = 0; y < f.height; y++) {
    for (let x = 0; x < f.width; x++) {
      const i = (y * f.width + x) * 4;
      const v = channel === 'y' ? Math.round(luma709(d[i]!, d[i + 1]!, d[i + 2]!)) : d[i + (channel === 'r' ? 0 : channel === 'g' ? 1 : 2)]!;
      out[Math.min(columns - 1, Math.floor(x * k)) * 256 + v]!++;
    }
  }
  return out;
}

/** Colour difference of an RGB value (0–255), each in −0.5..0.5 (BT.709). */
export function chroma709(r: number, g: number, b: number): { cb: number; cr: number } {
  const y = luma709(r, g, b) / 255;
  return { cb: (b / 255 - y) / 1.8556, cr: (r / 255 - y) / 1.5748 };
}

/**
 * Vectorscope: pixels binned by colour difference on a size × size grid. Index [row * size + col],
 * col from Cb (left = −0.5), row from Cr (top = +0.5), so red sits up and to the left of the
 * centre, as on a hardware scope.
 */
export function vectorscope(f: ScopeFrame, size: number): Uint32Array {
  const out = new Uint32Array(size * size);
  const d = f.data;
  for (let i = 0, n = f.width * f.height * 4; i < n; i += 4) {
    const { cb, cr } = chroma709(d[i]!, d[i + 1]!, d[i + 2]!);
    const col = Math.min(size - 1, Math.max(0, Math.floor((cb + 0.5) * size)));
    const row = Math.min(size - 1, Math.max(0, Math.floor((0.5 - cr) * size)));
    out[row * size + col]!++;
  }
  return out;
}

/** Where 75% colour bars land on the vectorscope (the target boxes), in the same −0.5..0.5 units. */
export const VECTOR_TARGETS: Array<{ label: string; cb: number; cr: number }> = (
  [['R', 191, 0, 0], ['Mg', 191, 0, 191], ['B', 0, 0, 191], ['Cy', 0, 191, 191], ['G', 0, 191, 0], ['Yl', 191, 191, 0]] as const
).map(([label, r, g, b]) => ({ label, ...chroma709(r, g, b) }));

/** The skin-tone line: hue angle of typical skin on the vectorscope, in radians from +Cb. */
export const SKIN_TONE_ANGLE = (123 * Math.PI) / 180;
