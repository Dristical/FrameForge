/**
 * Plays every audible clip in sync with the playback clock. Audio is decoded in small chunks just
 * ahead of the playhead (never whole files) and scheduled sample-accurately on the AudioContext.
 * Fades are gain automation; clip volume is a separate gain node so it can change live.
 */
import type { MediaClip, Project } from '../core/model';
import { audibleClips, clipEnd } from '../core/timeline';
import { clipAudioSource, scheduleFades, scheduleVolume, type TempoResolver } from './audioShared';
import { openAudioUrl } from './mediaSource';

const LOOKAHEAD_S = 1.5;

export class AudioEngine {
  readonly ctx = new AudioContext({ latencyHint: 'playback', sampleRate: 48_000 });
  private master = this.ctx.createGain();
  private generation = 0;
  private nodes = new Set<AudioBufferSourceNode>();
  private volumes = new Map<string, GainNode>();

  constructor() {
    this.master.connect(this.ctx.destination);
  }

  /** Begin playing the project's audio from timeline time `fromUs` at context time `ctxStart`. */
  start(project: Project, fromUs: number, ctxStart: number, tempo: TempoResolver): void {
    this.stop();
    const gen = this.generation;
    for (const { clip } of audibleClips(project)) {
      if (clipEnd(clip) <= fromUs) continue;
      void this.playClip(gen, clip, fromUs / 1e6, ctxStart, tempo);
    }
  }

  private async playClip(gen: number, clip: MediaClip, from: number, ctxStart: number, tempo: TempoResolver) {
    const start = clip.start / 1e6, duration = clip.duration / 1e6;
    const at = (timelineSec: number) => ctxStart + (timelineSec - from);
    while (gen === this.generation && at(start) - this.ctx.currentTime > LOOKAHEAD_S) await sleep(200);
    if (gen !== this.generation) return;
    const src = clipAudioSource(clip, tempo);
    if (!src) return; // tempo-stretched audio still being prepared
    const audio = await openAudioUrl(src.url).catch(() => null);
    if (!audio || gen !== this.generation) return;

    // fade gain → volume gain → master
    const fade = this.ctx.createGain();
    const volume = this.ctx.createGain();
    fade.connect(volume).connect(this.master);
    if (!clip.volumeKeys?.length) this.volumes.set(clip.id, volume);
    const offset = Math.max(0, from - start);
    const clipAt = (clipSec: number) => Math.max(at(start + clipSec), this.ctx.currentTime);
    scheduleFades(fade.gain, clip, offset * 1e6, clipAt);
    scheduleVolume(volume.gain, clip, offset * 1e6, clipAt);

    const srcFrom = audio.firstTimestamp + src.inSec + offset;
    const srcTo = audio.firstTimestamp + src.inSec + duration;
    for await (const { buffer, timestamp } of audio.sink.buffers(srcFrom, srcTo)) {
      if (gen !== this.generation) return;
      const clipTime = timestamp - audio.firstTimestamp - src.inSec;
      const when = at(start + clipTime);
      const skip = Math.max(0, offset - clipTime, this.ctx.currentTime - when);
      const playable = Math.min(buffer.duration, duration - clipTime) - skip;
      if (playable > 0) {
        const node = this.ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(fade);
        node.start(Math.max(when + skip, this.ctx.currentTime), skip, playable);
        node.onended = () => this.nodes.delete(node);
        this.nodes.add(node);
      }
      while (gen === this.generation && when - this.ctx.currentTime > LOOKAHEAD_S) await sleep(100);
    }
  }

  /** Live volume change for a playing clip. */
  setClipVolume(clipId: string, volume: number): void {
    this.volumes.get(clipId)?.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.02);
  }

  stop(): void {
    this.generation++;
    for (const n of this.nodes) { try { n.stop(); } catch { /* already stopped */ } }
    this.nodes.clear();
    for (const g of this.volumes.values()) g.disconnect();
    this.volumes.clear();
  }

  async dispose(): Promise<void> {
    this.stop();
    await this.ctx.close();
  }
}

/** Everything about the project's audio except clip volumes (which change live). */
export function audioSignature(p: Project): string {
  return JSON.stringify(audibleClips(p).map(({ clip }) => [clip.id, clip.assetId, clip.start, clip.duration, clip.in, clip.fadeIn, clip.fadeOut, clip.speed, clip.reverse, clip.volumeKeys ?? null]));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
