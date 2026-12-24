import type { Rational } from './time';

/** Canvas presets offered on the start screen. Platform names describe intent, not branding. */
export interface FormatPreset {
  id: 'vertical' | 'landscape' | 'square' | 'portrait';
  label: string;
  ratio: string;
  width: number;
  height: number;
  fps: Rational;
  usedFor: string;
  /** Fraction of the frame (per edge) kept clear of platform UI overlays. */
  safeArea: { top: number; right: number; bottom: number; left: number };
}

export const FORMAT_PRESETS: readonly FormatPreset[] = [
  {
    id: 'vertical', label: 'Vertical', ratio: '9:16', width: 1080, height: 1920, fps: { num: 30, den: 1 },
    usedFor: 'TikTok, Shorts, Reels',
    // Short-form apps overlay captions/buttons at the bottom and right edge.
    safeArea: { top: 0.08, right: 0.12, bottom: 0.2, left: 0.06 },
  },
  {
    id: 'landscape', label: 'Landscape', ratio: '16:9', width: 1920, height: 1080, fps: { num: 30, den: 1 },
    usedFor: 'YouTube, presentations',
    safeArea: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 },
  },
  {
    id: 'square', label: 'Square', ratio: '1:1', width: 1080, height: 1080, fps: { num: 30, den: 1 },
    usedFor: 'Feed posts',
    safeArea: { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 },
  },
  {
    id: 'portrait', label: 'Portrait', ratio: '4:5', width: 1080, height: 1350, fps: { num: 30, den: 1 },
    usedFor: 'Instagram feed',
    safeArea: { top: 0.05, right: 0.05, bottom: 0.08, left: 0.05 },
  },
];

export const FRAME_RATES: readonly Rational[] = [
  { num: 24, den: 1 }, { num: 25, den: 1 }, { num: 30, den: 1 }, { num: 50, den: 1 }, { num: 60, den: 1 },
];

export function getPreset(id: FormatPreset['id']): FormatPreset {
  const preset = FORMAT_PRESETS.find((p) => p.id === id);
  if (!preset) throw new Error(`Unknown format preset: ${id}`);
  return preset;
}
