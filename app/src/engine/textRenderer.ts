/**
 * Rasterises text layers to canvases with Canvas2D. Results are cached by content + style + scale,
 * so a static title costs nothing per frame; typewriter animations cache one canvas per step.
 */
import type { TextSpec } from '../core/model';
import { FONTS, fontFamilyCss } from '../core/text';

export interface RasterText {
  canvas: OffscreenCanvas;
  width: number;
  height: number;
}

const cache = new Map<string, RasterText>();
const MAX_CACHE = 64;

/** Make sure every bundled font face is loaded before text is drawn (first frame + export). */
export async function loadFonts(): Promise<void> {
  await Promise.all(Object.values(FONTS).flatMap((f) => f.weights.map((w) => document.fonts.load(`${w} 64px "${f.family}"`))));
  fontsReady = true;
  cache.clear(); // anything drawn before the fonts arrived used a fallback face
}

/** Forget drawn text (call after more font faces have loaded). */
export function fontsChanged(): void { cache.clear(); }

let fontsReady = false;
/** True once every bundled font is loaded (export waits for this; tests read it). */
export const areFontsReady = () => fontsReady;

/**
 * @param scale canvas pixels per project pixel
 * @param maxWidth wrap width in project pixels
 */
export function rasterizeText(spec: TextSpec, scale: number, maxWidth: number, visibleChars?: number, highlight?: { word: number; color: string }): RasterText | null {
  const chars = Array.from(spec.content);
  const content = visibleChars === undefined ? spec.content : chars.slice(0, visibleChars).join('');
  const key = JSON.stringify([spec.style, spec.content, content.length, Math.round(scale * 1000), Math.round(maxWidth), highlight?.word ?? -1, highlight?.color ?? '']);
  const hit = cache.get(key);
  if (hit) return hit;

  const s = spec.style;
  const size = s.size * scale;
  const font = `${s.weight} ${size}px ${fontFamilyCss(s.font)}`;
  const measure = new OffscreenCanvas(1, 1).getContext('2d')!;
  measure.font = font;

  // Wrap using the FULL text so typewriter lines don't reflow as letters appear.
  const lines = wrap(measure, spec.content, maxWidth * scale);
  let remaining = Array.from(content).length;
  const shown = lines.map((line) => {
    const arr = Array.from(line);
    const part = arr.slice(0, Math.max(0, remaining)).join('');
    remaining -= arr.length + 1; // +1 for the break consumed between lines
    return part;
  });
  if (!shown.some((l) => l.trim().length) && visibleChars !== undefined) return null;

  const lineH = size * 1.18;
  const widths = lines.map((l) => measure.measureText(l).width);
  const textW = Math.max(1, ...widths);
  const pad = Math.ceil((s.box ? size * 0.35 : 0) + s.outlineWidth * scale + (s.shadow ? size * 0.12 : 0) + 2);
  const w = Math.ceil(textW + pad * 2);
  const h = Math.ceil(lineH * lines.length + pad * 2);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d')!;
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = s.align;
  ctx.lineJoin = 'round';
  const x = s.align === 'left' ? pad : s.align === 'right' ? w - pad : w / 2;

  if (s.box) {
    ctx.fillStyle = s.boxColor;
    const r = size * 0.18;
    lines.forEach((_, i) => {
      const lw = widths[i]! + size * 0.5;
      const lx = s.align === 'left' ? pad - size * 0.25 : s.align === 'right' ? w - pad - lw + size * 0.25 : (w - lw) / 2;
      ctx.beginPath();
      ctx.roundRect(lx, pad + i * lineH - size * 0.05, lw, lineH + size * 0.1, r);
      ctx.fill();
    });
  }
  shown.forEach((line, i) => {
    const y = pad + i * lineH + lineH / 2;
    if (s.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = size * 0.12;
      ctx.shadowOffsetY = size * 0.04;
    }
    if (s.outlineWidth > 0) {
      ctx.strokeStyle = s.outlineColor;
      ctx.lineWidth = s.outlineWidth * scale * 2;
      ctx.strokeText(line, x, y);
      ctx.shadowColor = 'transparent';
    }
    ctx.fillStyle = s.color;
    ctx.fillText(line, x, y);
    ctx.shadowColor = 'transparent';
  });
  if (highlight) drawHighlight(ctx, lines, shown, widths, highlight, x, pad, lineH, s.align);

  const out = { canvas, width: w, height: h };
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}

/** Repaint the spoken word in the highlight colour, over the plain fill (the outline stays). */
function drawHighlight(ctx: OffscreenCanvasRenderingContext2D, lines: string[], shown: string[], widths: number[], hl: { word: number; color: string },
  anchorX: number, pad: number, lineH: number, align: CanvasTextAlign) {
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = shown[i] ?? '';
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(lines[i]!))) {
      if (n++ !== hl.word) continue;
      if (m.index + m[0].length > line.length) return; // not revealed yet (typewriter)
      const left = align === 'left' ? anchorX : align === 'right' ? anchorX - widths[i]! : anchorX - widths[i]! / 2;
      const prevAlign = ctx.textAlign;
      ctx.textAlign = 'left';
      ctx.fillStyle = hl.color;
      ctx.fillText(m[0], left + ctx.measureText(lines[i]!.slice(0, m.index)).width, pad + i * lineH + lineH / 2);
      ctx.textAlign = prevAlign;
      return;
    }
  }
}

function wrap(ctx: OffscreenCanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/(\s+)/);
    let line = '';
    for (const word of words) {
      const test = line + word;
      if (line.trim() && ctx.measureText(test).width > max) {
        out.push(line.trimEnd());
        line = word.trimStart();
      } else line = test;
    }
    out.push(line);
  }
  return out;
}
