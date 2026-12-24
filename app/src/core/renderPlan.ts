/**
 * The render plan: a pure description of exactly what is drawn at time t.
 * The preview engine and the exporter both draw from this, so they cannot disagree.
 */
import { clamp01, ease, easeOutBack, resolveTransform, type ResolvedTransform } from './animation';
import { forwardSourceTime, frameDuration } from './clipTime';
import { applyMotion, applyTransformFx, seedOf, TRANSFORM_FX } from './motion';
import { nestTransform } from './compound';
import {
  clipProcessKey, isMedia, type Asset, type BlendMode, type ChromaKey, type Clip, type ColorGrade, type Crop, type Effects, type Mask, type MediaClip, type Project,
  type CompoundClip, type FxType, type TextClip, type TextSpec, type Track,
} from './model';
import { frameToMicros } from './time';
import { clipAt, clipEnd, touchingPrevious } from './timeline';
import type { Micros } from './time';

export interface MediaLayer {
  kind: 'media';
  clipId: string;
  asset: Asset;
  /** Time in the original (forward) media to show, µs from its start. */
  sourceUs: Micros;
  /** The clip plays backwards (a reversed copy of the media decodes faster when available). */
  reverse: boolean;
  /** Prepared-file key for stabilised / background-removed video ('' = none; see clipProcessKey). */
  process: string;
  transform: ResolvedTransform;
  effects: Effects;
  grade: ColorGrade;
  crop: Crop;
  mask: Mask;
  chroma: ChromaKey;
  blend: BlendMode;
  /** Reveal only the left `wipe` fraction of the canvas (wipe transition). */
  wipe?: number;
  /** Reveal a centred circle of this radius (fraction of the canvas half-diagonal; circle transition). */
  reveal?: number;
  /** Pixel effects in the order they apply. */
  fx: LayerFx[];
  /** Transforms across the shutter, for motion blur (absent when the clip isn't moving). */
  samples?: ResolvedTransform[];
}

/** One pixel effect, resolved for this frame. */
export interface LayerFx {
  type: Exclude<FxType, 'shake' | 'zoomPulse'>;
  amount: number;
  speed: number;
  /** Clip-relative seconds, for animated effects. */
  time: number;
  /** Per-clip random seed (0..1). */
  seed: number;
}

export interface TextLayer {
  kind: 'text';
  clipId: string;
  text: TextSpec;
  /** Characters shown (typewriter); undefined = all. */
  visibleChars?: number;
  /** Word being spoken (index among whitespace-separated words) and its colour, for auto captions. */
  highlight?: { word: number; color: string };
  transform: ResolvedTransform;
  samples?: ResolvedTransform[];
}

export interface SolidLayer {
  kind: 'solid';
  color: [number, number, number];
  opacity: number;
}

export type PlanLayer = MediaLayer | TextLayer | SolidLayer;

export interface RenderPlan {
  width: number;
  height: number;
  background: string;
  /** Bottom first. */
  layers: PlanLayer[];
}

export function renderPlan(p: Project, t: Micros): RenderPlan {
  const layers: PlanLayer[] = [];
  // Video tracks bottom to top, then captions over everything.
  for (const kind of ['video', 'caption'] as const) {
    for (const track of p.tracks) {
      if (track.kind !== kind || track.hidden) continue;
      const own = trackLayers(p, track, t);
      addMotionBlur(p, track, t, own);
      layers.push(...own);
    }
  }
  return { width: p.settings.width, height: p.settings.height, background: p.settings.background, layers };
}

const MAX_BLUR_SAMPLES = 12;

/**
 * Give moving layers the transforms they pass through while the shutter is open (centred on t,
 * lasting `motionBlur` of a frame). The compositor averages a draw at each one.
 */
function addMotionBlur(p: Project, track: Track, t: Micros, layers: PlanLayer[]) {
  const blurred = layers.filter((l): l is MediaLayer | TextLayer => l.kind !== 'solid' && (findTrackClip(track, l.clipId)?.motion?.motionBlur ?? 0) > 0);
  if (!blurred.length) return;
  const frame = frameToMicros(1, p.settings.fps);
  const shutter = Math.max(...blurred.map((l) => findTrackClip(track, l.clipId)!.motion!.motionBlur)) * frame;
  // First estimate how far things move, to pick enough samples for a smooth smear.
  const at = (dt: number) => trackLayers(p, track, t + dt);
  const ends = [at(-shutter / 2), at(shutter / 2)];
  for (const l of blurred) {
    const clip = findTrackClip(track, l.clipId)!;
    const sh = clip.motion!.motionBlur * frame;
    const a = ends[0]!.find((x) => x.kind !== 'solid' && x.clipId === l.clipId) as MediaLayer | TextLayer | undefined;
    const b = ends[1]!.find((x) => x.kind !== 'solid' && x.clipId === l.clipId) as MediaLayer | TextLayer | undefined;
    if (!a || !b) continue;
    const reach = Math.max(p.settings.width, p.settings.height) * 0.5;
    const travel = Math.hypot(b.transform.x - a.transform.x, b.transform.y - a.transform.y)
      + Math.abs(b.transform.scale - a.transform.scale) * reach + (Math.abs(b.transform.rotation - a.transform.rotation) * Math.PI / 180) * reach;
    if (travel < 1) continue;
    const n = Math.min(MAX_BLUR_SAMPLES, Math.max(3, Math.ceil(travel / 3)));
    const samples: ResolvedTransform[] = [];
    for (let i = 0; i < n; i++) {
      const dt = (i / (n - 1) - 0.5) * sh;
      const s = at(dt).find((x) => x.kind !== 'solid' && x.clipId === l.clipId) as MediaLayer | TextLayer | undefined;
      if (s) samples.push(s.transform);
    }
    if (samples.length > 1) l.samples = samples;
  }
}

const findTrackClip = (track: Track, id: string) => track.clips.find((c) => c.id === id);

/** Active transition window around a cut, if `t` is inside one. */
export function transitionAt(track: Track, t: Micros): { from: MediaClip; to: MediaClip; progress: number; duration: Micros } | null {
  for (const clip of track.clips) {
    if (!isMedia(clip) || !clip.transitionIn) continue;
    const prev = touchingPrevious(track, clip);
    if (!prev || !isMedia(prev)) continue;
    const d = Math.min(clip.transitionIn.duration, prev.duration, clip.duration);
    const start = clip.start - d / 2;
    if (t >= start && t < start + d) return { from: prev, to: clip, progress: (t - start) / d, duration: d };
    if (clip.start - d > t) break;
  }
  return null;
}

function trackLayers(p: Project, track: Track, t: Micros): PlanLayer[] {
  const tr = transitionAt(track, t);
  if (!tr) {
    const clip = clipAt(track, t);
    if (clip?.type === 'compound') return compoundLayers(p, clip, t);
    const layer = clip && clipLayer(p, track, clip, t);
    return layer ? [layer] : [];
  }
  const out = clipLayer(p, track, tr.from, t);
  const inc = clipLayer(p, track, tr.to, t);
  if (out?.kind !== 'media' || inc?.kind !== 'media') return [out, inc].filter(Boolean) as PlanLayer[];
  const pr = tr.progress;
  const e = ease('easeInOut', pr);
  const W = p.settings.width, H = p.settings.height;
  switch (tr.to.transitionIn!.type) {
    case 'dissolve':
      inc.transform.opacity *= pr;
      return [out, inc];
    case 'dipBlack':
    case 'dipWhite': {
      const color: [number, number, number] = tr.to.transitionIn!.type === 'dipBlack' ? [0, 0, 0] : [1, 1, 1];
      return pr < 0.5
        ? [out, { kind: 'solid', color, opacity: pr * 2 }]
        : [inc, { kind: 'solid', color, opacity: (1 - pr) * 2 }];
    }
    case 'slideLeft':
      out.transform.x -= e * W;
      inc.transform.x += (1 - e) * W;
      return [out, inc];
    case 'slideUp':
      out.transform.y -= e * H;
      inc.transform.y += (1 - e) * H;
      return [out, inc];
    case 'zoomIn':
      inc.transform.scale *= 1.3 - 0.3 * e;
      inc.transform.opacity *= clamp01(pr * 1.5);
      return [out, inc];
    case 'wipeLeft':
      inc.wipe = e;
      return [out, inc];
    case 'slideRight':
      out.transform.x += e * W;
      inc.transform.x -= (1 - e) * W;
      return [out, inc];
    case 'slideDown':
      out.transform.y += e * H;
      inc.transform.y -= (1 - e) * H;
      return [out, inc];
    case 'zoomOut':
      out.transform.scale *= 1 - 0.3 * e;
      out.transform.opacity *= clamp01((1 - pr) * 1.5);
      return [inc, out];
    case 'spin':
      out.transform.rotation += e * 180;
      out.transform.scale *= 1 - e;
      inc.transform.rotation -= (1 - e) * 180;
      inc.transform.scale *= e;
      return pr < 0.5 ? [inc, out] : [out, inc];
    case 'blur': {
      // Defocus the outgoing clip, cross over at full blur, then sharpen the incoming one.
      const amount = 1 - Math.abs(pr * 2 - 1);
      out.effects = { ...out.effects, blur: Math.min(1, out.effects.blur + amount) };
      inc.effects = { ...inc.effects, blur: Math.min(1, inc.effects.blur + amount) };
      inc.transform.opacity *= ease('easeInOut', clamp01((pr - 0.3) / 0.4));
      return [out, inc];
    }
    case 'circle':
      inc.reveal = e;
      return [out, inc];
    case 'glitch': {
      const amount = 1 - Math.abs(pr * 2 - 1);
      const glitch = (l: MediaLayer, seed: number): LayerFx[] => [
        { type: 'rgbSplit', amount, speed: 1, time: pr * tr.duration / 1e6, seed },
        { type: 'glitch', amount, speed: 1, time: pr * tr.duration / 1e6, seed }, ...l.fx];
      out.fx = glitch(out, 0.31);
      inc.fx = glitch(inc, 0.73);
      return pr < 0.5 ? [out] : [inc];
    }
    case 'lightLeak': {
      const amount = 1 - Math.abs(pr * 2 - 1);
      const leak = (l: MediaLayer): LayerFx[] => [...l.fx, { type: 'lightLeak', amount, speed: 0.6, time: pr * 2, seed: 0.5 }];
      out.fx = leak(out);
      inc.fx = leak(inc);
      inc.transform.opacity *= e;
      return [out, inc];
    }
  }
}

/** Layers of a compound clip: its inner video tracks at the group's time, placed by its transform. */
function compoundLayers(p: Project, clip: CompoundClip, t: Micros): PlanLayer[] {
  // (Project files are checked on open so groups never contain themselves.)
  const g = p.compounds[clip.compoundId];
  if (!g) return [];
  const rel = t - clip.start;
  const W = p.settings.width, H = p.settings.height;
  const outer = resolveTransform(clip.transform, rel);
  applyMotion(outer, clip.motion, rel, clip.duration, W, H);
  const inner = clip.in + rel;
  const out: PlanLayer[] = [];
  for (const tr of g.tracks) {
    if (tr.kind !== 'video' || tr.hidden) continue;
    for (const l of trackLayers(p, tr, inner)) {
      if (l.kind === 'solid') out.push({ ...l, opacity: l.opacity * outer.opacity });
      else out.push({ ...l, clipId: `${clip.id}/${l.clipId}`, transform: nestTransform(outer, l.transform), samples: l.samples?.map((s) => nestTransform(outer, s)) });
    }
  }
  return out;
}

function clipLayer(p: Project, track: Track, clip: Clip, t: Micros): PlanLayer | null {
  if (clip.type === 'compound') return null;
  const rel = t - clip.start;
  const W = p.settings.width, H = p.settings.height;
  const transform = resolveTransform(clip.transform, rel);
  applyMotion(transform, clip.motion, rel, clip.duration, W, H);
  if (isMedia(clip)) {
    const seed = seedOf(clip.id);
    applyTransformFx(transform, clip.fx, rel, W, H, seed);
    const asset = p.assets[clip.assetId];
    if (!asset || !asset.media.hasVideo) return null;
    if (asset.placeholder) return placeholderLayer(clip.id, asset.name, transform, W, H);
    // During transitions the source may be asked for before its in-point or after its end;
    // use the media's handles if they exist, otherwise hold the first/last frame.
    const lastFrame = asset.kind === 'image' ? Number.MAX_SAFE_INTEGER : Math.max(0, asset.media.durationUs - frameDuration(asset));
    const sourceUs = Math.min(lastFrame, Math.max(0, forwardSourceTime(clip, asset, rel)));
    return {
      kind: 'media', clipId: clip.id, asset, sourceUs, reverse: clip.reverse && asset.kind !== 'image', process: asset.kind === 'video' ? clipProcessKey(clip) : '', transform, effects: clip.effects,
      grade: clip.grade, crop: clip.crop, mask: clip.mask, chroma: clip.chroma, blend: clip.blend,
      fx: clip.fx.filter((f) => !TRANSFORM_FX.has(f.type) && f.amount > 0)
        .map((f) => ({ type: f.type as LayerFx['type'], amount: f.amount, speed: f.speed, time: rel / 1e6, seed })),
    };
  }
  if (track.kind === 'caption' && track.caption) {
    transform.y += track.caption.y * H;
    const layer = textLayer(captionClip(clip, track, W, H), rel, transform);
    const hl = track.caption.highlight;
    if (hl && clip.text.words?.length) {
      const word = activeWordIndex(clip.text.words, rel);
      if (word >= 0) layer.highlight = { word, color: hl };
    }
    return layer;
  }
  return textLayer(clip, rel, transform);
}

/** An empty template slot: a labelled card where the media will go (export refuses unfilled slots). */
function placeholderLayer(clipId: string, label: string, transform: ResolvedTransform, W: number, H: number): TextLayer {
  const k = Math.min(W, H) / 1080;
  return {
    kind: 'text', clipId, transform,
    text: {
      content: `+ ${label}`,
      style: { font: 'instrument', size: 64 * k, weight: 700, color: '#d9d9e3', align: 'center', outlineColor: '#000000', outlineWidth: 0, box: true, boxColor: '#2a2a35', shadow: false },
      animIn: { type: 'none', duration: 0 }, animOut: { type: 'none', duration: 0 },
    },
  };
}

/** Index of the word being spoken at clip-relative time `rel` (the last one started, until the next starts), or -1. */
export function activeWordIndex(words: Array<{ start: Micros; end: Micros }>, rel: Micros): number {
  let found = -1;
  for (let i = 0; i < words.length; i++) {
    if (words[i]!.start <= rel) found = i;
    else break;
  }
  // After the last word ends there is nothing to highlight.
  if (found === words.length - 1 && rel >= words[found]!.end + 300_000) return -1;
  return found;
}

/** Longest caption entrance/exit animation. */
const CAPTION_ANIM_US = 250_000;

/** The caption as drawn: the clip's words in the track's look and position (sizes scale with the canvas). */
function captionClip(clip: TextClip, track: Track, W: number, H: number): TextClip {
  const cap = track.caption!;
  const k = Math.min(W, H) / 1080;
  const d = Math.min(CAPTION_ANIM_US, clip.duration / 3);
  return {
    ...clip,
    text: {
      content: clip.text.content,
      style: { ...cap.style, size: cap.style.size * k, outlineWidth: cap.style.outlineWidth * k },
      animIn: { type: cap.anim, duration: cap.anim === 'typewriter' ? Math.min(clip.duration / 2, 1_000_000) : d },
      animOut: { type: cap.anim === 'none' || cap.anim === 'typewriter' ? 'none' : 'fade', duration: d * 0.8 },
    },
  };
}

function textLayer(clip: TextClip, rel: Micros, transform: ResolvedTransform): TextLayer {
  const { animIn, animOut, content } = clip.text;
  const layer: TextLayer = { kind: 'text', clipId: clip.id, text: clip.text, transform };
  const apply = (type: TextSpec['animIn']['type'], progress: number, entering: boolean) => {
    switch (type) {
      case 'none': return;
      case 'fade': transform.opacity *= progress; return;
      case 'pop':
        transform.scale *= entering ? 0.5 + 0.5 * easeOutBack(progress) : 0.8 + 0.2 * progress;
        transform.opacity *= clamp01(progress * 2);
        return;
      case 'slideUp':
        transform.y += (1 - ease('easeOut', progress)) * clip.text.style.size * (entering ? 0.8 : -0.8);
        transform.opacity *= progress;
        return;
      case 'typewriter':
        if (entering) layer.visibleChars = Math.floor(Array.from(content).length * progress);
        else transform.opacity *= progress;
        return;
    }
  };
  if (animIn.duration > 0 && rel < animIn.duration) apply(animIn.type, rel / animIn.duration, true);
  const untilEnd = clip.duration - rel;
  if (animOut.duration > 0 && untilEnd < animOut.duration) apply(animOut.type, untilEnd / animOut.duration, false);
  return layer;
}

/** Every distinct timeline time where something starts or ends (used for snapping). */
export function editPoints(p: Project, excludeClipIds: ReadonlySet<string> = new Set()): Micros[] {
  const pts = new Set<Micros>([0, ...p.markers.map((m) => m.t)]);
  for (const t of p.tracks) for (const c of t.clips) {
    if (excludeClipIds.has(c.id)) continue;
    pts.add(c.start);
    pts.add(clipEnd(c));
  }
  return [...pts].sort((a, b) => a - b);
}

/** Nearest candidate within `threshold` of `t`, else null. */
export function snapTo(candidates: readonly Micros[], t: Micros, threshold: Micros): Micros | null {
  let best: Micros | null = null;
  for (const c of candidates) if (Math.abs(c - t) <= threshold && (best === null || Math.abs(c - t) < Math.abs(best - t))) best = c;
  return best;
}
