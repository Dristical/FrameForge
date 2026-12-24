/**
 * Built-in stickers: original vector shapes (released as CC0 with FrameForge), drawn on a 100×100
 * grid. The app renders them to transparent PNGs and places them like any image, with a motion
 * preset so they arrive and move.
 */
import type { LoopMotion, MotionType } from './model';

export interface StickerLayer {
  d: string;
  fill?: string;
  stroke?: string;
  width?: number;
}

export interface Sticker {
  id: string;
  label: string;
  layers: StickerLayer[];
  animIn: MotionType;
  loop: LoopMotion;
}

const INK = '#1b1b22';

/** A regular star/burst polygon path. */
function spikes(points: number, outer: number, inner: number, rot = -90): string {
  const pts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = ((rot + (i * 180) / points) * Math.PI) / 180;
    pts.push(`${(50 + r * Math.cos(a)).toFixed(2)} ${(50 + r * Math.sin(a)).toFixed(2)}`);
  }
  return `M${pts.join(' L')} Z`;
}

const circle = (cx: number, cy: number, r: number) => `M${cx - r} ${cy} A${r} ${r} 0 1 0 ${cx + r} ${cy} A${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;

export const STICKERS: Sticker[] = [
  { id: 'star', label: 'Star', animIn: 'pop', loop: 'wiggle', layers: [{ d: spikes(5, 46, 20), fill: '#ffd23f', stroke: INK, width: 4 }] },
  {
    id: 'heart', label: 'Heart', animIn: 'pop', loop: 'pulse',
    layers: [{ d: 'M50 88 C22 66 8 49 8 33 C8 19 19 9 31 9 C40 9 46 14 50 21 C54 14 60 9 69 9 C81 9 92 19 92 33 C92 49 78 66 50 88 Z', fill: '#ff4d6d', stroke: INK, width: 4 }],
  },
  {
    id: 'sparkle', label: 'Sparkle', animIn: 'zoomIn', loop: 'pulse',
    layers: [{ d: 'M50 4 C54 36 64 46 96 50 C64 54 54 64 50 96 C46 64 36 54 4 50 C36 46 46 36 50 4 Z', fill: '#fff4b8', stroke: '#f4a300', width: 3 }],
  },
  { id: 'arrow', label: 'Arrow', animIn: 'slideRight', loop: 'float', layers: [{ d: 'M6 38 H56 V18 L94 50 L56 82 V62 H6 Z', fill: '#4dd2ff', stroke: INK, width: 4 }] },
  {
    id: 'bubble', label: 'Speech bubble', animIn: 'pop', loop: 'none',
    layers: [{ d: 'M16 12 H84 Q92 12 92 20 V60 Q92 68 84 68 H46 L26 90 L30 68 H16 Q8 68 8 60 V20 Q8 12 16 12 Z', fill: '#ffffff', stroke: INK, width: 4 }],
  },
  { id: 'burst', label: 'Burst', animIn: 'pop', loop: 'wiggle', layers: [{ d: spikes(12, 47, 31), fill: '#ff7a1a', stroke: INK, width: 4 }, { d: spikes(12, 34, 22, -75), fill: '#ffd23f' }] },
  { id: 'bolt', label: 'Lightning', animIn: 'zoomOut', loop: 'pulse', layers: [{ d: 'M60 4 L18 56 H46 L36 96 L84 38 H56 Z', fill: '#ffe14d', stroke: INK, width: 4 }] },
  {
    id: 'check', label: 'Tick', animIn: 'pop', loop: 'none',
    layers: [{ d: circle(50, 50, 44), fill: '#2ecc71', stroke: INK, width: 4 }, { d: 'M28 52 L44 68 L74 34', stroke: '#ffffff', width: 10 }],
  },
  {
    id: 'cross', label: 'Cross', animIn: 'pop', loop: 'none',
    layers: [{ d: circle(50, 50, 44), fill: '#ff4757', stroke: INK, width: 4 }, { d: 'M33 33 L67 67 M67 33 L33 67', stroke: '#ffffff', width: 10 }],
  },
  {
    id: 'crown', label: 'Crown', animIn: 'slideDown', loop: 'bounce',
    layers: [{ d: 'M10 78 L14 26 L34 48 L50 16 L66 48 L86 26 L90 78 Z', fill: '#ffc83d', stroke: INK, width: 4 }, { d: 'M10 78 H90 V88 H10 Z', fill: '#e89b0c', stroke: INK, width: 4 }],
  },
  {
    id: 'smile', label: 'Smile', animIn: 'spin', loop: 'wiggle',
    layers: [
      { d: circle(50, 50, 44), fill: '#ffd23f', stroke: INK, width: 4 },
      { d: `${circle(35, 40, 6)} ${circle(65, 40, 6)}`, fill: INK },
      { d: 'M28 58 Q50 82 72 58', stroke: INK, width: 6 },
    ],
  },
  {
    id: 'ring', label: 'Circle highlight', animIn: 'zoomIn', loop: 'pulse',
    layers: [{ d: 'M50 8 C76 8 93 26 92 50 C91 76 72 92 48 92 C22 91 7 72 8 48 C9 26 28 10 54 9', stroke: '#ff3b3b', width: 6 }],
  },
];

export const stickerById = (id: string) => STICKERS.find((s) => s.id === id);
