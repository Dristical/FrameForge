import { describe, expect, it } from 'vitest';
import { chooseRulerInterval, rulerTicks } from '@core/timelineScale';

const fps30 = { num: 30, den: 1 };

describe('timeline ruler', () => {
  it('keeps major ticks at least 90px apart at every zoom', () => {
    for (const pps of [4, 10, 40, 100, 300, 600]) {
      const { majorUs } = chooseRulerInterval(pps, fps30);
      expect((majorUs / 1e6) * pps).toBeGreaterThanOrEqual(90);
    }
  });
  it('uses frame steps when zoomed far in', () => {
    const { majorUs } = chooseRulerInterval(600, fps30);
    expect(majorUs).toBeLessThan(1_000_000);
  });
  it('labels only major ticks, starting at zero', () => {
    const ticks = rulerTicks(0, 10_000_000, 40, fps30);
    expect(ticks[0]).toMatchObject({ us: 0, x: 0, major: true, label: '00:00:00' });
    expect(ticks.filter((t) => t.label).every((t) => t.major)).toBe(true);
    expect(ticks.at(-1)!.us).toBeGreaterThanOrEqual(10_000_000);
  });
});
