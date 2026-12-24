import { describe, expect, it } from 'vitest';
import { VECTOR_TARGETS, chroma709, histogram, luma709, vectorscope, waveform } from '@core/scopes';

const solid = (w: number, h: number, rgb: [number, number, number]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...rgb, 255], i * 4);
  return { data, width: w, height: h };
};
/** Left-to-right grey ramp 0..255. */
const ramp = (w: number, h: number) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = Math.round((x / (w - 1)) * 255); data.set([v, v, v, 255], (y * w + x) * 4); }
  return { data, width: w, height: h };
};

describe('scopes', () => {
  it('luma uses BT.709 weights', () => {
    expect(luma709(255, 255, 255)).toBeCloseTo(255);
    expect(luma709(255, 0, 0)).toBeCloseTo(54.2, 1);
    expect(luma709(0, 255, 0)).toBeCloseTo(182.4, 1);
  });

  it('histogram counts every pixel once per channel', () => {
    const h = histogram(solid(10, 4, [255, 0, 128]));
    expect(h.r[255]).toBe(40);
    expect(h.g[0]).toBe(40);
    expect(h.b[128]).toBe(40);
    expect(h.y.reduce((a, b) => a + b, 0)).toBe(40);
  });

  it('waveform of a grey ramp climbs from black on the left to white on the right', () => {
    const cols = 8;
    const w = waveform(ramp(64, 4), cols, 'y');
    const peak = (c: number) => { let best = 0; for (let l = 0; l < 256; l++) if (w[c * 256 + l]! > w[c * 256 + best]!) best = l; return best; };
    for (let c = 1; c < cols; c++) expect(peak(c)).toBeGreaterThan(peak(c - 1));
    expect(peak(0)).toBeLessThan(32);
    expect(peak(cols - 1)).toBeGreaterThan(223);
    expect(w.reduce((a, b) => a + b, 0)).toBe(64 * 4);
  });

  it('parade channels split the colours', () => {
    const f = solid(4, 4, [200, 50, 10]);
    expect(waveform(f, 1, 'r')[200]).toBe(16);
    expect(waveform(f, 1, 'g')[50]).toBe(16);
    expect(waveform(f, 1, 'b')[10]).toBe(16);
  });

  it('vectorscope: greys sit in the centre, red up and left of it', () => {
    const size = 64;
    const grey = vectorscope(solid(4, 4, [128, 128, 128]), size);
    const centre = grey.indexOf(16);
    expect([Math.floor(centre / size), centre % size]).toEqual([size / 2, size / 2]);
    const red = vectorscope(solid(4, 4, [191, 0, 0]), size);
    const at = red.indexOf(16);
    const row = Math.floor(at / size), col = at % size;
    expect(row).toBeLessThan(size / 2);
    expect(col).toBeLessThan(size / 2);
    const t = VECTOR_TARGETS.find((x) => x.label === 'R')!;
    expect(col).toBe(Math.floor((t.cb + 0.5) * size));
    expect(row).toBe(Math.floor((0.5 - t.cr) * size));
  });

  it('colour difference of white and black is zero', () => {
    for (const v of [0, 255]) { const c = chroma709(v, v, v); expect(c.cb).toBeCloseTo(0); expect(c.cr).toBeCloseTo(0); }
  });
});
