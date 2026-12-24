/**
 * Phase 2 technical spike. Proves the riskiest parts of the architecture inside Electron's Chromium:
 *  1. Demux + hardware decode of H.264 and HEVC with Mediabunny/WebCodecs.
 *  2. VideoFrame -> WebGL2 texture upload (the compositor path).
 *  3. Encode H.264 + AAC, mux to MP4, verify with ffprobe.
 * Run with `npm run spike`. Results are printed by the main process as SPIKE_REPORT.
 */
import {
  ALL_FORMATS, AudioBufferSource, BufferSource, BufferTarget, CanvasSource, Input, Mp4OutputFormat,
  Output, QUALITY_HIGH, VideoSampleSink, canEncodeAudio, canEncodeVideo,
} from 'mediabunny';

type Report = Record<string, unknown>;

async function decodeTest(file: string, gl: WebGL2RenderingContext): Promise<Report> {
  const res = await window.frameforge.readFixture(file);
  if (!res.ok) return { file, error: res.error.message };
  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(res.value) });
  const track = await input.getPrimaryVideoTrack();
  if (!track) return { file, error: 'no video track' };
  const canDecode = await track.canDecode();
  const out: Report = { file, codec: track.codec, width: track.displayWidth, height: track.displayHeight, canDecode, duration: await input.computeDuration() };
  if (!canDecode) return out;

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const sink = new VideoSampleSink(track);
  const t0 = performance.now();
  let frames = 0;
  let uploaded = 0;
  for await (const sample of sink.samples()) {
    frames++;
    const frame = sample.toVideoFrame();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
    if (gl.getError() === gl.NO_ERROR) uploaded++;
    frame.close();
    sample.close();
  }
  gl.finish();
  const ms = performance.now() - t0;
  // Random-access seek test: decode the frame at 3.5 s directly.
  const s0 = performance.now();
  const seek = await sink.getSample(3.5);
  const seekMs = performance.now() - s0;
  out.seekTimestamp = seek?.timestamp;
  seek?.close();
  gl.deleteTexture(tex);
  return { ...out, framesDecoded: frames, texturesUploaded: uploaded, decodeFps: Math.round((frames / ms) * 1000), seekMs: Math.round(seekMs) };
}

async function encoderSupport(): Promise<Report> {
  const support: Report = {};
  for (const [name, codec] of [['h264', 'avc1.640028'], ['hevc', 'hvc1.1.6.L120.B0'], ['vp9', 'vp09.00.40.08'], ['av1', 'av01.0.08M.08']] as const) {
    for (const hw of ['prefer-hardware', 'prefer-software'] as const) {
      const r = await VideoEncoder.isConfigSupported({ codec, width: 1920, height: 1080, bitrate: 8e6, framerate: 30, hardwareAcceleration: hw }).catch(() => ({ supported: false }));
      support[`${name}:${hw}`] = r.supported;
    }
  }
  for (const [name, codec] of [['aac', 'mp4a.40.2'], ['opus', 'opus']] as const) {
    const r = await AudioEncoder.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 }).catch(() => ({ supported: false }));
    support[`audio:${name}`] = r.supported;
  }
  support.mediabunnyAvc = await canEncodeVideo('avc', { width: 1920, height: 1080 });
  support.mediabunnyAac = await canEncodeAudio('aac');
  return support;
}

async function encodeTest(): Promise<Report> {
  const width = 1080, height = 1920, fps = 30, seconds = 5;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d')!;
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const video = new CanvasSource(canvas, { codec: 'avc', bitrate: QUALITY_HIGH });
  const audio = new AudioBufferSource({ codec: 'aac', bitrate: QUALITY_HIGH });
  output.addVideoTrack(video, { frameRate: fps });
  output.addAudioTrack(audio);
  await output.start();

  const t0 = performance.now();
  for (let i = 0; i < fps * seconds; i++) {
    const t = i / fps;
    const g = ctx.createLinearGradient(0, 0, width, height);
    g.addColorStop(0, `hsl(${(t * 60) % 360} 80% 45%)`);
    g.addColorStop(1, '#0B0C10');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#fff';
    ctx.font = '700 120px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('FrameForge', width / 2, height / 2 + Math.sin(t * 3) * 200);
    ctx.font = '500 64px system-ui';
    ctx.fillText(`frame ${i}`, width / 2, height - 200);
    await video.add(t, 1 / fps);
  }
  const ac = new OfflineAudioContext(2, 48000 * seconds, 48000);
  const osc = ac.createOscillator();
  osc.frequency.value = 440;
  osc.connect(ac.destination);
  osc.start();
  await audio.add(await ac.startRendering());
  await output.finalize();
  const encodeMs = performance.now() - t0;

  const buffer = (output.target as BufferTarget).buffer!;
  const probe = await window.frameforge.writeAndProbe('spike-vertical.mp4', buffer);
  return { bytes: buffer.byteLength, encodeMs: Math.round(encodeMs), realtimeFactor: +((seconds * 1000) / encodeMs).toFixed(2), probe };
}

export async function runSpike(): Promise<void> {
  const report: Report = { userAgent: navigator.userAgent };
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { report[name] = await fn(); } catch (err) { report[name] = { error: String(err) }; }
  };
  const gl = new OffscreenCanvas(16, 16).getContext('webgl2');
  report.webgl2 = !!gl;
  await step('encoderSupport', encoderSupport);
  if (gl) {
    await step('decodeH264', () => decodeTest('h264-1080p30.mp4', gl));
    await step('decodeHEVC', () => decodeTest('hevc-1080p30.mp4', gl));
  }
  await step('encode', encodeTest);
  window.frameforge.spikeDone(report);
}
