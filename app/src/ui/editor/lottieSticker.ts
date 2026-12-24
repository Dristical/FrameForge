/**
 * Animated (Lottie) stickers. The animation is drawn frame by frame with lottie-web's canvas
 * renderer (the build without expressions, so no eval) and encoded once into an MP4 that holds
 * colour on its left half and alpha on its right. The engine unpacks that like a cut-out video, so
 * preview and export draw exactly the same frames.
 */
import lottie from 'lottie-web/build/player/lottie_light_canvas';
import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH } from 'mediabunny';

interface LottieJson { fr: number; ip: number; op: number; w: number; h: number }

/** Longest side of the rendered sticker, in pixels. */
const SIZE = 512;
/** Animations shorter than this repeat until they fill it. */
const MIN_SECONDS = 3;
const MAX_SECONDS = 30;

export interface RenderedSticker { mp4: Uint8Array; seconds: number; width: number; height: number }

export async function renderLottie(json: LottieJson): Promise<RenderedSticker> {
  const k = SIZE / Math.max(json.w, json.h);
  const w = Math.max(2, Math.round((json.w * k) / 2) * 2);
  const h = Math.max(2, Math.round((json.h * k) / 2) * 2);
  const fps = Math.min(60, Math.max(1, json.fr));
  const cycle = (json.op - json.ip) / json.fr;
  const loops = Math.max(1, Math.min(Math.ceil(MIN_SECONDS / cycle), Math.floor(MAX_SECONDS / cycle) || 1));
  const frames = Math.max(1, Math.round(cycle * loops * fps));

  const draw = document.createElement('canvas');
  draw.width = w;
  draw.height = h;
  const ctx = draw.getContext('2d', { willReadFrequently: true })!;
  // No container: with one, lottie makes its own canvas and ignores the context given here.
  const anim = lottie.loadAnimation({
    renderer: 'canvas', loop: false, autoplay: false, animationData: structuredClone(json),
    rendererSettings: { context: ctx, clearCanvas: true, preserveAspectRatio: 'xMidYMid meet' },
  } as Parameters<typeof lottie.loadAnimation>[0]);
  await new Promise<void>((resolve) => { if (anim.isLoaded) resolve(); else anim.addEventListener('DOMLoaded', () => resolve()); });
  // Don't call anim.resize(): it resets the canvas state while lottie keeps its cached fill style,
  // so every shape after it would be drawn black.

  const packed = new OffscreenCanvas(w * 2, h);
  const pctx = packed.getContext('2d')!;
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const source = new CanvasSource(packed, { codec: 'avc', bitrate: QUALITY_HIGH, keyFrameInterval: 1 });
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();
  const out = pctx.createImageData(w * 2, h);
  try {
    for (let i = 0; i < frames; i++) {
      const t = i / fps;
      anim.goToAndStop(json.ip + ((t % cycle) * json.fr), true);
      const px = ctx.getImageData(0, 0, w, h).data;
      const o = out.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const s = (y * w + x) * 4, c = (y * w * 2 + x) * 4, a = c + w * 4;
          o[c] = px[s]!; o[c + 1] = px[s + 1]!; o[c + 2] = px[s + 2]!; o[c + 3] = 255;
          o[a] = o[a + 1] = o[a + 2] = px[s + 3]!; o[a + 3] = 255;
        }
      }
      pctx.putImageData(out, 0, 0);
      await source.add(t, 1 / fps);
    }
    source.close();
    await output.finalize();
  } finally {
    anim.destroy();
  }
  return { mp4: new Uint8Array((output.target as BufferTarget).buffer!), seconds: frames / fps, width: w, height: h };
}
