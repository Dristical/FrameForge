/**
 * Renders a project to a video file. Frames are produced by exactly the same code as the live
 * preview (renderPlan → buildLayers → Compositor), only with frame-exact sequential decoding of the
 * original media instead of the scrub-friendly cursor; audio is mixed offline with the same source
 * and fade rules as playback. Output is streamed in chunks, never held in memory.
 */
import {
  AudioBufferSource, CanvasSource, Mp4OutputFormat, Output, StreamTarget, WavOutputFormat, WebMOutputFormat, canEncodeAudio, canEncodeVideo,
  type AudioCodec, type StreamTargetChunk, type VideoCodec, type VideoSample,
} from 'mediabunny';
import type { MediaClip, Project } from '../core/model';
import { renderPlan, type MediaLayer } from '../core/renderPlan';
import { audibleClips, clipEnd } from '../core/timeline';
import { frameToMicros, microsToFrame, type Micros, type Rational } from '../core/time';
import { clipAudioSource, scheduleFades, scheduleVolume, type TempoResolver } from './audioShared';
import { Compositor, type ImageLayer } from './compositor';
import { buildLayers, hexToRgb, type FrameSource } from './frameBuilder';
import { frameDuration } from '../core/clipTime';
import { isPacked, loadImage, openAudioUrl, openVideo, variantTime, type OpenedVideo, type VariantResolver } from './mediaSource';
import { loadFonts } from './textRenderer';

export interface EncodeSettings {
  width: number;
  height: number;
  fps: Rational;
  videoCodec: VideoCodec;
  audioCodec: AudioCodec;
  /** 'wav' = audio only. */
  container: 'mp4' | 'webm' | 'wav';
  videoBitrate: number;
  audioBitrate: number;
  /** Timeline range to export. */
  start: Micros;
  end: Micros;
}

export interface ExportIo {
  write(position: number, data: Uint8Array): Promise<void>;
}

export interface ExportDeps {
  tempo: TempoResolver;
  /** Original unless it can't be decoded here, then the proxy. */
  variantFor: VariantResolver;
  onProgress(fraction: number): void;
  signal: AbortSignal;
}

export class ExportCancelled extends Error { constructor() { super('Export cancelled'); } }

/** Whether this machine's WebCodecs can encode the combination directly. */
export async function canEncodeDirectly(s: Pick<EncodeSettings, 'videoCodec' | 'audioCodec' | 'width' | 'height' | 'videoBitrate' | 'audioBitrate'>): Promise<boolean> {
  const [v, a] = await Promise.all([
    canEncodeVideo(s.videoCodec, { width: s.width, height: s.height, bitrate: s.videoBitrate }),
    canEncodeAudio(s.audioCodec, { bitrate: s.audioBitrate, numberOfChannels: 2, sampleRate: SAMPLE_RATE }),
  ]);
  return v && a;
}

const AUDIO_CHUNK_S = 4;
const SAMPLE_RATE = 48_000;

export async function exportProject(project: Project, s: EncodeSettings, io: ExportIo, deps: ExportDeps): Promise<void> {
  if (s.end <= s.start) throw new Error('Nothing to export: the timeline is empty');
  await loadFonts();
  const check = () => { if (deps.signal.aborted) throw new ExportCancelled(); };

  const writable = new WritableStream<StreamTargetChunk>({ write: (chunk) => io.write(chunk.position, chunk.data) });
  if (s.container === 'wav') return exportAudioOnly(project, s, writable, deps);
  const output = new Output({
    format: s.container === 'mp4' ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat(),
    target: new StreamTarget(writable, { chunked: true, chunkSize: 8 * 1024 * 1024 }),
  });
  const canvas = new OffscreenCanvas(s.width, s.height);
  const compositor = new Compositor(canvas);
  const video = new CanvasSource(canvas, {
    codec: s.videoCodec, bitrate: s.videoBitrate, keyFrameInterval: 2, latencyMode: 'quality', sizeChangeBehavior: 'deny',
  });
  output.addVideoTrack(video, { frameRate: s.fps.num / s.fps.den });
  const hasAudio = audibleClips(project).some(({ clip }) => clip.start < s.end && clipEnd(clip) > s.start);
  const audio = hasAudio ? new AudioBufferSource({ codec: s.audioCodec, bitrate: s.audioBitrate }) : null;
  if (audio) output.addAudioTrack(audio);
  await output.start();

  const frames = new FrameReaders(deps.variantFor);
  try {
    const firstFrame = microsToFrame(s.start, s.fps);
    const totalFrames = Math.max(1, microsToFrame(s.end, s.fps) - firstFrame);
    const totalAudioChunks = audio ? Math.ceil((s.end - s.start) / 1e6 / AUDIO_CHUNK_S) : 0;
    let audioDone = 0;
    const work = totalFrames + totalAudioChunks * 10; // weight audio chunks roughly like 10 frames each

    for (let i = 0; i < totalFrames; i++) {
      check();
      const t = frameToMicros(firstFrame + i, s.fps);
      const plan = renderPlan(project, t);
      const sources = new Map<string, FrameSource>();
      for (const l of plan.layers) if (l.kind === 'media') {
        const f = await frames.frameFor(l);
        if (f) sources.set(l.clipId, f);
      }
      const layers = buildLayers(plan, s.width, (l) => sources.get(l.clipId) ?? null);
      compositor.render(layers, hexToRgb(plan.background));
      for (const f of sources.values()) if (f.source instanceof VideoFrame) f.source.close();
      frames.retain(new Set(plan.layers.filter((l): l is MediaLayer => l.kind === 'media').map((l) => l.clipId)));
      await video.add((t - s.start) / 1e6, 1 / (s.fps.num / s.fps.den));

      // Interleave audio so the muxer doesn't buffer a whole track of one kind.
      const audioDueSec = ((t - s.start) / 1e6);
      for (; audioDone < totalAudioChunks && audioDone * AUDIO_CHUNK_S <= audioDueSec; audioDone++) {
        if (!audio) break;
        check();
        await audio.add(await mixChunk(project, s, audioDone, deps.tempo));
      }
      deps.onProgress((i + 1 + audioDone * 10) / work);
    }
    for (; audioDone < totalAudioChunks; audioDone++) {
      if (!audio) break;
      check();
      await audio.add(await mixChunk(project, s, audioDone, deps.tempo));
      deps.onProgress((totalFrames + (audioDone + 1) * 10) / work);
    }
    video.close();
    audio?.close();
    await output.finalize();
  } catch (err) {
    await output.cancel().catch(() => undefined);
    throw err;
  } finally {
    frames.dispose();
    compositor.dispose();
  }
}

/**
 * Mix one chunk of the timeline offline. Uses the same file selection and fade automation as live
 * playback (audioShared), so what you hear in the preview is what gets exported.
 */
async function mixChunk(project: Project, s: EncodeSettings, index: number, tempo: TempoResolver): Promise<AudioBuffer> {
  const chunkStart = s.start / 1e6 + index * AUDIO_CHUNK_S;
  const chunkEnd = Math.min(s.end / 1e6, chunkStart + AUDIO_CHUNK_S);
  const frames = Math.max(1, Math.round((chunkEnd - chunkStart) * SAMPLE_RATE));
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: frames, sampleRate: SAMPLE_RATE });
  for (const { clip } of audibleClips(project)) {
    const cs = clip.start / 1e6, ce = clipEnd(clip) / 1e6;
    if (ce <= chunkStart || cs >= chunkEnd) continue;
    await scheduleClip(ctx, clip, chunkStart, chunkEnd, tempo);
  }
  return ctx.startRendering();
}

async function scheduleClip(ctx: OfflineAudioContext, clip: MediaClip, chunkStart: number, chunkEnd: number, tempo: TempoResolver) {
  const src = clipAudioSource(clip, tempo);
  if (!src) throw new Error('Audio for a speed-changed or reversed clip is still being prepared. Try again in a moment.');
  const audio = await openAudioUrl(src.url);
  if (!audio) return;
  const start = clip.start / 1e6, duration = clip.duration / 1e6;
  const at = (timelineSec: number) => timelineSec - chunkStart; // context time 0 = chunk start
  const fade = ctx.createGain();
  const volume = ctx.createGain();
  fade.connect(volume).connect(ctx.destination);
  // Automation is scheduled relative to the clip start, which may be before this chunk (negative time).
  const offset = Math.max(0, chunkStart - start);
  scheduleFades(fade.gain, clip, offset * 1e6, (clipSec) => Math.max(0, at(start + clipSec)));
  scheduleVolume(volume.gain, clip, offset * 1e6, (clipSec) => Math.max(0, at(start + clipSec)));

  const from = Math.max(chunkStart, start), to = Math.min(chunkEnd, start + duration);
  const srcFrom = audio.firstTimestamp + src.inSec + (from - start);
  const srcTo = audio.firstTimestamp + src.inSec + (to - start);
  for await (const { buffer, timestamp } of audio.sink.buffers(srcFrom, srcTo)) {
    const timelineAt = start + (timestamp - audio.firstTimestamp - src.inSec);
    const skip = Math.max(0, from - timelineAt);
    const playable = Math.min(buffer.duration, to - timelineAt) - skip;
    if (playable <= 0) continue;
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(fade);
    node.start(Math.max(0, at(timelineAt + skip)), skip, playable);
  }
}

/** Frame-exact sequential readers, one per visible clip. */
class FrameReaders {
  private readers = new Map<string, SequentialReader>();
  private images = new Map<string, ImageBitmap>();
  constructor(private readonly variantFor: VariantResolver) {}

  async frameFor(l: MediaLayer): Promise<FrameSource | null> {
    if (l.asset.kind === 'image') {
      let bmp = this.images.get(l.asset.id);
      if (!bmp) { bmp = await loadImage(l.asset.id); this.images.set(l.asset.id, bmp); }
      return { source: bmp, width: bmp.width, height: bmp.height, rotation: 0 };
    }
    const variant = this.variantFor(l.asset.id, l.reverse, l.process);
    const key = `${l.clipId}:${l.asset.id}:${variant}`;
    let r = this.readers.get(key);
    if (!r) {
      const opened = await openVideo(l.asset.id, variant);
      if (!opened?.canDecode) throw new Error(`"${l.asset.name}" can't be decoded for export`);
      r = new SequentialReader(opened);
      this.readers.set(key, r);
    }
    const sample = await r.at(variantTime(variant, l.sourceUs, l.asset.media.durationUs, frameDuration(l.asset)) / 1e6);
    if (!sample) return null;
    const frame = sample.toVideoFrame();
    if (isPacked(variant) || l.asset.alpha === 'packed') return { source: frame, width: frame.displayWidth / 2, height: frame.displayHeight, rotation: 0, packed: true };
    return { source: frame, width: frame.displayWidth, height: frame.displayHeight, rotation: sample.rotation as ImageLayer['rotation'] };
  }

  /** Close readers of clips that are no longer on screen. */
  retain(active: Set<string>) {
    for (const [id, r] of this.readers) if (!active.has(id.slice(0, id.indexOf(':')))) { r.dispose(); this.readers.delete(id); }
  }

  dispose() {
    for (const r of this.readers.values()) r.dispose();
    this.readers.clear();
    for (const b of this.images.values()) b.close();
    this.images.clear();
  }
}

/** Returns the frame displayed at a source time, decoding forward from the last position. */
class SequentialReader {
  private iter: AsyncGenerator<VideoSample, void, unknown> | null = null;
  private current: VideoSample | null = null;
  private upcoming: VideoSample | null = null;

  constructor(private readonly video: OpenedVideo) {}

  async at(sourceSec: number): Promise<VideoSample | null> {
    const t = this.video.firstTimestamp + Math.max(0, sourceSec) + 1e-6;
    const behind = this.current && t < this.current.timestamp;
    const farAhead = this.current && t - this.current.timestamp > 2;
    if (!this.iter || behind || farAhead) await this.restart(t);
    while (this.upcoming && this.upcoming.timestamp <= t) {
      this.current?.close();
      this.current = this.upcoming;
      const next = await this.iter!.next();
      this.upcoming = next.done ? null : next.value;
    }
    return this.current;
  }

  private async restart(t: number) {
    this.dispose();
    this.iter = this.video.sink.samples(t);
    const first = await this.iter.next();
    this.current = first.done ? null : first.value;
    const next = await this.iter.next();
    this.upcoming = next.done ? null : next.value;
  }

  dispose() {
    this.current?.close();
    this.upcoming?.close();
    this.current = this.upcoming = null;
    void this.iter?.return(undefined);
    this.iter = null;
  }
}

async function exportAudioOnly(project: Project, s: EncodeSettings, writable: WritableStream<StreamTargetChunk>, deps: ExportDeps) {
  const output = new Output({ format: new WavOutputFormat(), target: new StreamTarget(writable, { chunked: true, chunkSize: 8 * 1024 * 1024 }) });
  const audio = new AudioBufferSource({ codec: 'pcm-s16' });
  output.addAudioTrack(audio);
  await output.start();
  try {
    const chunks = Math.ceil((s.end - s.start) / 1e6 / AUDIO_CHUNK_S);
    for (let i = 0; i < chunks; i++) {
      if (deps.signal.aborted) throw new ExportCancelled();
      await audio.add(await mixChunk(project, s, i, deps.tempo));
      deps.onProgress((i + 1) / chunks);
    }
    audio.close();
    await output.finalize();
  } catch (err) {
    await output.cancel().catch(() => undefined);
    throw err;
  }
}

/** Render one frame at full quality (same path as export) as a PNG. */
export async function renderStill(project: Project, t: Micros, width: number, height: number, variantFor: VariantResolver): Promise<Blob> {
  await loadFonts();
  const canvas = new OffscreenCanvas(width, height);
  const compositor = new Compositor(canvas);
  const frames = new FrameReaders(variantFor);
  try {
    const plan = renderPlan(project, t);
    const sources = new Map<string, FrameSource>();
    for (const l of plan.layers) if (l.kind === 'media') {
      const f = await frames.frameFor(l);
      if (f) sources.set(l.clipId, f);
    }
    compositor.render(buildLayers(plan, width, (l) => sources.get(l.clipId) ?? null), hexToRgb(plan.background));
    for (const f of sources.values()) if (f.source instanceof VideoFrame) f.source.close();
    // Copy out of the WebGL canvas before it is disposed.
    const out = new OffscreenCanvas(width, height);
    out.getContext('2d')!.drawImage(canvas, 0, 0);
    return await out.convertToBlob({ type: 'image/png' });
  } finally {
    frames.dispose();
    compositor.dispose();
  }
}
