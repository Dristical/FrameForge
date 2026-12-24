/**
 * Compound clips: a group of clips played as one. The group is never rendered on its own; its
 * inner clips are expanded into the render plan and the audio mix with the group's transform and
 * volume applied, so preview and export keep sharing one path.
 */
import type { ResolvedTransform } from './animation';
import { sourceOffset } from './clipTime';
import { isMedia, type Clip, type CompoundClip, type MediaClip, type Project, type Track } from './model';
import type { Micros } from './time';

/** Every clip in the project, including those inside compound clips (each group visited once). */
export function allClips(p: Project): Clip[] {
  const out: Clip[] = [];
  const seen = new Set<string>();
  const walk = (tracks: Track[]) => {
    for (const t of tracks) for (const c of t.clips) {
      out.push(c);
      if (c.type === 'compound' && !seen.has(c.compoundId)) {
        seen.add(c.compoundId);
        const g = p.compounds[c.compoundId];
        if (g) walk(g.tracks);
      }
    }
  };
  walk(p.tracks);
  return out;
}

export const allMediaClips = (p: Project): MediaClip[] => allClips(p).filter(isMedia);

/** Track kind a compound clip lives on: video if anything inside is visual, else audio. */
export function compoundKind(p: Project, clip: CompoundClip): 'video' | 'audio' {
  return p.compounds[clip.compoundId]?.tracks.some((t) => t.kind === 'video') ? 'video' : 'audio';
}

/**
 * Place a layer drawn inside a group onto the canvas: `outer` is the group's transform. Positions
 * are offsets from the canvas centre; rotation is clockwise degrees (same convention as the
 * compositor's matrices, so this equals multiplying the two model matrices).
 */
export function nestTransform(outer: ResolvedTransform, inner: ResolvedTransform): ResolvedTransform {
  const r = (outer.rotation * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return {
    x: outer.x + outer.scale * (c * inner.x - s * inner.y),
    y: outer.y + outer.scale * (s * inner.x + c * inner.y),
    scale: outer.scale * inner.scale,
    rotation: outer.rotation + inner.rotation,
    opacity: outer.opacity * inner.opacity,
  };
}

/**
 * A media clip as heard from outside its group: cut to the group's window [from, to) (inner
 * time), moved by `shift` and turned down by `gain`. Returns null if nothing of it is heard.
 */
export function cutToWindow(clip: MediaClip, from: Micros, to: Micros, shift: Micros, gain: number, idPrefix: string): MediaClip | null {
  const start = Math.max(clip.start, from);
  const end = Math.min(clip.start + clip.duration, to);
  if (end <= start) return null;
  const head = start - clip.start;
  const tail = clip.start + clip.duration - end;
  return {
    ...clip,
    id: `${idPrefix}/${clip.id}`,
    start: start + shift,
    duration: end - start,
    in: head ? clip.in + sourceOffset(clip, head) : clip.in,
    fadeIn: Math.max(0, clip.fadeIn - head),
    fadeOut: Math.max(0, clip.fadeOut - tail),
    volume: clip.volume * gain,
    ...(clip.volumeKeys ? { volumeKeys: clip.volumeKeys.map((k) => ({ ...k, t: k.t - head, value: k.value * gain })) } : {}),
  };
}

/** Audible media clips inside a compound clip, on the timeline (recursing into nested groups). */
export function compoundAudio(p: Project, clip: CompoundClip, depth = 0): Array<{ track: Track; clip: MediaClip }> {
  const g = p.compounds[clip.compoundId];
  if (!g || clip.muted || depth > 8) return [];
  const from = clip.in, to = clip.in + clip.duration, shift = clip.start - clip.in;
  const out: Array<{ track: Track; clip: MediaClip }> = [];
  for (const track of g.tracks) {
    if (track.muted) continue;
    for (const c of track.clips) {
      if (isMedia(c)) {
        const cut = cutToWindow(c, from, to, shift, clip.volume, clip.id);
        if (cut) out.push({ track, clip: cut });
      } else if (c.type === 'compound') {
        // A nested group: trim it to our window the same way, then expand it.
        const start = Math.max(c.start, from), end = Math.min(c.start + c.duration, to);
        if (end <= start) continue;
        const nested: CompoundClip = { ...c, id: `${clip.id}/${c.id}`, start: start + shift, duration: end - start, in: c.in + (start - c.start), volume: c.volume * clip.volume };
        out.push(...compoundAudio(p, nested, depth + 1));
      }
    }
  }
  return out;
}
