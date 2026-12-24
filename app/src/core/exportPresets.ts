/**
 * Export presets and the maths behind them. Presets only choose size, frame rate, codec and bitrate;
 * nothing here uploads anywhere. Pure, so it is unit-tested.
 */
import type { Rational } from './time';

export type ExportCodec = 'h264' | 'hevc' | 'vp9' | 'av1';
export type ExportQuality = 'standard' | 'high' | 'max';

export interface CodecInfo {
  label: string;
  /** WebCodecs/Mediabunny codec id. */
  webcodecs: 'avc' | 'hevc' | 'vp9' | 'av1';
  container: 'mp4' | 'webm';
  audio: 'aac' | 'opus';
  /** Encoders for the FFmpeg fallback. */
  ffmpegVideo: string[];
  ffmpegAudio: string;
  note: string;
}

export const CODECS: Record<ExportCodec, CodecInfo> = {
  h264: { label: 'H.264 (MP4)', webcodecs: 'avc', container: 'mp4', audio: 'aac', ffmpegVideo: ['libx264'], ffmpegAudio: 'aac', note: 'Plays everywhere. Best for TikTok, Reels and Shorts.' },
  hevc: { label: 'HEVC / H.265 (MP4)', webcodecs: 'hevc', container: 'mp4', audio: 'aac', ffmpegVideo: ['libx265'], ffmpegAudio: 'aac', note: 'Smaller files at the same quality; not every player supports it.' },
  vp9: { label: 'VP9 (WebM)', webcodecs: 'vp9', container: 'webm', audio: 'opus', ffmpegVideo: ['libvpx-vp9'], ffmpegAudio: 'libopus', note: 'Open format, good for the web.' },
  av1: { label: 'AV1 (MP4)', webcodecs: 'av1', container: 'mp4', audio: 'aac', ffmpegVideo: ['libsvtav1', 'libaom-av1'], ffmpegAudio: 'aac', note: 'Smallest files; slow to encode without a recent GPU.' },
};

export interface ExportPreset {
  id: 'tiktok' | 'shorts' | 'youtube' | 'youtube4k' | 'custom';
  label: string;
  description: string;
  /** Short side of the output in pixels. */
  shortSide: number;
  /** null = keep the project frame rate. */
  fps: number | null;
  codec: ExportCodec;
  quality: ExportQuality;
  /** Aspect the platform expects (width / height), for a gentle warning. */
  aspect: number | null;
}

export const EXPORT_PRESETS: ExportPreset[] = [
  { id: 'tiktok', label: 'TikTok / Reels', description: '1080 × 1920 · 30 fps · H.264', shortSide: 1080, fps: 30, codec: 'h264', quality: 'high', aspect: 9 / 16 },
  { id: 'shorts', label: 'YouTube Shorts', description: '1080 × 1920 · project fps · H.264', shortSide: 1080, fps: null, codec: 'h264', quality: 'high', aspect: 9 / 16 },
  { id: 'youtube', label: 'YouTube 1080p', description: '1920 × 1080 · project fps · H.264', shortSide: 1080, fps: null, codec: 'h264', quality: 'high', aspect: 16 / 9 },
  { id: 'youtube4k', label: 'YouTube 4K', description: '3840 × 2160 · project fps · H.264', shortSide: 2160, fps: null, codec: 'h264', quality: 'high', aspect: 16 / 9 },
  { id: 'custom', label: 'Custom', description: 'Choose every setting', shortSide: 1080, fps: null, codec: 'h264', quality: 'high', aspect: null },
];

export const RESOLUTIONS = [480, 720, 1080, 1440, 2160] as const;
export const EXPORT_FRAME_RATES = [24, 25, 30, 50, 60] as const;

/** Output size with the project's aspect ratio and the given short side (even numbers for encoders). */
export function outputSize(projectW: number, projectH: number, shortSide: number): { width: number; height: number } {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return projectW >= projectH
    ? { width: even((shortSide * projectW) / projectH), height: even(shortSide) }
    : { width: even(shortSide), height: even((shortSide * projectH) / projectW) };
}

const BITS_PER_PIXEL: Record<ExportQuality, number> = { standard: 0.07, high: 0.13, max: 0.25 };

/** Target video bitrate in bits/s. */
export function videoBitrate(width: number, height: number, fps: number, quality: ExportQuality, codec: ExportCodec): number {
  const efficiency = codec === 'h264' ? 1 : codec === 'vp9' ? 0.75 : 0.6; // newer codecs need fewer bits
  return Math.round(width * height * fps * BITS_PER_PIXEL[quality] * efficiency);
}

/**
 * Audio bitrate in bits/s. AAC tops out at 192 kbps because the Windows (Media Foundation) AAC
 * encoder that WebCodecs uses accepts only 96-192 kbps; 192 kbps AAC is already transparent.
 */
export function audioBitrate(quality: ExportQuality, codec: 'aac' | 'opus'): number {
  const kbps = codec === 'aac' ? { standard: 128, high: 160, max: 192 }[quality] : { standard: 128, high: 192, max: 256 }[quality];
  return kbps * 1000;
}

/** Approximate file size in bytes. */
export const estimateBytes = (durationUs: number, vbps: number, abps: number) => Math.round(((vbps + abps) / 8) * (durationUs / 1e6) * 1.02);

export const fpsRational = (fps: number): Rational => ({ num: fps, den: 1 });

/** Warn when the platform expects a different shape than the project. */
export function aspectWarning(preset: ExportPreset, projectW: number, projectH: number): string | null {
  if (!preset.aspect) return null;
  if (Math.abs(projectW / projectH - preset.aspect) < 0.02) return null;
  return preset.aspect < 1
    ? `${preset.label} expects vertical 9:16 video; this project is ${projectW} × ${projectH}. The export keeps your project's shape.`
    : `${preset.label} expects 16:9 video; this project is ${projectW} × ${projectH}. The export keeps your project's shape.`;
}

export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(n < 100 * 1024 ** 2 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
