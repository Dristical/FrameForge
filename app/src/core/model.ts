import type { Micros, Rational } from './time';

export type AssetId = string;
export type TrackId = string;
export type ClipId = string;

export type AssetKind = 'video' | 'audio' | 'image';

/** Facts about a media file, from ffprobe. Stored in the project so it opens without re-probing. */
export interface AssetMedia {
  durationUs: Micros;          // 0 for still images
  hasVideo: boolean;
  hasAudio: boolean;
  width?: number;              // display size, after rotation
  height?: number;
  fps?: number;
  rotation?: 0 | 90 | 180 | 270;
  videoCodec?: string;
  audioCodec?: string;
  sampleRate?: number;
  channels?: number;
  bitRate?: number;
}

export interface Asset {
  id: AssetId;
  kind: AssetKind;
  name: string;
  path: string;
  size: number;
  /** Fast content fingerprint (size + head/tail sample) used to relink moved files. */
  hash: string;
  media: AssetMedia;
  /** The video holds colour on its left half and alpha (grey) on its right half (animated stickers). */
  alpha?: 'packed';
  /** A template slot waiting for media: `path` is empty and nothing is drawn until it's replaced. */
  placeholder?: boolean;
}

// ------------------------------------------------------------------ animation

export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'hold';

export interface Keyframe {
  /** Time relative to the clip's start, so keyframes travel with the clip. */
  t: Micros;
  value: number;
  /** Curve used from this keyframe to the next. */
  easing: Easing;
}

/** A number that is either constant (`value`) or keyframed (`keyframes`, sorted by t). */
export interface Animated {
  value: number;
  keyframes?: Keyframe[];
}

/**
 * Placement of a visual clip on the canvas, in project pixels.
 * x/y offset the clip's centre from the canvas centre; scale 1 = fit inside the canvas.
 */
export interface Transform {
  x: Animated;
  y: Animated;
  scale: Animated;
  rotation: Animated;   // degrees, clockwise
  opacity: Animated;    // 0..1
}
export type TransformProp = keyof Transform;

/** Colour/look adjustments. 0 is neutral for every field. */
export interface Effects {
  brightness: number;   // -1..1
  contrast: number;     // -1..1
  saturation: number;   // -1..1 (-1 = black & white)
  temperature: number;  // -1 (cool) .. 1 (warm)
  blur: number;         // 0..1
  vignette: number;     // 0..1
}

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'add' | 'difference';

/** Fractions (0–0.95) of the displayed frame removed from each side. */
export interface Crop { left: number; top: number; right: number; bottom: number }

export type MaskShape = 'none' | 'rectangle' | 'ellipse' | 'linear' | 'mirror';

/**
 * A shape that limits where the clip is visible, in the clip's own frame (moves with the clip).
 * x/y offset the centre in fractions of the frame (−0.5..0.5); width/height are fractions of the
 * frame; feather softens the edge (fraction of the shorter side).
 */
export interface Mask {
  shape: MaskShape;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;   // degrees
  feather: number;    // 0..1
  invert: boolean;
}

/** Remove a background colour (green screen). */
export interface ChromaKey {
  enabled: boolean;
  color: string;       // #rrggbb
  similarity: number;  // 0..1: how far from the key colour still counts as background
  smoothness: number;  // 0..1: edge softness
  spill: number;       // 0..1: removes the key colour's tint from the subject's edges
}

/** A colour wheel: a hue shift (x/y inside the unit circle) plus a brightness level (−1..1). */
export interface Wheel { x: number; y: number; level: number }

/** Curve control points (x, y in 0..1), sorted by x, always including x = 0 and x = 1. */
export type Curve = Array<[number, number]>;

export const HSL_RANGES = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'] as const;
export type HslRange = (typeof HSL_RANGES)[number];

/** Per hue range: hue shift, saturation and lightness, each −1..1. */
export interface HslAdjust { h: number; s: number; l: number }

/** Colour grading beyond the basic effects. Every field is neutral at its default. */
export interface ColorGrade {
  exposure: number;    // −1..1 (±2 stops)
  tint: number;        // −1 (green) .. 1 (magenta)
  highlights: number;  // −1..1
  shadows: number;     // −1..1
  lift: Wheel;         // shadows
  gamma: Wheel;        // midtones
  gain: Wheel;         // highlights
  hsl: Record<HslRange, HslAdjust>;
  curves: { master: Curve; red: Curve; green: Curve; blue: Curve };
  lut: { id: string; intensity: number } | null;
}

/** A point on a speed curve: `u` is the position in the clip (0..1), `speed` the rate there. */
export interface SpeedPoint { u: number; speed: number }

export type TransitionType =
  | 'dissolve' | 'dipBlack' | 'dipWhite' | 'slideLeft' | 'slideUp' | 'zoomIn' | 'wipeLeft'
  | 'slideRight' | 'slideDown' | 'zoomOut' | 'spin' | 'blur' | 'circle' | 'glitch' | 'lightLeak';

/** Transition from the previous touching clip on the same track into this one, centred on the cut. */
export interface Transition {
  type: TransitionType;
  duration: Micros;
}

// ------------------------------------------------------------------ motion & effects

/** Preset entrance/exit movements for a whole clip (on top of its transform). */
export type MotionType = 'none' | 'fade' | 'zoomIn' | 'zoomOut' | 'slideLeft' | 'slideRight' | 'slideUp' | 'slideDown' | 'spin' | 'pop';
/** Movement that repeats for the clip's whole length. */
export type LoopMotion = 'none' | 'kenBurns' | 'pulse' | 'wiggle' | 'bounce' | 'float' | 'spin';

export interface ClipMotion {
  in: { type: MotionType; duration: Micros };
  out: { type: MotionType; duration: Micros };
  loop: { type: LoopMotion; speed: number };   // speed 0.25..4 (cycles relative to the default rate)
  /** 0..1: shutter fraction of a frame used for motion blur on moving clips (0 = off). */
  motionBlur: number;
}

/** Stylised effects, applied to the clip in list order. */
export type FxType = 'rgbSplit' | 'glitch' | 'vhs' | 'grain' | 'bars' | 'lightLeak' | 'flare' | 'flash' | 'shake' | 'zoomPulse';
export interface Fx {
  id: string;
  type: FxType;
  amount: number;  // 0..1
  speed: number;   // 0..1 (how fast animated effects move)
}

/** Voice effects rendered by FFmpeg into prepared audio (identical in preview and export). */
export type VoiceEffect = 'none' | 'deep' | 'chipmunk' | 'robot' | 'echo' | 'radio' | 'telephone' | 'hall';

// ------------------------------------------------------------------ text

export type BundledFontId = 'instrument' | 'anton' | 'lora' | 'caveat';
/** A bundled font, or one from an installed asset pack: `pack:<packId>/<itemId>`. */
export type FontId = BundledFontId | `pack:${string}`;
export type TextAnimationType = 'none' | 'fade' | 'pop' | 'slideUp' | 'typewriter';

export interface TextStyle {
  font: FontId;
  /** Font size in project pixels. */
  size: number;
  weight: number;
  color: string;
  align: 'left' | 'center' | 'right';
  outlineColor: string;
  outlineWidth: number;  // project pixels, 0 = none
  box: boolean;          // draw a background box behind the text
  boxColor: string;
  shadow: boolean;
}

export interface TextAnimation {
  type: TextAnimationType;
  duration: Micros;
}

export interface TextSpec {
  content: string;
  style: TextStyle;
  animIn: TextAnimation;
  animOut: TextAnimation;
  /** Spoken timing of each whitespace-separated word, µs from the clip's start (auto captions). */
  words?: Array<{ start: Micros; end: Micros }>;
}

// ------------------------------------------------------------------ clips & tracks

interface ClipBase {
  id: ClipId;
  /** Position on the timeline. */
  start: Micros;
  /** Length on the timeline. */
  duration: Micros;
  transform: Transform;
  /** Animation presets and motion blur; absent = none. */
  motion?: ClipMotion;
}

export interface MediaClip extends ClipBase {
  type: 'media';
  assetId: AssetId;
  /** Offset into the source media where the clip begins. */
  in: Micros;
  /** Linear gain for the clip's audio (1 = unchanged). */
  volume: number;
  fadeIn: Micros;
  fadeOut: Micros;
  /** Playback speed (0.25–4). Source advances `speed` µs per timeline µs; audio keeps its pitch. */
  speed: number;
  /** Silences this clip's own audio (e.g. after its audio was detached to an audio track). */
  muted: boolean;
  effects: Effects;
  transitionIn?: Transition;
  grade: ColorGrade;
  crop: Crop;
  mask: Mask;
  chroma: ChromaKey;
  blend: BlendMode;
  /**
   * Play backwards. `in` is then measured in the reversed media (from the source's end), so trims
   * and splits work the same way in both directions.
   */
  reverse: boolean;
  /** Speed curve; replaces `speed` while set. Audio is silent on clips with a speed curve. */
  ramp: SpeedPoint[] | null;
  /** Volume keyframes (gain values, clip-relative times); when set they replace `volume`. */
  volumeKeys?: Keyframe[];
  /** Effect stack, applied in order. */
  fx: Fx[];
  /** Noise reduction strength, 0 (off) .. 1. */
  denoise: number;
  voice: VoiceEffect;
  /** Voice clean-up preset: rumble filter, gentle noise reduction, presence EQ, compression. */
  enhance: boolean;
  /** Stabilisation smoothing, 0 = off (0.1–1). Uses a prepared file, like reverse. */
  stabilize: number;
  /** Remove the background (person cut-out). Uses a prepared file with a matte. */
  removeBg: boolean;
}

export interface TextClip extends ClipBase {
  type: 'text';
  text: TextSpec;
}

/**
 * A group of clips played as one (a compound clip). Its inner tracks keep their own clips, times
 * relative to the group's start; `in` trims into them like a media clip's in-point.
 */
export interface CompoundClip extends ClipBase {
  type: 'compound';
  compoundId: string;
  in: Micros;
  /** Gain for all the audio inside. */
  volume: number;
  muted: boolean;
}

export interface Compound {
  id: string;
  name: string;
  /** Length of the grouped material (the longest a clip of it can be). */
  duration: Micros;
  /** Video and audio tracks only, in composite order like the project's. */
  tracks: Track[];
}

export type Clip = MediaClip | TextClip | CompoundClip;

export type TrackKind = 'video' | 'audio' | 'caption';

/** One look shared by every caption on a caption track. */
export interface CaptionStyle {
  template: string;
  style: TextStyle;
  /** Vertical position: offset of the text's centre from the canvas centre, fraction of height. */
  y: number;
  anim: TextAnimationType;
  /** Colour of the word being spoken (captions with word timings), or null for no highlight. */
  highlight?: string | null;
}

export interface Track {
  id: TrackId;
  kind: TrackKind;
  name: string;
  /** Sorted by start, never overlapping. */
  clips: Clip[];
  muted: boolean;
  hidden: boolean;
  /** Caption tracks only. */
  caption?: CaptionStyle;
}

export interface ProjectSettings {
  width: number;
  height: number;
  fps: Rational;
  sampleRate: number;
  background: string;
  formatId: 'vertical' | 'landscape' | 'square' | 'portrait' | 'custom';
}

export interface Marker {
  id: string;
  t: Micros;
  label: string;
  color: 'gold' | 'blue' | 'green' | 'red';
}

/** A 3D LUT (.cube file) available to clips in this project. */
export interface LutRef { id: string; name: string; path: string }

export interface Project {
  id: string;
  version: number;
  name: string;
  createdAt: string;
  settings: ProjectSettings;
  assets: Record<AssetId, Asset>;
  /** Video tracks are composited in array order (later = on top). */
  tracks: Track[];
  markers: Marker[];
  luts: Record<string, LutRef>;
  compounds: Record<string, Compound>;
}

/** Default length of a still image when placed on the timeline. */
export const IMAGE_DEFAULT_DURATION_US: Micros = 5_000_000;
export const TEXT_DEFAULT_DURATION_US: Micros = 3_000_000;
export const FREEZE_DEFAULT_DURATION_US: Micros = 2_000_000;
export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;

export const anim = (value: number): Animated => ({ value });

export const identityTransform = (): Transform => ({ x: anim(0), y: anim(0), scale: anim(1), rotation: anim(0), opacity: anim(1) });

export const neutralEffects = (): Effects => ({ brightness: 0, contrast: 0, saturation: 0, temperature: 0, blur: 0, vignette: 0 });

export const isMedia = (c: Clip): c is MediaClip => c.type === 'media';
export const isText = (c: Clip): c is TextClip => c.type === 'text';
export const isCompound = (c: Clip): c is CompoundClip => c.type === 'compound';

const neutralWheel = (): Wheel => ({ x: 0, y: 0, level: 0 });
const identityCurve = (): Curve => [[0, 0], [1, 1]];

export const neutralGrade = (): ColorGrade => ({
  exposure: 0, tint: 0, highlights: 0, shadows: 0,
  lift: neutralWheel(), gamma: neutralWheel(), gain: neutralWheel(),
  hsl: Object.fromEntries(HSL_RANGES.map((r) => [r, { h: 0, s: 0, l: 0 }])) as Record<HslRange, HslAdjust>,
  curves: { master: identityCurve(), red: identityCurve(), green: identityCurve(), blue: identityCurve() },
  lut: null,
});
export const noCrop = (): Crop => ({ left: 0, top: 0, right: 0, bottom: 0 });
export const noMask = (): Mask => ({ shape: 'none', x: 0, y: 0, width: 0.6, height: 0.6, rotation: 0, feather: 0.05, invert: false });
export const noChroma = (): ChromaKey => ({ enabled: false, color: '#00ff00', similarity: 0.3, smoothness: 0.1, spill: 0.3 });

/** The Phase 6–7 fields every new media clip starts with. */
/**
 * Name of the prepared file a clip's video processing needs ("" = none): "s5" stabilise at 0.5,
 * "m" background removed, "s5m" both. Reversed clips aren't processed.
 */
export const clipProcessKey = (c: { stabilize?: number; removeBg?: boolean; reverse?: boolean }) =>
  c.reverse ? '' : `${(c.stabilize ?? 0) > 0 ? `s${Math.max(1, Math.round(c.stabilize! * 10))}` : ''}${c.removeBg ? 'm' : ''}`;

export const mediaClipDefaults = () => ({
  grade: neutralGrade(), crop: noCrop(), mask: noMask(), chroma: noChroma(), blend: 'normal' as BlendMode, reverse: false, ramp: null,
  fx: [] as Fx[], denoise: 0, voice: 'none' as VoiceEffect, enhance: false, stabilize: 0, removeBg: false,
});

export const noMotion = (): ClipMotion => ({
  in: { type: 'none', duration: 500_000 }, out: { type: 'none', duration: 500_000 }, loop: { type: 'none', speed: 1 }, motionBlur: 0,
});

export const isCaptionTrack = (t: Track) => t.kind === 'caption';
