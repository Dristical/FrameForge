// Draws the FrameForge mark (the same geometry as src/ui/brand/LogoMark.tsx) into
// app/build/icon.ico for the installer and the .exe: PNG images at 16–256 px, rendered with 4×4
// supersampling. No dependencies, so it runs the same locally and in CI.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

type RGBA = [number, number, number, number];
interface Rect { x: number; y: number; w: number; h: number; r: number; fill: RGBA | 'heat'; stroke?: number }
const hex = (h: string, a = 255): RGBA => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), a];

// 64×64 design space, from LogoMark.tsx.
const shapes: Rect[] = [
  { x: 2, y: 2, w: 60, h: 60, r: 14, fill: hex('#1E2028') },
  { x: 2.75, y: 2.75, w: 58.5, h: 58.5, r: 13.25, fill: hex('#383C4A'), stroke: 1.5 },
  ...[13, 23, 33, 43].flatMap((x) => [
    { x: x + 1, y: 7, w: 6, h: 3, r: 1, fill: hex('#383C4A') },
    { x: x + 1, y: 54, w: 6, h: 3, r: 1, fill: hex('#383C4A') },
  ]),
  { x: 14, y: 16, w: 36, h: 8, r: 2, fill: 'heat' },
  { x: 14, y: 16, w: 8, h: 32, r: 2, fill: 'heat' },
  { x: 32, y: 16, w: 8, h: 32, r: 2, fill: 'heat' },
  { x: 14, y: 30, w: 14, h: 7, r: 2, fill: 'heat' },
  { x: 32, y: 30, w: 14, h: 7, r: 2, fill: 'heat' },
];
const stops: Array<[number, RGBA]> = [[0, hex('#FFD27A')], [0.5, hex('#F4B740')], [1, hex('#E0861F')]];
function heat(x: number, y: number): RGBA {
  const t = Math.min(1, Math.max(0, (x + y) / 128)); // the SVG gradient runs corner to corner
  const i = t <= 0.5 ? 0 : 1;
  const [t0, a] = stops[i]!, [t1, b] = stops[i + 1]!;
  const k = (t - t0) / (t1 - t0);
  return [0, 1, 2, 3].map((c) => a[c]! + (b[c]! - a[c]!) * k) as RGBA;
}
/** Is (x, y) inside a rounded rectangle? */
function inside(s: { x: number; y: number; w: number; h: number; r: number }, x: number, y: number): boolean {
  if (x < s.x || y < s.y || x > s.x + s.w || y > s.y + s.h) return false;
  const cx = Math.min(Math.max(x, s.x + s.r), s.x + s.w - s.r), cy = Math.min(Math.max(y, s.y + s.r), s.y + s.h - s.r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= s.r ** 2;
}
function covers(s: Rect, x: number, y: number): boolean {
  if (!s.stroke) return inside(s, x, y);
  const h = s.stroke / 2;
  return inside({ x: s.x - h, y: s.y - h, w: s.w + 2 * h, h: s.h + 2 * h, r: s.r + h }, x, y)
    && !inside({ x: s.x + h, y: s.y + h, w: s.w - 2 * h, h: s.h - 2 * h, r: Math.max(0, s.r - h) }, x, y);
}

function render(size: number): Buffer {
  const SS = 4, px = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) for (let qx = 0; qx < size; qx++) {
    const acc = [0, 0, 0, 0];
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const x = ((qx + (sx + 0.5) / SS) / size) * 64, y = ((py + (sy + 0.5) / SS) / size) * 64;
      let c: RGBA = [0, 0, 0, 0];
      for (const s of shapes) if (covers(s, x, y)) c = s.fill === 'heat' ? heat(x, y) : s.fill;
      const a = c[3] / 255;
      acc[0]! += c[0] * a; acc[1]! += c[1] * a; acc[2]! += c[2] * a; acc[3]! += a;
    }
    const o = (py * size + qx) * 4, a = acc[3]!;
    px[o] = a ? Math.round(acc[0]! / a) : 0; px[o + 1] = a ? Math.round(acc[1]! / a) : 0; px[o + 2] = a ? Math.round(acc[2]! / a) : 0;
    px[o + 3] = Math.round((a / (SS * SS)) * 255);
  }
  return png(size, px);
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size: number, rgba: Buffer): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map(render);
const header = Buffer.alloc(6); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
const entries = sizes.map((s, i) => {
  const e = Buffer.alloc(16);
  e[0] = s === 256 ? 0 : s; e[1] = s === 256 ? 0 : s; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
  e.writeUInt32LE(images[i]!.length, 8); e.writeUInt32LE(offset, 12); offset += images[i]!.length;
  return e;
});
const out = join(import.meta.dirname, '..', 'build');
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'icon.ico'), Buffer.concat([header, ...entries, ...images]));
writeFileSync(join(out, 'icon.png'), images.at(-1)!);
console.log(`Wrote build/icon.ico (${sizes.join(', ')} px)`);
