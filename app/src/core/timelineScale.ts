import { US_PER_SECOND, fpsValue, formatTimecode, type Micros, type Rational } from './time';

export interface RulerTick {
  us: Micros;
  x: number;
  major: boolean;
  label?: string;
}

/** Candidate major intervals in seconds (frame-based ones are added per fps). */
const SECOND_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

/**
 * Choose the smallest "nice" major interval whose on-screen spacing is at least `minMajorPx`,
 * and how many minor subdivisions to draw between majors.
 */
export function chooseRulerInterval(pxPerSecond: number, fps: Rational, minMajorPx = 90): { majorUs: Micros; minorCount: number } {
  const rate = Math.round(fpsValue(fps));
  const frameSteps = [1, 2, 5, 10].filter((f) => f < rate).map((f) => f / fpsValue(fps));
  const steps = [...frameSteps, ...SECOND_STEPS];
  const major = steps.find((s) => s * pxPerSecond >= minMajorPx) ?? SECOND_STEPS[SECOND_STEPS.length - 1]!;
  const majorPx = major * pxPerSecond;
  const minorCount = majorPx >= 200 ? 10 : majorPx >= 120 ? 5 : majorPx >= 60 ? 2 : 1;
  return { majorUs: Math.round(major * US_PER_SECOND), minorCount };
}

/** Ticks covering [fromUs, toUs] at the given zoom. x is relative to time 0. */
export function rulerTicks(fromUs: Micros, toUs: Micros, pxPerSecond: number, fps: Rational): RulerTick[] {
  const { majorUs, minorCount } = chooseRulerInterval(pxPerSecond, fps);
  const stepUs = majorUs / minorCount;
  const ticks: RulerTick[] = [];
  const first = Math.max(0, Math.floor(fromUs / stepUs));
  const last = Math.ceil(toUs / stepUs);
  for (let i = first; i <= last; i++) {
    const us = Math.round(i * stepUs);
    const major = i % minorCount === 0;
    ticks.push({ us, x: (us / US_PER_SECOND) * pxPerSecond, major, label: major ? formatTimecode(us, fps) : undefined });
  }
  return ticks;
}
