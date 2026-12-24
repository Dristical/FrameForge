import { describe, expect, it } from 'vitest';
import { formatTimecode, frameToMicros, microsToFrame, snapToFrame, secondsToMicros } from '@core/time';

const fps30 = { num: 30, den: 1 };
const ntsc = { num: 30000, den: 1001 };

describe('time', () => {
  it('converts frames and micros round-trip at 30 fps', () => {
    for (const f of [0, 1, 29, 30, 1799, 108_000]) expect(microsToFrame(frameToMicros(f, fps30), fps30)).toBe(f);
  });
  it('converts frames round-trip at 29.97 fps without drift', () => {
    for (const f of [0, 1, 1000, 107_892]) expect(microsToFrame(frameToMicros(f, ntsc), ntsc)).toBe(f);
  });
  it('snaps to the nearest frame', () => {
    expect(snapToFrame(secondsToMicros(1.01), fps30)).toBe(frameToMicros(30, fps30));
    expect(snapToFrame(secondsToMicros(1.02), fps30)).toBe(frameToMicros(31, fps30));
  });
  it('formats timecode', () => {
    expect(formatTimecode(0, fps30)).toBe('00:00:00');
    expect(formatTimecode(secondsToMicros(61.5), fps30)).toBe('01:01:15');
    expect(formatTimecode(secondsToMicros(3725), fps30)).toBe('01:02:05:00');
    expect(formatTimecode(0, fps30, true)).toBe('00:00:00:00');
    expect(formatTimecode(-secondsToMicros(1), fps30)).toBe('-00:01:00');
  });
});
