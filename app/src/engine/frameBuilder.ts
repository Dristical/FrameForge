/**
 * Converts a render plan (project pixels) into compositor layers (canvas pixels).
 * Shared by preview and export: only the way decoded frames are obtained differs.
 */
import type { MediaLayer, RenderPlan } from '../core/renderPlan';
import type { ResolvedTransform } from '../core/animation';
import type { Layer, LayerPose, LayerSource } from './compositor';
import { getLut } from './luts';
import { rasterizeText } from './textRenderer';

export interface FrameSource {
  source: LayerSource;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  /** Colour on the left half, matte on the right (width/height describe one half). */
  packed?: boolean;
}

/** Fraction of the canvas width text may use before wrapping. */
const TEXT_WRAP = 0.9;

export function buildLayers(plan: RenderPlan, canvasW: number, frameFor: (layer: MediaLayer) => FrameSource | null): Layer[] {
  const k = canvasW / plan.width;
  const out: Layer[] = [];
  for (const l of plan.layers) {
    if (l.kind === 'solid') {
      out.push({ kind: 'solid', color: l.color, opacity: l.opacity });
      continue;
    }
    const t = l.transform;
    if (l.kind === 'media') {
      const f = frameFor(l);
      if (!f) continue;
      out.push({
        kind: 'image', ...f, fit: 'contain', x: t.x * k, y: t.y * k, scale: t.scale, angle: t.rotation, opacity: t.opacity, effects: l.effects, wipe: l.wipe,
        grade: l.grade, lut: l.grade.lut ? getLut(l.grade.lut.id) : null, crop: l.crop, mask: l.mask, chroma: l.chroma, blend: l.blend,
        reveal: l.reveal, fx: l.fx.length ? l.fx : undefined, samples: poses(l.samples, k),
      });
      continue;
    }
    const raster = rasterizeText(l.text, k, plan.width * TEXT_WRAP, l.visibleChars, l.highlight);
    if (!raster) continue;
    out.push({ kind: 'image', source: raster.canvas, width: raster.width, height: raster.height, rotation: 0, fit: 'native', x: t.x * k, y: t.y * k, scale: t.scale, angle: t.rotation, opacity: t.opacity, samples: poses(l.samples, k) });
  }
  return out;
}

const poses = (samples: ResolvedTransform[] | undefined, k: number): LayerPose[] | undefined =>
  samples?.map((s) => ({ x: s.x * k, y: s.y * k, scale: s.scale, angle: s.rotation, opacity: s.opacity }));

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
