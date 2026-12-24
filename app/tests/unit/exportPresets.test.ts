import { describe, expect, it } from 'vitest';
import { aspectWarning, audioBitrate, EXPORT_PRESETS, estimateBytes, formatBytes, outputSize, videoBitrate } from '../../src/core/exportPresets';

describe('export presets', () => {
  it('keeps the project aspect and even dimensions', () => {
    expect(outputSize(1080, 1920, 1080)).toEqual({ width: 1080, height: 1920 });
    expect(outputSize(1920, 1080, 2160)).toEqual({ width: 3840, height: 2160 });
    expect(outputSize(1080, 1350, 720)).toEqual({ width: 720, height: 900 });
    expect(outputSize(1080, 1080, 1080)).toEqual({ width: 1080, height: 1080 });
    const odd = outputSize(1000, 1777, 721);
    expect(odd.width % 2).toBe(0);
    expect(odd.height % 2).toBe(0);
  });

  it('scales bitrate with pixels, frame rate and quality; newer codecs need fewer bits', () => {
    const hd = videoBitrate(1920, 1080, 30, 'high', 'h264');
    expect(hd).toBeGreaterThan(5_000_000);
    expect(hd).toBeLessThan(15_000_000);
    expect(videoBitrate(1920, 1080, 60, 'high', 'h264')).toBe(hd * 2);
    expect(videoBitrate(1920, 1080, 30, 'max', 'h264')).toBeGreaterThan(hd);
    expect(videoBitrate(1920, 1080, 30, 'high', 'av1')).toBeLessThan(hd);
    expect(audioBitrate('max', 'aac')).toBe(192_000);
    expect(audioBitrate('max', 'opus')).toBe(256_000);
  });

  it('estimates size and formats it', () => {
    expect(estimateBytes(10_000_000, 8_000_000, 0)).toBe(10_200_000);
    expect(formatBytes(10_200_000)).toBe('9.7 MB');
    expect(formatBytes(3 * 1024 ** 3)).toBe('3.00 GB');
  });

  it('warns only when the platform shape differs', () => {
    const tiktok = EXPORT_PRESETS.find((p) => p.id === 'tiktok')!;
    expect(aspectWarning(tiktok, 1080, 1920)).toBeNull();
    expect(aspectWarning(tiktok, 1920, 1080)).toMatch(/vertical/);
    expect(aspectWarning(EXPORT_PRESETS.find((p) => p.id === 'custom')!, 1920, 1080)).toBeNull();
  });
});
