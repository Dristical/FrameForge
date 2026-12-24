/** Pure ffprobe interpretation (no Electron imports) so it can be unit-tested. */
import { extname } from 'node:path';
import type { Asset, AssetMedia } from '../core/model';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp']);

export interface FfprobeStream {
  index: number;
  codec_type: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  sample_rate?: string;
  channels?: number;
  duration?: string;
  nb_frames?: string;
  disposition?: { attached_pic?: number };
  tags?: Record<string, string>;
  side_data_list?: Array<{ rotation?: number }>;
}

export interface FfprobeJson {
  format: { duration?: string; format_name?: string; bit_rate?: string; size?: string };
  streams: FfprobeStream[];
}

export function parseRate(rate?: string): number | undefined {
  if (!rate) return undefined;
  const [n, d] = rate.split('/').map(Number);
  if (!n || !d) return undefined;
  return n / d;
}

function rotationOf(s: FfprobeJson['streams'][number]): 0 | 90 | 180 | 270 {
  const raw = s.side_data_list?.find((d) => typeof d.rotation === 'number')?.rotation ?? Number(s.tags?.rotate ?? 0);
  const r = (((Math.round(raw / 90) * 90) % 360) + 360) % 360;
  return r as 0 | 90 | 180 | 270;
}

/** Turn ffprobe output into our AssetMedia, or explain why the file can't be used. */
export function interpretProbe(path: string, json: FfprobeJson): { kind: Asset['kind']; media: AssetMedia } {
  const isImageExt = IMAGE_EXT.has(extname(path).toLowerCase());
  const video = json.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audio = json.streams.find((s) => s.codec_type === 'audio');
  const durationSec = Number(json.format.duration ?? video?.duration ?? audio?.duration ?? 0);

  if (isImageExt) {
    if (!video?.width || !video.height) throw new Error('This image could not be read');
    return { kind: 'image', media: { durationUs: 0, hasVideo: true, hasAudio: false, width: video.width, height: video.height, rotation: 0, videoCodec: video.codec_name } };
  }
  if (!video && !audio) throw new Error('No video or audio found in this file');
  if (!(durationSec > 0)) throw new Error('This file has no playable duration');

  const media: AssetMedia = {
    durationUs: Math.round(durationSec * 1_000_000),
    hasVideo: !!video,
    hasAudio: !!audio,
    bitRate: json.format.bit_rate ? Number(json.format.bit_rate) : undefined,
  };
  if (video) {
    const rotation = rotationOf(video);
    const swap = rotation === 90 || rotation === 270;
    media.width = swap ? video.height : video.width;
    media.height = swap ? video.width : video.height;
    media.rotation = rotation;
    media.fps = parseRate(video.avg_frame_rate) ?? parseRate(video.r_frame_rate);
    media.videoCodec = video.codec_name;
  }
  if (audio) {
    media.audioCodec = audio.codec_name;
    media.sampleRate = audio.sample_rate ? Number(audio.sample_rate) : undefined;
    media.channels = audio.channels;
  }
  return { kind: video ? 'video' : 'audio', media };
}

