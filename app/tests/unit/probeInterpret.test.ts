import { describe, expect, it } from 'vitest';
import { interpretProbe, parseRate } from '@main/probeInterpret';

const phoneVideo = {
  format: { duration: '12.500000', bit_rate: '18000000' },
  streams: [
    { index: 0, codec_type: 'video', codec_name: 'hevc', width: 1920, height: 1080, avg_frame_rate: '30000/1001', side_data_list: [{ rotation: -90 }] },
    { index: 1, codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2 },
  ],
};

describe('interpretProbe', () => {
  it('reads a rotated phone video with display dimensions swapped', () => {
    const { kind, media } = interpretProbe('C:/clip.MOV', phoneVideo);
    expect(kind).toBe('video');
    expect(media).toMatchObject({ durationUs: 12_500_000, width: 1080, height: 1920, rotation: 270, videoCodec: 'hevc', hasAudio: true, sampleRate: 48000 });
    expect(media.fps).toBeCloseTo(29.97, 2);
  });
  it('treats mp3 cover art as audio, not video', () => {
    const { kind, media } = interpretProbe('song.mp3', {
      format: { duration: '180' },
      streams: [{ index: 0, codec_type: 'audio', codec_name: 'mp3' }, { index: 1, codec_type: 'video', codec_name: 'mjpeg', width: 500, height: 500, disposition: { attached_pic: 1 } }],
    });
    expect(kind).toBe('audio');
    expect(media.hasVideo).toBe(false);
  });
  it('recognises still images', () => {
    expect(interpretProbe('a.PNG', { format: {}, streams: [{ index: 0, codec_type: 'video', codec_name: 'png', width: 800, height: 600 }] }))
      .toMatchObject({ kind: 'image', media: { durationUs: 0, width: 800, height: 600 } });
  });
  it('rejects files without media or duration', () => {
    expect(() => interpretProbe('x.txt', { format: {}, streams: [] })).toThrow(/No video or audio/);
    expect(() => interpretProbe('x.mp4', { format: { duration: '0' }, streams: [{ index: 0, codec_type: 'audio' }] })).toThrow(/duration/);
  });
  it('parses frame rates', () => {
    expect(parseRate('30/1')).toBe(30);
    expect(parseRate('0/0')).toBeUndefined();
    expect(parseRate(undefined)).toBeUndefined();
  });
});
