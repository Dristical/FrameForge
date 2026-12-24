/**
 * Time in FrameForge is stored as integer microseconds (µs) to avoid float drift.
 * Helpers here convert between µs, seconds, frames and display timecode.
 */
export type Micros = number;

export const US_PER_SECOND = 1_000_000;

export interface Rational {
  num: number;
  den: number;
}

export const fpsValue = (fps: Rational): number => fps.num / fps.den;

export const secondsToMicros = (s: number): Micros => Math.round(s * US_PER_SECOND);
export const microsToSeconds = (us: Micros): number => us / US_PER_SECOND;

/**
 * Index of the frame that contains time `us` (floor).
 * Frame starts are stored rounded to the nearest µs, so allow half a µs of tolerance.
 */
export function microsToFrame(us: Micros, fps: Rational): number {
  return Math.floor(((us + 0.5) * fps.num) / (fps.den * US_PER_SECOND));
}

/** Start time of frame `frame`. */
export function frameToMicros(frame: number, fps: Rational): Micros {
  return Math.round((frame * fps.den * US_PER_SECOND) / fps.num);
}

/** Snap a time to the nearest frame boundary. */
export function snapToFrame(us: Micros, fps: Rational): Micros {
  const exact = (us * fps.num) / (fps.den * US_PER_SECOND);
  return frameToMicros(Math.round(exact), fps);
}

/** Format as HH:MM:SS:FF (hours omitted when zero unless `alwaysHours`). */
export function formatTimecode(us: Micros, fps: Rational, alwaysHours = false): string {
  const sign = us < 0 ? '-' : '';
  const frame = microsToFrame(Math.abs(us), fps);
  const rate = Math.round(fpsValue(fps));
  const ff = frame % rate;
  const totalSeconds = Math.floor(frame / rate);
  const ss = totalSeconds % 60;
  const mm = Math.floor(totalSeconds / 60) % 60;
  const hh = Math.floor(totalSeconds / 3600);
  const p = (n: number) => String(n).padStart(2, '0');
  const head = hh > 0 || alwaysHours ? `${p(hh)}:` : '';
  return `${sign}${head}${p(mm)}:${p(ss)}:${p(ff)}`;
}

/** Short human duration: 0:05, 1:02:03. */
export function formatDuration(us: Micros): string {
  const total = Math.max(0, Math.round(us / US_PER_SECOND));
  const s = total % 60, m = Math.floor(total / 60) % 60, h = Math.floor(total / 3600);
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
}
