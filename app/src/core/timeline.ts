import { endSpeed, forwardSourceTime, frameDuration, sourceOffset, sourceSpan } from './clipTime';
import { compoundAudio } from './compound';
import { isMedia, type Asset, type Clip, type MediaClip, type Project, type Track, type TrackKind } from './model';
import type { Micros } from './time';

export const clipEnd = (c: Clip): Micros => c.start + c.duration;

export const trackEnd = (t: Track): Micros => (t.clips.length ? clipEnd(t.clips[t.clips.length - 1]!) : 0);

export function projectDuration(p: Project): Micros {
  return p.tracks.reduce((max, t) => Math.max(max, trackEnd(t)), 0);
}

export function findClip(p: Project, clipId: string): { track: Track; clip: Clip; index: number } | null {
  for (const track of p.tracks) {
    const index = track.clips.findIndex((c) => c.id === clipId);
    if (index >= 0) return { track, clip: track.clips[index]!, index };
  }
  return null;
}

/** The clip on `track` covering time `t` (start inclusive, end exclusive). */
export function clipAt(track: Track, t: Micros): Clip | null {
  for (const c of track.clips) {
    if (t >= c.start && t < clipEnd(c)) return c;
    if (c.start > t) break;
  }
  return null;
}

/** Time in the clip's own media coordinates (reversed media for reversed clips) at timeline time `t`. */
export const sourceTime = (clip: MediaClip, t: Micros): Micros => clip.in + sourceOffset(clip, t - clip.start);

/** Time in the original, forward media shown at timeline time `t` (what a freeze frame captures). */
export const forwardTimeAt = (clip: MediaClip, asset: Asset, t: Micros): Micros => forwardSourceTime(clip, asset, t - clip.start);

/** Which track kind an asset is placed on by default. */
export const trackKindFor = (asset: Asset): TrackKind => (asset.kind === 'audio' ? 'audio' : 'video');

/** Longest timeline duration the clip may have from its current in-point and speed (images and text are unbounded). */
export function maxSourceDuration(clip: Clip, asset: Asset | undefined): Micros {
  if (!isMedia(clip) || !asset || asset.kind === 'image') return Number.MAX_SAFE_INTEGER;
  if (!clip.ramp) return Math.floor((asset.media.durationUs - clip.in) / clip.speed);
  // Past its end a speed curve continues at its last speed.
  return clip.duration + Math.floor(Math.max(0, asset.media.durationUs - clip.in - sourceSpan(clip)) / endSpeed(clip));
}

/** The clip immediately before `clip` on its track if the two touch (a cut a transition can sit on). */
export function touchingPrevious(track: Track, clip: Clip): Clip | null {
  const i = track.clips.indexOf(clip);
  const prev = i > 0 ? track.clips[i - 1]! : null;
  return prev && clipEnd(prev) === clip.start ? prev : null;
}

export interface AudibleClip {
  track: Track;
  clip: MediaClip;
  asset: Asset;
}

/** Media clips whose audio should be heard (track not muted, asset has audio, no speed curve). */
export function audibleClips(p: Project): AudibleClip[] {
  const out: AudibleClip[] = [];
  for (const track of p.tracks) {
    if (track.muted) continue;
    for (const c of track.clips) {
      // Clips inside a compound clip are heard through it (cut to its window, at its volume).
      const clips = isMedia(c) ? [{ track, clip: c }] : c.type === 'compound' ? compoundAudio(p, c) : [];
      for (const { clip } of clips) {
        const asset = p.assets[clip.assetId];
        if (asset?.media.hasAudio && !asset.placeholder && !clip.muted && !clip.ramp) out.push({ track, clip, asset });
      }
    }
  }
  return out;
}

/** Caption tracks, video tracks top-to-bottom, then audio tracks: the order tracks are shown in the timeline. */
export function displayOrder(p: Project): Track[] {
  const video = p.tracks.filter((t) => t.kind === 'video').reverse();
  const captions = p.tracks.filter((t) => t.kind === 'caption').reverse();
  return [...captions, ...video, ...p.tracks.filter((t) => t.kind === 'audio')];
}

/** Gain multiplier from fade in/out at clip-relative time `t`. */
export function fadeGain(clip: MediaClip, t: Micros): number {
  let g = 1;
  if (clip.fadeIn > 0 && t < clip.fadeIn) g *= Math.max(0, t / clip.fadeIn);
  if (clip.fadeOut > 0 && t > clip.duration - clip.fadeOut) g *= Math.max(0, (clip.duration - t) / clip.fadeOut);
  return g;
}

/**
 * Timeline time at which forward source time `x` plays in a clip without a speed curve (reversed
 * clips count `in` from the media's end). May fall outside the clip.
 */
export function timelineTimeOf(clip: MediaClip, asset: Asset, x: Micros): Micros {
  const src = clip.reverse ? asset.media.durationUs - frameDuration(asset) - x : x;
  return clip.start + (src - clip.in) / clip.speed;
}

/** The forward source range a clip without a speed curve plays (for analysis requests). */
export function sourceRangeOf(clip: MediaClip, asset: Asset): { from: Micros; to: Micros } {
  const a = clip.in, b = clip.in + clip.duration * clip.speed;
  if (!clip.reverse) return { from: Math.max(0, a), to: Math.min(asset.media.durationUs, b) };
  const end = asset.media.durationUs - frameDuration(asset);
  return { from: Math.max(0, end - b), to: Math.min(asset.media.durationUs, end - a + frameDuration(asset)) };
}
