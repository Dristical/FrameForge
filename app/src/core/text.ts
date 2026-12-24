import type { BundledFontId, FontId, TextSpec, TransitionType } from './model';

export interface FontInfo { label: string; family: string; weights: number[] }

/** Fonts bundled with the app (all SIL Open Font License). */
export const FONTS: Record<BundledFontId, FontInfo> = {
  instrument: { label: 'Instrument Sans', family: 'Instrument Sans Variable', weights: [400, 500, 600, 700] },
  anton: { label: 'Anton', family: 'Anton', weights: [400] },
  lora: { label: 'Lora', family: 'Lora Variable', weights: [400, 500, 600, 700] },
  caveat: { label: 'Caveat', family: 'Caveat Variable', weights: [400, 500, 600, 700] },
};

/** Fonts from installed asset packs, by FontId (`pack:<packId>/<itemId>`). Filled in by the app at startup. */
const packFonts = new Map<FontId, FontInfo>();

export function setPackFonts(fonts: Array<{ id: FontId; label: string; weights: number[] }>): void {
  packFonts.clear();
  for (const f of fonts) packFonts.set(f.id, { label: f.label, family: packFontFamily(f.id), weights: f.weights.length ? f.weights : [400] });
}

export const packFontList = (): Array<[FontId, FontInfo]> => [...packFonts];

/** CSS family name a pack font is registered under. */
export const packFontFamily = (id: FontId) => `FF ${id.replace(/[^\w.-]/g, '_')}`;

/**
 * Label, family and weights of any font. A pack font that isn't installed on this computer keeps
 * its name but draws with the default face (the project still opens).
 */
export function fontInfo(id: FontId): FontInfo & { missing?: boolean } {
  if (id in FONTS) return FONTS[id as BundledFontId];
  return packFonts.get(id) ?? { label: `${id.split('/').pop()} (missing)`, family: packFontFamily(id), weights: [400, 700], missing: true };
}

/** CSS font-family list for a font, falling back to the default face. */
export const fontFamilyCss = (id: FontId) => `"${fontInfo(id).family}", "${FONTS.instrument.family}"`;

export interface TextPreset {
  id: string;
  label: string;
  description: string;
  /** Vertical position as a fraction of canvas height from centre (-0.5 top … 0.5 bottom). */
  y: number;
  spec: TextSpec;
}

const base = (over: Partial<TextSpec['style']>, content: string, animIn: TextSpec['animIn']['type'] = 'fade', animOut: TextSpec['animOut']['type'] = 'fade'): TextSpec => ({
  content,
  style: { font: 'instrument', size: 96, weight: 700, color: '#ffffff', align: 'center', outlineColor: '#000000', outlineWidth: 0, box: false, boxColor: '#000000', shadow: true, ...over },
  animIn: { type: animIn, duration: 400_000 },
  animOut: { type: animOut, duration: 300_000 },
});

export const TEXT_PRESETS: TextPreset[] = [
  { id: 'title', label: 'Title', description: 'Big centred headline', y: 0, spec: base({ size: 120 }, 'Your title', 'pop') },
  { id: 'caption', label: 'Caption', description: 'Bold outlined words for short-form', y: 0.22, spec: base({ font: 'anton', size: 104, weight: 400, outlineWidth: 8, shadow: false }, 'SAY IT LOUD', 'pop', 'none') },
  { id: 'subtitle', label: 'Subtitle', description: 'Readable line on a dark box', y: 0.36, spec: base({ size: 56, weight: 600, box: true, boxColor: '#000000b3', shadow: false }, 'Add your subtitle here') },
  { id: 'note', label: 'Handwritten', description: 'Casual note style', y: -0.25, spec: base({ font: 'caveat', size: 110, weight: 700, color: '#ffd27a' }, 'remember this', 'slideUp') },
  { id: 'typewriter', label: 'Typewriter', description: 'Letters appear one by one', y: 0, spec: base({ font: 'lora', size: 84, weight: 500 }, 'Once upon a time…', 'typewriter') },
];

export const TRANSITIONS: Array<{ type: TransitionType; label: string; description: string }> = [
  { type: 'dissolve', label: 'Dissolve', description: 'Blend smoothly into the next clip' },
  { type: 'dipBlack', label: 'Dip to black', description: 'Fade out to black, then in' },
  { type: 'dipWhite', label: 'Dip to white', description: 'Flash through white' },
  { type: 'slideLeft', label: 'Slide', description: 'Push the next clip in from the right' },
  { type: 'slideUp', label: 'Swipe up', description: 'Push the next clip up from below' },
  { type: 'zoomIn', label: 'Zoom', description: 'Next clip zooms in over the last' },
  { type: 'wipeLeft', label: 'Wipe', description: 'Reveal the next clip left to right' },
  { type: 'slideRight', label: 'Slide back', description: 'Push the next clip in from the left' },
  { type: 'slideDown', label: 'Swipe down', description: 'Push the next clip down from above' },
  { type: 'zoomOut', label: 'Zoom out', description: 'Last clip shrinks away to reveal the next' },
  { type: 'spin', label: 'Spin', description: 'Spin out of one clip and into the next' },
  { type: 'blur', label: 'Blur', description: 'Defocus, then focus on the next clip' },
  { type: 'circle', label: 'Circle', description: 'The next clip opens from the centre' },
  { type: 'glitch', label: 'Glitch', description: 'A digital tear cuts to the next clip' },
  { type: 'lightLeak', label: 'Light leak', description: 'A warm burst of light carries the cut' },
];

export const DEFAULT_TRANSITION_US = 500_000;

/** One-click looks: a starting point for the Effects sliders, not a separate effect. */
export const LOOKS: Array<{ id: string; label: string; effects: import('./model').Effects }> = [
  { id: 'none', label: 'Original', effects: { brightness: 0, contrast: 0, saturation: 0, temperature: 0, blur: 0, vignette: 0 } },
  { id: 'punch', label: 'Punchy', effects: { brightness: 0.02, contrast: 0.25, saturation: 0.3, temperature: 0, blur: 0, vignette: 0.2 } },
  { id: 'warm', label: 'Golden hour', effects: { brightness: 0.04, contrast: 0.1, saturation: 0.1, temperature: 0.6, blur: 0, vignette: 0.25 } },
  { id: 'cool', label: 'Cool', effects: { brightness: 0, contrast: 0.08, saturation: -0.1, temperature: -0.5, blur: 0, vignette: 0.1 } },
  { id: 'mono', label: 'Mono', effects: { brightness: 0.02, contrast: 0.2, saturation: -1, temperature: 0, blur: 0, vignette: 0.3 } },
  { id: 'faded', label: 'Faded', effects: { brightness: 0.08, contrast: -0.25, saturation: -0.3, temperature: 0.1, blur: 0, vignette: 0 } },
  { id: 'dream', label: 'Soft focus', effects: { brightness: 0.06, contrast: -0.1, saturation: 0.05, temperature: 0.15, blur: 0.25, vignette: 0.35 } },
];

// ---------------------------------------------------------------- captions

export interface CaptionTemplate {
  id: string;
  label: string;
  description: string;
  style: import('./model').TextStyle;
  /** Offset of the caption's centre from the canvas centre, fraction of the height. */
  y: number;
  anim: import('./model').TextAnimationType;
}

const capStyle = (over: Partial<import('./model').TextStyle>): import('./model').TextStyle => ({
  font: 'instrument', size: 64, weight: 700, color: '#ffffff', align: 'center', outlineColor: '#000000', outlineWidth: 0,
  box: false, boxColor: '#000000b3', shadow: true, ...over,
});

/** Caption looks (original designs). Sizes are for a 1080-wide canvas and scale with the project. */
export const CAPTION_TEMPLATES: CaptionTemplate[] = [
  { id: 'clean', label: 'Clean', description: 'White words with a soft shadow', y: 0.32, anim: 'fade', style: capStyle({}) },
  { id: 'outline', label: 'Bold outline', description: 'Heavy letters with a black outline', y: 0.28, anim: 'pop',
    style: capStyle({ font: 'anton', weight: 400, size: 84, outlineWidth: 7, shadow: false }) },
  { id: 'boxed', label: 'Boxed', description: 'Readable line on a dark box', y: 0.36, anim: 'none',
    style: capStyle({ size: 52, weight: 600, box: true, shadow: false }) },
  { id: 'marker', label: 'Highlighter', description: 'Black words on a yellow box', y: 0.3, anim: 'pop',
    style: capStyle({ size: 60, color: '#111111', box: true, boxColor: '#ffd84a', shadow: false }) },
  { id: 'neon', label: 'Neon', description: 'Bright outline that glows', y: 0.3, anim: 'fade',
    style: capStyle({ size: 68, color: '#e9fbff', outlineColor: '#00c2ff', outlineWidth: 4, shadow: true }) },
  { id: 'story', label: 'Storybook', description: 'Serif lines, gently faded in', y: 0.34, anim: 'fade',
    style: capStyle({ font: 'lora', size: 58, weight: 600, shadow: true }) },
  { id: 'notes', label: 'Handwritten', description: 'Warm handwriting', y: 0.3, anim: 'slideUp',
    style: capStyle({ font: 'caveat', size: 80, color: '#ffe3a3', shadow: true }) },
  { id: 'typed', label: 'Typed', description: 'Letters appear one by one', y: 0.34, anim: 'typewriter',
    style: capStyle({ size: 56, weight: 500, box: true, boxColor: '#000000cc', shadow: false }) },
];

export const captionTemplate = (id: string) => CAPTION_TEMPLATES.find((t) => t.id === id) ?? CAPTION_TEMPLATES[0]!;

/** Default length of a caption typed in at the playhead. */
export const CAPTION_DEFAULT_US = 2_000_000;
