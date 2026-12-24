/**
 * Every project edit is one of these commands. They validate input, snap times to the frame grid,
 * keep each track sorted and non-overlapping, and throw CommandError when an edit is impossible.
 */
import { current, isDraft, type Draft } from 'immer';
import { keyframeAt, valueAt } from './animation';
import { averageSpeed, normalizeRamp, sliceRamp, sourceOffset, sourceSpan, startSpeed } from './clipTime';
import { CommandError, type Command } from './history';
import {
  FREEZE_DEFAULT_DURATION_US, HSL_RANGES, IMAGE_DEFAULT_DURATION_US, MAX_SPEED, MIN_SPEED, TEXT_DEFAULT_DURATION_US, identityTransform, isMedia, isText,
  mediaClipDefaults, neutralEffects, neutralGrade, noChroma, noCrop, noMask,
  type Animated, type Asset, type BlendMode, type ChromaKey, type Clip, type ColorGrade, type Crop, type Curve, type Easing, type Effects, type HslAdjust,
  type HslRange, type Keyframe, type LutRef, type Marker, type Mask, type MediaClip, type Project, type SpeedPoint, type TextClip, type TextSpec, type Track,
  type TrackKind, type TransformProp, type Transition, type Wheel, type CaptionStyle, type CompoundClip, type Transform, type ClipMotion, type FxType, type VoiceEffect, noMotion,
} from './model';
import { wordCount, type CaptionCue } from './autoCaptions';
import { allClips, compoundKind } from './compound';
import { newId } from './project';
import type { ReframeResult } from './reframe';
import { sequentialCues, type Cue } from './subtitles';
import { CAPTION_DEFAULT_US, captionTemplate } from './text';
import { clipEnd, maxSourceDuration, timelineTimeOf, trackKindFor } from './timeline';
import { frameToMicros, snapToFrame, type Micros } from './time';

type D = Draft<Project>;
type DTrack = Draft<Track>;
type DClip = Draft<Clip>;

const oneFrame = (p: D) => frameToMicros(1, p.settings.fps);
const snap = (p: D, us: Micros) => Math.max(0, snapToFrame(us, p.settings.fps));

function getTrack(p: D, trackId: string): DTrack {
  const t = p.tracks.find((x) => x.id === trackId);
  if (!t) throw new CommandError(`Track not found: ${trackId}`);
  return t;
}

function locate(p: D, clipId: string): { track: DTrack; clip: DClip; index: number } {
  for (const track of p.tracks) {
    const index = track.clips.findIndex((c) => c.id === clipId);
    if (index >= 0) return { track, clip: track.clips[index]!, index };
  }
  throw new CommandError(`Clip not found: ${clipId}`);
}

function locateMedia(p: D, clipId: string): { track: DTrack; clip: Draft<MediaClip>; index: number } {
  const r = locate(p, clipId);
  if (!isMedia(r.clip as Clip)) throw new CommandError('This only works on video, image or audio clips');
  return r as { track: DTrack; clip: Draft<MediaClip>; index: number };
}

/** A clip with its own volume and mute: a media clip or a compound clip. */
function locateSounding(p: D, clipId: string): Draft<MediaClip> | Draft<CompoundClip> {
  const { clip } = locate(p, clipId);
  if (clip.type === 'text') throw new CommandError('Text clips have no sound');
  return clip as Draft<MediaClip> | Draft<CompoundClip>;
}

function locateText(p: D, clipId: string): Draft<TextClip> {
  const { clip } = locate(p, clipId);
  if (!isText(clip as Clip)) throw new CommandError('This only works on text clips');
  return clip as Draft<TextClip>;
}

function getAsset(p: D, assetId: string): Draft<Asset> {
  const a = p.assets[assetId];
  if (!a) throw new CommandError(`Media not found: ${assetId}`);
  return a;
}

const sortClips = (t: DTrack) => t.clips.sort((a, b) => a.start - b.start);

/** Every keyframe list on a clip (transform properties and volume). */
function keyLists(clip: DClip): Keyframe[][] {
  const lists = Object.values(clip.transform).flatMap((a) => (a.keyframes ? [a.keyframes] : []));
  if (isMedia(clip as Clip) && (clip as Draft<MediaClip>).volumeKeys) lists.push((clip as Draft<MediaClip>).volumeKeys!);
  return lists;
}
/** Move all of a clip's keyframes by `delta` µs (they're clip-relative, so trims and splits shift them). */
const shiftClipKeys = (clip: DClip, delta: Micros) => {
  for (const l of keyLists(clip)) for (const k of l) k.t += delta;
  // Spoken word timings (auto captions) are clip-relative too.
  for (const w of (clip as Draft<TextClip>).text?.words ?? []) { w.start += delta; w.end += delta; }
};
/** Stretch all of a clip's keyframes by `ratio` (speed changes). */
const scaleClipKeys = (clip: DClip, ratio: number) => { for (const l of keyLists(clip)) for (const k of l) k.t = Math.round(k.t * ratio); };

/** Properties that can be keyframed: the transform, plus a media clip's volume. */
export type AnimProp = TransformProp | 'volume';

/** Remove all keyframes (works for plain Animated values and the volume view). */
function dropKeys(a: Animated) {
  const desc = Object.getOwnPropertyDescriptor(a, 'keyframes');
  if (desc?.set) a.keyframes = undefined;
  else delete a.keyframes;
}

/** A read/write Animated view of a property (volume lives in `volume` + `volumeKeys`). */
function animOf(clip: DClip, prop: AnimProp): Animated {
  if (prop !== 'volume') return clip.transform[prop];
  if (!isMedia(clip as Clip)) throw new CommandError('Only media clips have a volume');
  const m = clip as Draft<MediaClip>;
  return {
    get value() { return m.volume; },
    set value(v: number) { m.volume = v; },
    get keyframes() { return m.volumeKeys; },
    set keyframes(k: Keyframe[] | undefined) { if (k) m.volumeKeys = k; else delete m.volumeKeys; },
  };
}

function overlaps(t: DTrack, start: Micros, end: Micros, ignoreId?: string) {
  return t.clips.some((c) => c.id !== ignoreId && start < clipEnd(c) && end > c.start);
}

function assertNoOverlap(t: DTrack) {
  const clips = [...t.clips].sort((a, b) => a.start - b.start);
  for (let i = 1; i < clips.length; i++) {
    if (clips[i]!.start < clipEnd(clips[i - 1]!)) throw new CommandError('Clips on the same track cannot overlap');
  }
}

/** Can this clip live on a track of this kind? */
function fits(p: D, clip: Clip, kind: TrackKind): boolean {
  if (isText(clip)) return kind === 'video' || kind === 'caption';
  if (kind === 'caption') return false;
  if (clip.type === 'compound') return compoundKind(p as Project, clip) === kind;
  const asset = p.assets[clip.assetId];
  if (!asset) return false;
  return kind === 'audio' ? asset.media.hasAudio : asset.kind !== 'audio';
}

/** Full usable length of an asset as a new clip, floored to whole frames. */
function naturalDuration(p: D, asset: Draft<Asset>): Micros {
  const d = asset.kind === 'image' ? IMAGE_DEFAULT_DURATION_US : asset.media.durationUs;
  const frames = Math.floor((d * p.settings.fps.num) / (p.settings.fps.den * 1_000_000) + 1e-6);
  if (frames < 1) throw new CommandError(`"${asset.name}" is too short to place on the timeline`);
  return frameToMicros(frames, p.settings.fps);
}

/** Drop a transition whose cut no longer exists (clips no longer touching). */
function pruneTransitions(t: DTrack) {
  t.clips.forEach((c, i) => {
    if (!isMedia(c as Clip)) return;
    const m = c as Draft<MediaClip>;
    const prev = t.clips[i - 1];
    if (m.transitionIn && (!prev || clipEnd(prev) !== m.start || !isMedia(prev as Clip))) delete m.transitionIn;
  });
}

// ---------------------------------------------------------------- project

export const renameProject = (name: string): Command => ({
  label: 'Rename project',
  mergeKey: 'rename-project',
  apply(p) { p.name = name; },
});

// ---------------------------------------------------------------- tracks

/** Add a track. Video tracks go above existing video tracks; audio tracks below the audio tracks. */
const TRACK_NAMES: Record<TrackKind, string> = { video: 'Video', audio: 'Audio', caption: 'Captions' };

const captionStyleFrom = (templateId: string): CaptionStyle => {
  const t = captionTemplate(templateId);
  return { template: t.id, style: structuredClone(t.style), y: t.y, anim: t.anim };
};

/** Add a track. Video tracks go above existing video tracks; audio tracks below the audio tracks. */
export const addTrack = (kind: TrackKind, id: string = newId('track')): Command => ({
  label: `Add ${TRACK_NAMES[kind].toLowerCase()} track`,
  apply(p) {
    const n = p.tracks.filter((t) => t.kind === kind).length + 1;
    const track: Track = { id, kind, name: `${TRACK_NAMES[kind]} ${n}`, clips: [], muted: false, hidden: false };
    if (kind === 'caption') track.caption = captionStyleFrom('clean');
    const lastOfKind = p.tracks.map((t) => t.kind).lastIndexOf(kind);
    p.tracks.splice(lastOfKind < 0 ? p.tracks.length : lastOfKind + 1, 0, track);
  },
});

export const removeTrack = (trackId: string): Command => ({
  label: 'Remove track',
  apply(p) {
    const t = getTrack(p, trackId);
    if (t.kind !== 'caption' && p.tracks.filter((x) => x.kind === t.kind).length === 1) throw new CommandError(`A project needs at least one ${t.kind} track`);
    p.tracks = p.tracks.filter((x) => x.id !== trackId);
  },
});

export const setTrackFlag = (trackId: string, flag: 'muted' | 'hidden', value: boolean): Command => ({
  label: flag === 'muted' ? (value ? 'Mute track' : 'Unmute track') : value ? 'Hide track' : 'Show track',
  apply(p) { getTrack(p, trackId)[flag] = value; },
});

// ---------------------------------------------------------------- assets

export const addAssets = (assets: Asset[]): Command => ({
  label: assets.length === 1 ? 'Import media' : `Import ${assets.length} files`,
  apply(p) { for (const a of assets) if (!p.assets[a.id]) p.assets[a.id] = a; },
});

/** Removes media and every clip that uses it. */
export const removeAsset = (assetId: string): Command => ({
  label: 'Remove media',
  apply(p) {
    getAsset(p, assetId);
    delete p.assets[assetId];
    for (const t of [...p.tracks, ...Object.values(p.compounds).flatMap((g) => g.tracks)]) {
      t.clips = t.clips.filter((c) => !isMedia(c as Clip) || (c as Draft<MediaClip>).assetId !== assetId);
      pruneTransitions(t);
    }
  },
});

// ---------------------------------------------------------------- clips

export interface InsertOptions {
  /** Target track; defaults to the first track of the asset's kind. */
  trackId?: string;
  /** Timeline position; defaults to the end of the track. */
  at?: Micros;
  /** Preassigned clip id (lets the caller select the new clip). */
  clipId?: string;
}

/**
 * Insert an asset as a new clip. If the position falls inside an existing clip, the insert point
 * moves to that clip's nearest edge; clips after the insert point shift right (ripple insert),
 * so nothing is ever overwritten.
 */
export const insertClip = (assetId: string, opts: InsertOptions = {}): Command => ({
  label: 'Add clip',
  apply(p) {
    const asset = getAsset(p, assetId);
    const kind = trackKindFor(asset);
    const track = opts.trackId ? getTrack(p, opts.trackId) : p.tracks.find((t) => t.kind === kind);
    if (!track) throw new CommandError(`No ${kind} track to place this clip on`);
    if (track.kind !== kind) throw new CommandError(`${asset.kind === 'audio' ? 'Audio' : 'Visual'} media can't go on a ${track.kind} track`);
    const duration = naturalDuration(p, asset);

    const end = track.clips.length ? clipEnd(track.clips[track.clips.length - 1]!) : 0;
    let at = opts.at === undefined ? end : snap(p, opts.at);
    const hit = track.clips.find((c) => at > c.start && at < clipEnd(c));
    if (hit) at = at - hit.start < hit.duration / 2 ? hit.start : clipEnd(hit);

    for (const c of track.clips) if (c.start >= at) c.start += duration;
    const clip: MediaClip = {
      type: 'media', id: opts.clipId ?? newId('clip'), assetId, start: at, duration, in: 0, volume: 1, fadeIn: 0, fadeOut: 0, speed: 1, muted: false,
      transform: identityTransform(), effects: neutralEffects(), ...mediaClipDefaults(),
    };
    track.clips.push(clip);
    sortClips(track);
    pruneTransitions(track);
  },
});

/**
 * Add a text clip at `at`. Goes on the given track, or the first overlay video track (above the
 * main track) with free space, creating a new track if none has room.
 */
export const insertText = (spec: TextSpec, opts: { at: Micros; y?: number; duration?: Micros; trackId?: string; clipId?: string; newTrackId?: string }): Command => ({
  label: 'Add text',
  apply(p) {
    const at = snap(p, opts.at);
    const duration = snap(p, opts.duration ?? TEXT_DEFAULT_DURATION_US) || oneFrame(p);
    let track: DTrack | undefined = opts.trackId ? getTrack(p, opts.trackId) : undefined;
    if (track && (track.kind !== 'video' || overlaps(track, at, at + duration))) throw new CommandError('There is no room for text there');
    if (!track) {
      const overlays = p.tracks.filter((t, i) => t.kind === 'video' && i > p.tracks.findIndex((x) => x.kind === 'video'));
      track = [...overlays].reverse().find((t) => !overlaps(t, at, at + duration));
    }
    if (!track) {
      addTrack('video', opts.newTrackId ?? newId('track')).apply(p);
      track = p.tracks[p.tracks.map((t) => t.kind).lastIndexOf('video')]!;
    }
    const transform = identityTransform();
    transform.y.value = Math.round((opts.y ?? 0) * p.settings.height);
    const clip: TextClip = { type: 'text', id: opts.clipId ?? newId('clip'), start: at, duration, transform, text: structuredClone(spec) };
    track.clips.push(clip);
    sortClips(track);
  },
});

/** Merge changes into a text clip's content, style or animations. */
export const updateText = (clipId: string, patch: { content?: string; style?: Partial<TextSpec['style']>; animIn?: Partial<TextSpec['animIn']>; animOut?: Partial<TextSpec['animOut']> }): Command => ({
  label: patch.content !== undefined ? 'Edit text' : 'Change text style',
  mergeKey: `text:${clipId}:${Object.keys(patch).join(',')}:${Object.keys(patch.style ?? {}).join(',')}`,
  apply(p) {
    const clip = locateText(p, clipId);
    if (patch.content !== undefined) {
      clip.text.content = patch.content;
      // Word timings only stay meaningful while each word still has one.
      if (clip.text.words && wordCount(patch.content) !== clip.text.words.length) delete clip.text.words;
    }
    if (patch.style) Object.assign(clip.text.style, patch.style);
    if (patch.animIn) Object.assign(clip.text.animIn, patch.animIn);
    if (patch.animOut) Object.assign(clip.text.animOut, patch.animOut);
  },
});

/** Move a clip to a new start time, optionally onto another track that can hold it. */
export const moveClip = (clipId: string, start: Micros, toTrackId?: string): Command => ({
  label: 'Move clip',
  apply(p) {
    const { track, clip, index } = locate(p, clipId);
    const target = toTrackId ? getTrack(p, toTrackId) : track;
    // Detached audio (a video file's sound) may move between audio tracks, but a clip never changes track kind.
    if (target.kind !== track.kind || !fits(p, clip as Clip, target.kind)) throw new CommandError(`This clip can't go on a ${target.kind} track`);
    const moved = { ...clip, start: snap(p, start) } as DClip;
    track.clips.splice(index, 1);
    target.clips.push(moved);
    sortClips(target);
    assertNoOverlap(target);
    pruneTransitions(track);
    if (target !== track) pruneTransitions(target);
  },
});

/** Move a clip to `start`; if that would overlap another clip on its track, onto a new track of the same kind. */
function placeClip(p: D, clipId: string, start: Micros, newTrackId: string) {
  const { track, clip } = locate(p, clipId);
  const s = snap(p, start);
  const clash = track.clips.some((c) => c.id !== clipId && s < clipEnd(c) && s + clip.duration > c.start);
  if (!clash) { moveClip(clipId, s).apply(p); return; }
  addTrack(track.kind, newTrackId).apply(p);
  moveClip(clipId, s, newTrackId).apply(p);
}

/**
 * Line `otherId` up with `refId`: it starts `offsetUs` after the reference (audio sync). When that
 * would be before 0, the reference moves later instead.
 */
export const syncClips = (refId: string, otherId: string, offsetUs: Micros, newTrackId: string = newId('track')): Command => ({
  label: 'Sync clips by sound',
  apply(p) {
    const ref = locate(p, refId).clip;
    let target = ref.start + offsetUs;
    if (target < 0) { placeClip(p, refId, ref.start - target, `${newTrackId}r`); target = 0; }
    placeClip(p, otherId, target, newTrackId);
  },
});

/** Move one edge of a clip to `time` (timeline µs), clamped to the source media and neighbours. */
export const trimClip = (clipId: string, edge: 'start' | 'end', time: Micros): Command => ({
  label: edge === 'start' ? 'Trim clip start' : 'Trim clip end',
  apply(p) {
    const { track, clip, index } = locate(p, clipId);
    const media = isMedia(clip as Clip) ? (clip as Draft<MediaClip>) : null;
    const asset = media ? getAsset(p, media.assetId) : undefined;
    const group = clip.type === 'compound' ? (clip as Draft<CompoundClip>) : null;
    const groupLength = group ? p.compounds[group.compoundId]?.duration ?? clip.duration : 0;
    const min = oneFrame(p);
    const t = snap(p, time);
    const prev = track.clips[index - 1];
    const next = track.clips[index + 1];
    if (edge === 'start') {
      const sourceLimit = media && asset?.kind !== 'image' ? clip.start - Math.floor(media.in / startSpeed(media)) : group ? clip.start - group.in : 0;
      const lowest = Math.max(prev ? clipEnd(prev) : 0, sourceLimit);
      const newStart = Math.min(Math.max(t, lowest), clipEnd(clip) - min);
      const delta = newStart - clip.start;
      if (media) {
        media.in = Math.max(0, media.in + sourceOffset(media, delta));
        if (media.ramp) media.ramp = sliceRamp(media.ramp, delta / clip.duration, 1);
      }
      if (group) group.in = Math.max(0, group.in + delta);
      clip.start = newStart;
      clip.duration -= delta;
      shiftClipKeys(clip, -delta);
    } else {
      const sourceMax = group ? groupLength - group.in : maxSourceDuration(clip as Clip, asset as Asset | undefined);
      const highest = Math.min(next ? next.start : Number.MAX_SAFE_INTEGER, clip.start + sourceMax);
      const duration = Math.min(Math.max(t, clip.start + min), highest) - clip.start;
      if (media?.ramp) media.ramp = sliceRamp(media.ramp, 0, duration / clip.duration);
      clip.duration = duration;
    }
    pruneTransitions(track);
  },
});

function splitOne(p: D, track: DTrack, index: number, t: Micros, newClipId: string) {
  const clip = track.clips[index]!;
  const leftDuration = t - clip.start;
  const right = structuredClone(isDraft(clip) ? current(clip) : clip) as DClip;
  right.id = newClipId;
  right.start = t;
  right.duration = clip.duration - leftDuration;
  shiftClipKeys(right, -leftDuration);
  if (isMedia(right as Clip)) {
    const r = right as Draft<MediaClip>, l = clip as Draft<MediaClip>;
    r.in = l.in + sourceOffset(l, leftDuration);
    if (l.ramp) {
      const u = leftDuration / l.duration;
      r.ramp = sliceRamp(l.ramp, u, 1);
      l.ramp = sliceRamp(l.ramp, 0, u);
    }
    delete r.transitionIn;
    r.fadeIn = 0;
    l.fadeOut = 0;
  } else if (right.type === 'compound') {
    (right as Draft<CompoundClip>).in = (clip as Draft<CompoundClip>).in + leftDuration;
  } else {
    const rt = right as Draft<TextClip>, lt = clip as Draft<TextClip>;
    rt.text.animIn.type = 'none';
    lt.text.animOut.type = 'none';
    // A timed caption splits between its words: each half keeps the words spoken in it.
    const ws = lt.text.words;
    if (ws && ws.length === wordCount(lt.text.content)) {
      const k = ws.findIndex((w) => w.start >= leftDuration);
      if (k > 0) {
        const tokens = lt.text.content.split(/\s+/).filter(Boolean);
        lt.text.content = tokens.slice(0, k).join(' ');
        lt.text.words = ws.slice(0, k);
        rt.text.content = tokens.slice(k).join(' ');
        rt.text.words = rt.text.words!.slice(k);
      }
    }
  }
  // The cut is not an entrance or an exit: keep the right half from re-entering and the left from leaving.
  if (right.motion) right.motion.in.type = 'none';
  if (clip.motion) clip.motion.out.type = 'none';
  clip.duration = leftDuration;
  track.clips.splice(index + 1, 0, right);
  void p;
}

/** Cut a clip in two at timeline time `at`; the right half gets `newClipId`. */
export const splitClip = (clipId: string, at: Micros, newClipId: string = newId('clip')): Command => ({
  label: 'Split clip',
  apply(p) {
    const { track, clip, index } = locate(p, clipId);
    const t = snap(p, at);
    const min = oneFrame(p);
    if (t - clip.start < min || clipEnd(clip) - t < min) throw new CommandError('Move the playhead inside the clip to split it');
    splitOne(p, track, index, t, newClipId);
  },
});

/** Split every clip under the playhead (the "S" shortcut with nothing selected). */
export const splitAllAt = (at: Micros): Command => ({
  label: 'Split at playhead',
  apply(p) {
    const t = snap(p, at);
    const min = oneFrame(p);
    let count = 0;
    for (const track of p.tracks) {
      const index = track.clips.findIndex((c) => t - c.start >= min && clipEnd(c) - t >= min);
      if (index < 0) continue;
      splitOne(p, track, index, t, newId('clip'));
      count++;
    }
    if (!count) throw new CommandError('There is no clip under the playhead to split');
  },
});

/** Delete clips. With `ripple`, later clips on the same track close the gap. */
export const deleteClips = (clipIds: string[], ripple = false): Command => ({
  label: clipIds.length === 1 ? 'Delete clip' : `Delete ${clipIds.length} clips`,
  apply(p) {
    const ids = new Set(clipIds);
    let found = 0;
    for (const track of p.tracks) {
      for (let i = track.clips.length - 1; i >= 0; i--) {
        const c = track.clips[i]!;
        if (!ids.has(c.id)) continue;
        found++;
        track.clips.splice(i, 1);
        if (ripple) for (let j = i; j < track.clips.length; j++) track.clips[j]!.start -= c.duration;
      }
      pruneTransitions(track);
    }
    if (!found) throw new CommandError('Nothing to delete');
  },
});

// ---------------------------------------------------------------- properties

export const setClipVolume = (clipId: string, volume: number): Command => ({
  label: 'Change volume',
  mergeKey: `volume:${clipId}`,
  apply(p) { locateSounding(p, clipId).volume = Math.min(4, Math.max(0, volume)); },
});

export const setFades = (clipId: string, fades: { fadeIn?: Micros; fadeOut?: Micros }): Command => ({
  label: 'Change fade',
  mergeKey: `fade:${clipId}`,
  apply(p) {
    const { clip } = locateMedia(p, clipId);
    const max = clip.duration;
    if (fades.fadeIn !== undefined) clip.fadeIn = Math.min(max, Math.max(0, snap(p, fades.fadeIn)));
    if (fades.fadeOut !== undefined) clip.fadeOut = Math.min(max, Math.max(0, snap(p, fades.fadeOut)));
  },
});

const PROP_LIMITS: Record<AnimProp, [number, number]> = {
  x: [-20000, 20000], y: [-20000, 20000], scale: [0.01, 20], rotation: [-3600, 3600], opacity: [0, 1], volume: [0, 4],
};

/** A copy of a clip's visual look (colour, crop, mask, key, blend) for a derived clip. */
function pickLook(c: MediaClip) {
  return structuredClone({ grade: c.grade, crop: c.crop, mask: c.mask, chroma: c.chroma, blend: c.blend });
}

/**
 * Set a transform property. If the property is keyframed, this sets (or adds) the keyframe at
 * timeline time `at`; otherwise it changes the constant value.
 */
export const setTransform = (clipId: string, prop: AnimProp, value: number, at?: Micros): Command => ({
  label: `Change ${prop}`,
  mergeKey: `transform:${clipId}:${prop}`,
  apply(p) {
    const { clip } = locate(p, clipId);
    const [lo, hi] = PROP_LIMITS[prop];
    const v = Math.min(hi, Math.max(lo, value));
    const a = animOf(clip, prop);
    if (a.keyframes?.length && at !== undefined) {
      const rel = snap(p, at - clip.start);
      const existing = keyframeAt(a, rel, oneFrame(p) / 2);
      if (existing) existing.value = v;
      else { a.keyframes.push({ t: rel, value: v, easing: 'easeInOut' }); a.keyframes.sort((x, y) => x.t - y.t); }
    } else {
      a.value = v;
    }
  },
});

/** Set several transform properties at once (dragging in the preview). */
export const setPosition = (clipId: string, x: number, y: number, at?: Micros): Command => ({
  label: 'Move on canvas',
  mergeKey: `position:${clipId}`,
  apply(p) {
    setTransform(clipId, 'x', x, at).apply(p);
    setTransform(clipId, 'y', y, at).apply(p);
  },
});

/** Add a keyframe at the playhead (holding the current value), or remove the one that is there. */
export const toggleKeyframe = (clipId: string, prop: AnimProp, at: Micros): Command => ({
  label: 'Toggle keyframe',
  apply(p) {
    const { clip } = locate(p, clipId);
    const rel = snap(p, at - clip.start);
    if (rel < 0 || rel > clip.duration) throw new CommandError('Move the playhead over the clip to add a keyframe');
    const a = animOf(clip, prop);
    const existing = keyframeAt(a, rel, oneFrame(p) / 2);
    if (existing) {
      a.keyframes = a.keyframes!.filter((k) => k !== existing);
      if (!a.keyframes.length) { a.value = existing.value; dropKeys(a); }
    } else {
      const now = valueAt(a, rel);
      a.keyframes = [...(a.keyframes ?? []), { t: rel, value: now, easing: 'easeInOut' as Easing }].sort((x, y) => x.t - y.t);
    }
  },
});

/** Remove all keyframes from a property, keeping the value at `at`. */
export const clearKeyframes = (clipId: string, prop: AnimProp, at: Micros): Command => ({
  label: 'Remove animation',
  apply(p) {
    const { clip } = locate(p, clipId);
    const a = animOf(clip, prop);
    if (!a.keyframes) return;
    a.value = valueAt(a, at - clip.start);
    dropKeys(a);
  },
});

/**
 * Move a keyframe (graph editor): to clip-relative time `toT` and value `value`. It can't pass its
 * neighbours or leave the clip.
 */
export const moveKeyframe = (clipId: string, prop: AnimProp, fromT: Micros, toT: Micros, value: number): Command => ({
  label: 'Move keyframe',
  mergeKey: `movekey:${clipId}:${prop}`,
  apply(p) {
    const { clip } = locate(p, clipId);
    const a = animOf(clip, prop);
    const keys = a.keyframes;
    const i = keys?.findIndex((k) => k.t === fromT) ?? -1;
    if (!keys || i < 0) throw new CommandError('That keyframe no longer exists');
    const step = oneFrame(p);
    const lo = i > 0 ? keys[i - 1]!.t + step : 0;
    const hi = i < keys.length - 1 ? keys[i + 1]!.t - step : clip.duration;
    const [vlo, vhi] = PROP_LIMITS[prop];
    keys[i]!.t = Math.min(hi, Math.max(lo, snap(p, toT)));
    keys[i]!.value = Math.min(vhi, Math.max(vlo, value));
  },
});

export const setKeyframeEasing = (clipId: string, prop: AnimProp, t: Micros, easing: Easing): Command => ({
  label: 'Change easing',
  apply(p) {
    const { clip } = locate(p, clipId);
    const k = animOf(clip, prop).keyframes?.find((x) => x.t === t);
    if (!k) throw new CommandError('That keyframe no longer exists');
    k.easing = easing;
  },
});

export const setEffects = (clipId: string, patch: Partial<Effects>): Command => ({
  label: 'Adjust effects',
  mergeKey: `effects:${clipId}:${Object.keys(patch).join(',')}`,
  apply(p) {
    const { clip } = locateMedia(p, clipId);
    for (const [k, v] of Object.entries(patch) as [keyof Effects, number][]) {
      clip.effects[k] = k === 'blur' || k === 'vignette' ? Math.min(1, Math.max(0, v)) : Math.min(1, Math.max(-1, v));
    }
  },
});

/** Put a transition on the cut before `clipId` (null removes it). */
export const setTransition = (clipId: string, transition: Transition | null): Command => ({
  label: transition ? 'Add transition' : 'Remove transition',
  apply(p) {
    const { track, clip, index } = locateMedia(p, clipId);
    if (!transition) { delete clip.transitionIn; return; }
    const prev = track.clips[index - 1];
    if (!prev || clipEnd(prev) !== clip.start || !isMedia(prev as Clip)) throw new CommandError('Transitions go between two touching clips on the same track');
    const max = Math.min(prev.duration, clip.duration);
    clip.transitionIn = { type: transition.type, duration: Math.max(oneFrame(p) * 2, Math.min(max, snap(p, transition.duration))) };
  },
});

// ---------------------------------------------------------------- speed, mute, detach, freeze

/**
 * Change a clip's playback speed. The clip keeps showing the same source range, so its timeline
 * length changes; later clips on the track move with it (ripple), and keyframes are rescaled.
 */
export const setSpeed = (clipId: string, speed: number): Command => ({
  label: 'Change speed',
  mergeKey: `speed:${clipId}`,
  apply(p) {
    const { track, clip, index } = locateMedia(p, clipId);
    if (p.assets[clip.assetId]?.kind === 'image') throw new CommandError("Photos don't have a speed; change their length instead");
    const next = Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(speed * 100) / 100));
    const span = sourceSpan(clip);
    const duration = Math.max(oneFrame(p), snap(p, span / next));
    const ratio = duration / clip.duration;
    const delta = duration - clip.duration;
    scaleClipKeys(clip, ratio);
    clip.speed = next;
    clip.ramp = null;
    clip.duration = duration;
    clip.fadeIn = Math.min(clip.fadeIn, duration);
    clip.fadeOut = Math.min(clip.fadeOut, duration);
    for (let i = index + 1; i < track.clips.length; i++) track.clips[i]!.start += delta;
    pruneTransitions(track);
  },
});

export const setClipMuted = (clipId: string, muted: boolean): Command => ({
  label: muted ? 'Mute clip' : 'Unmute clip',
  apply(p) { locateSounding(p, clipId).muted = muted; },
});

/**
 * Detach a video clip's sound onto an audio track (creating one if none has room): the new audio
 * clip covers the same source range at the same speed, and the video clip is muted.
 */
export const detachAudio = (clipId: string, audioClipId: string = newId('clip'), newTrackId: string = newId('track')): Command => ({
  label: 'Detach audio',
  apply(p) {
    const { clip } = locateMedia(p, clipId);
    const asset = getAsset(p, clip.assetId);
    if (asset.kind !== 'video' || !asset.media.hasAudio) throw new CommandError('This clip has no sound to detach');
    if (clip.muted) throw new CommandError('This clip is muted; unmute it before detaching its audio');
    if (clip.ramp) throw new CommandError('Clips with a speed curve are silent; remove the curve to detach their audio');
    let track: DTrack | undefined = p.tracks.find((t) => t.kind === 'audio' && !overlaps(t, clip.start, clipEnd(clip)));
    if (!track) {
      addTrack('audio', newTrackId).apply(p);
      track = p.tracks.find((t) => t.id === newTrackId)!;
    }
    const audio = structuredClone(isDraft(clip) ? current(clip) : clip) as Draft<MediaClip>;
    audio.id = audioClipId;
    audio.transform = identityTransform();
    audio.effects = neutralEffects();
    Object.assign(audio, { grade: neutralGrade(), crop: noCrop(), mask: noMask(), chroma: noChroma(), blend: 'normal' });
    delete audio.transitionIn;
    track.clips.push(audio);
    sortClips(track);
    clip.muted = true;
  },
});

/**
 * Insert a freeze frame at timeline time `at` inside a video clip: the clip is split there and a
 * still (an image asset extracted from that exact frame) is inserted, pushing the rest later.
 */
export const insertFreezeFrame = (clipId: string, at: Micros, still: Asset, ids: { freeze?: string; right?: string } = {}, duration: Micros = FREEZE_DEFAULT_DURATION_US): Command => ({
  label: 'Freeze frame',
  apply(p) {
    const { track, clip } = locateMedia(p, clipId);
    if (p.assets[clip.assetId]?.kind !== 'video') throw new CommandError('Freeze frames work on video clips');
    const t = snap(p, at);
    const min = oneFrame(p);
    if (t < clip.start || t > clipEnd(clip) - min) throw new CommandError('Move the playhead over the clip to freeze a frame');
    if (!p.assets[still.id]) p.assets[still.id] = still;
    const d = snap(p, duration) || min;
    if (t - clip.start >= min) splitOne(p, track, track.clips.indexOf(clip), t, ids.right ?? newId('clip'));
    for (const c of track.clips) if (c.start >= t) c.start += d;
    const freeze: MediaClip = {
      type: 'media', id: ids.freeze ?? newId('clip'), assetId: still.id, start: t, duration: d, in: 0, volume: 1, fadeIn: 0, fadeOut: 0,
      speed: 1, muted: true, transform: structuredClone(isDraft(clip.transform) ? current(clip.transform) : clip.transform),
      effects: { ...clip.effects }, ...mediaClipDefaults(),
      // The still looks like the frame it was taken from.
      ...pickLook((isDraft(clip) ? current(clip) : clip) as MediaClip),
    };
    // Keyframes belong to the moving clip; the still holds the values at the freeze point.
    for (const a of Object.values(freeze.transform)) { if (a.keyframes) { a.value = valueAt(a, t - clip.start); dropKeys(a); } }
    track.clips.push(freeze);
    sortClips(track);
    pruneTransitions(track);
  },
});

// ---------------------------------------------------------------- clipboard

export interface ClipboardEntry { trackId: string; clip: Clip }

/**
 * Paste clips at `at`, keeping their relative timing and original tracks (or the first track of the
 * right kind if that track is gone). On each track, room is made by moving later clips right.
 */
export const pasteClips = (entries: ClipboardEntry[], at: Micros, newIds?: string[]): Command => ({
  label: entries.length === 1 ? 'Paste clip' : `Paste ${entries.length} clips`,
  apply(p) {
    if (!entries.length) throw new CommandError('Nothing to paste');
    const origin = Math.min(...entries.map((e) => e.clip.start));
    const byTrack = new Map<DTrack, ClipboardEntry[]>();
    for (const e of entries) {
      let track: DTrack | undefined = p.tracks.find((t) => t.id === e.trackId);
      const kind: TrackKind = track?.kind ?? (e.clip.type === 'compound' ? compoundKind(p as Project, e.clip)
        : isText(e.clip) || (isMedia(e.clip) && p.assets[e.clip.assetId]?.kind !== 'audio') ? 'video' : 'audio');
      if (!track || !fits(p, e.clip, track.kind)) track = p.tracks.find((t) => t.kind === kind && fits(p, e.clip, t.kind));
      if (!track) throw new CommandError('There is no track that can hold the pasted clip');
      byTrack.set(track, [...(byTrack.get(track) ?? []), e]);
    }
    let n = 0;
    for (const [track, list] of byTrack) {
      let base = snap(p, at);
      const hit = track.clips.find((c) => base > c.start && base < clipEnd(c));
      if (hit) base = clipEnd(hit);
      const spanEnd = Math.max(...list.map((e) => e.clip.start - origin + e.clip.duration));
      if (overlaps(track, base, base + spanEnd)) for (const c of track.clips) if (c.start >= base) c.start += spanEnd;
      for (const e of list) {
        const copy = structuredClone(e.clip) as Clip;
        copy.id = newIds?.[n] ?? newId('clip');
        n++;
        copy.start = base + (e.clip.start - origin);
        if (isMedia(copy)) delete copy.transitionIn;
        track.clips.push(copy);
      }
      sortClips(track);
      assertNoOverlap(track);
    }
  },
});

// ---------------------------------------------------------------- colour, crop, mask, key, blend

const c11 = (v: number) => Math.min(1, Math.max(-1, v));
const c01 = (v: number) => Math.min(1, Math.max(0, v));
const HEX = /^#[0-9a-fA-F]{6}$/;

export interface GradePatch {
  exposure?: number; tint?: number; highlights?: number; shadows?: number;
  lift?: Partial<Wheel>; gamma?: Partial<Wheel>; gain?: Partial<Wheel>;
  hsl?: Partial<Record<HslRange, Partial<HslAdjust>>>;
  curves?: Partial<Record<keyof ColorGrade['curves'], Curve>>;
  lut?: { id: string; intensity: number } | null;
}

function cleanCurve(c: Curve): Curve {
  const pts = c.map(([x, y]) => [c01(x), c01(y)] as [number, number]).sort((a, b) => a[0] - b[0]).slice(0, 16);
  if (pts.length < 2 || pts[0]![0] !== 0 || pts[pts.length - 1]![0] !== 1) throw new CommandError('A curve needs points at both ends');
  for (let i = 1; i < pts.length; i++) if (pts[i]![0] - pts[i - 1]![0] < 0.01) throw new CommandError('Curve points are too close together');
  return pts;
}

/** Change any part of a clip's colour grade; everything is clamped to its valid range. */
export const setGrade = (clipId: string, patch: GradePatch): Command => ({
  label: 'Adjust colour',
  mergeKey: `grade:${clipId}:${JSON.stringify(Object.keys(patch))}:${JSON.stringify(Object.keys(patch.hsl ?? {}))}:${JSON.stringify(Object.keys(patch.curves ?? {}))}`,
  apply(p) {
    const g = locateMedia(p, clipId).clip.grade;
    for (const k of ['exposure', 'tint', 'highlights', 'shadows'] as const) if (patch[k] !== undefined) g[k] = c11(patch[k]!);
    for (const k of ['lift', 'gamma', 'gain'] as const) {
      const w = patch[k];
      if (!w) continue;
      if (w.x !== undefined) g[k].x = c11(w.x);
      if (w.y !== undefined) g[k].y = c11(w.y);
      const len = Math.hypot(g[k].x, g[k].y);
      if (len > 1) { g[k].x /= len; g[k].y /= len; }
      if (w.level !== undefined) g[k].level = c11(w.level);
    }
    for (const [r, adj] of Object.entries(patch.hsl ?? {}) as [HslRange, Partial<HslAdjust>][]) {
      if (!HSL_RANGES.includes(r)) throw new CommandError(`Unknown colour range ${r}`);
      for (const k of ['h', 's', 'l'] as const) if (adj[k] !== undefined) g.hsl[r][k] = c11(adj[k]!);
    }
    for (const [ch, curve] of Object.entries(patch.curves ?? {}) as [keyof ColorGrade['curves'], Curve][]) g.curves[ch] = cleanCurve(curve);
    if (patch.lut !== undefined) {
      if (patch.lut && !p.luts[patch.lut.id]) throw new CommandError('That LUT is not in this project');
      g.lut = patch.lut ? { id: patch.lut.id, intensity: c01(patch.lut.intensity) } : null;
    }
  },
});

export type GradeSection = 'basic' | 'wheels' | 'hsl' | 'curves' | 'lut' | 'all';

/** Put one part of the grade (or all of it) back to neutral. */
export const resetGrade = (clipId: string, section: GradeSection = 'all'): Command => ({
  label: 'Reset colour',
  apply(p) {
    const { clip } = locateMedia(p, clipId);
    const n = neutralGrade(), g = clip.grade;
    if (section === 'all') { clip.grade = n; return; }
    if (section === 'basic') Object.assign(g, { exposure: 0, tint: 0, highlights: 0, shadows: 0 });
    if (section === 'wheels') Object.assign(g, { lift: n.lift, gamma: n.gamma, gain: n.gain });
    if (section === 'hsl') g.hsl = n.hsl;
    if (section === 'curves') g.curves = n.curves;
    if (section === 'lut') g.lut = null;
  },
});

export const setCrop = (clipId: string, crop: Partial<Crop>): Command => ({
  label: 'Crop',
  mergeKey: `crop:${clipId}`,
  apply(p) {
    const { clip } = locateMedia(p, clipId);
    if (p.assets[clip.assetId]?.kind === 'audio') throw new CommandError('Audio clips have no picture to crop');
    const c = { ...clip.crop, ...crop };
    for (const k of ['left', 'top', 'right', 'bottom'] as const) c[k] = Math.min(0.95, Math.max(0, c[k]));
    if (c.left + c.right > 0.95) c[crop.left !== undefined ? 'left' : 'right'] = 0.95 - c[crop.left !== undefined ? 'right' : 'left'];
    if (c.top + c.bottom > 0.95) c[crop.top !== undefined ? 'top' : 'bottom'] = 0.95 - c[crop.top !== undefined ? 'bottom' : 'top'];
    clip.crop = c;
  },
});

export const setMask = (clipId: string, mask: Partial<Mask>): Command => ({
  label: 'Change mask',
  mergeKey: `mask:${clipId}:${Object.keys(mask).join(',')}`,
  apply(p) {
    const { clip } = locateMedia(p, clipId);
    const m = { ...clip.mask, ...mask };
    if (!['none', 'rectangle', 'ellipse', 'linear', 'mirror'].includes(m.shape)) throw new CommandError('Unknown mask shape');
    m.x = Math.min(1, Math.max(-1, m.x));
    m.y = Math.min(1, Math.max(-1, m.y));
    m.width = Math.min(2, Math.max(0.01, m.width));
    m.height = Math.min(2, Math.max(0.01, m.height));
    m.rotation = Math.min(360, Math.max(-360, m.rotation));
    m.feather = c01(m.feather);
    clip.mask = m;
  },
});

export const setChroma = (clipId: string, chroma: Partial<ChromaKey>): Command => ({
  label: 'Chroma key',
  mergeKey: `chroma:${clipId}:${Object.keys(chroma).join(',')}`,
  apply(p) {
    const { clip } = locateMedia(p, clipId);
    const c = { ...clip.chroma, ...chroma };
    if (!HEX.test(c.color)) throw new CommandError('Pick a key colour');
    c.similarity = c01(c.similarity);
    c.smoothness = c01(c.smoothness);
    c.spill = c01(c.spill);
    clip.chroma = c;
  },
});

const BLENDS: BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'add', 'difference'];

export const setBlend = (clipId: string, blend: BlendMode): Command => ({
  label: 'Blend mode',
  apply(p) {
    if (!BLENDS.includes(blend)) throw new CommandError('Unknown blend mode');
    locateMedia(p, clipId).clip.blend = blend;
  },
});

// ---------------------------------------------------------------- speed curves, reverse, replace

/**
 * Apply a speed curve (null removes it and returns to the average constant speed). The clip keeps
 * showing the same source range, so its length changes and later clips ripple.
 */
export const setRamp = (clipId: string, points: SpeedPoint[] | null): Command => ({
  label: points ? 'Speed curve' : 'Remove speed curve',
  mergeKey: `ramp:${clipId}`,
  apply(p) {
    const { track, clip, index } = locateMedia(p, clipId);
    if (p.assets[clip.assetId]?.kind === 'image') throw new CommandError("Photos don't have a speed; change their length instead");
    const span = sourceSpan(clip);
    const ramp = points ? normalizeRamp(points) : null;
    const avg = ramp ? averageSpeed({ speed: 1, ramp }) : Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(averageSpeed(clip) * 100) / 100));
    const duration = Math.max(oneFrame(p), snap(p, span / avg));
    scaleClipKeys(clip, duration / clip.duration);
    const delta = duration - clip.duration;
    clip.ramp = ramp;
    if (!ramp) clip.speed = avg;
    clip.duration = duration;
    clip.fadeIn = Math.min(clip.fadeIn, duration);
    clip.fadeOut = Math.min(clip.fadeOut, duration);
    for (let i = index + 1; i < track.clips.length; i++) track.clips[i]!.start += delta;
    pruneTransitions(track);
  },
});

/** Play a clip backwards (or forwards again). It keeps the same source range and length. */
export const setReverse = (clipId: string, reverse: boolean): Command => ({
  label: reverse ? 'Reverse clip' : 'Play forwards',
  apply(p) {
    const { clip } = locateMedia(p, clipId);
    const asset = getAsset(p, clip.assetId);
    if (asset.kind === 'image') throw new CommandError("Photos can't be reversed");
    if (clip.reverse === reverse) return;
    if (reverse && (clip.stabilize > 0 || clip.removeBg)) throw new CommandError('Turn off stabilisation and background removal before reversing');
    // `in` is measured from the start of whichever direction the media plays in.
    clip.in = Math.max(0, asset.media.durationUs - clip.in - sourceSpan(clip));
    clip.reverse = reverse;
  },
});

/**
 * Swap the media a clip shows, keeping its place, length (shortened if the new media is shorter)
 * and all its settings. Starts from the beginning of the new media.
 */
export const replaceClipMedia = (clipId: string, assetId: string): Command => ({
  label: 'Replace clip',
  apply(p) {
    const { track, clip, index } = locateMedia(p, clipId);
    const asset = getAsset(p, assetId);
    if (trackKindFor(asset) !== track.kind) throw new CommandError(`${asset.kind === 'audio' ? 'Audio' : 'Visual'} media can't replace a clip on a ${track.kind} track`);
    clip.assetId = assetId;
    clip.in = 0;
    if (asset.kind === 'image') { clip.speed = 1; clip.ramp = null; clip.reverse = false; }
    const max = maxSourceDuration(clip as Clip, asset as Asset);
    if (clip.duration > max) clip.duration = Math.max(oneFrame(p), max);
    void index;
    pruneTransitions(track);
  },
});

// ---------------------------------------------------------------- markers and LUTs

export const addMarker = (at: Micros, id: string = newId('marker'), label = ''): Command => ({
  label: 'Add marker',
  apply(p) {
    const t = snap(p, at);
    if (p.markers.some((m) => m.t === t)) throw new CommandError('There is already a marker here');
    p.markers.push({ id, t, label, color: 'blue' });
    p.markers.sort((a, b) => a.t - b.t);
  },
});

export const updateMarker = (id: string, patch: Partial<Omit<Marker, 'id'>>): Command => ({
  label: 'Edit marker',
  mergeKey: `marker:${id}`,
  apply(p) {
    const m = p.markers.find((x) => x.id === id);
    if (!m) throw new CommandError('That marker no longer exists');
    if (patch.t !== undefined) m.t = snap(p, patch.t);
    if (patch.label !== undefined) m.label = patch.label.slice(0, 80);
    if (patch.color !== undefined) m.color = patch.color;
    p.markers.sort((a, b) => a.t - b.t);
  },
});

export const removeMarker = (id: string): Command => ({
  label: 'Remove marker',
  apply(p) {
    if (!p.markers.some((m) => m.id === id)) throw new CommandError('That marker no longer exists');
    p.markers = p.markers.filter((m) => m.id !== id);
  },
});

export const addLut = (lut: LutRef): Command => ({
  label: 'Import LUT',
  apply(p) { p.luts[lut.id] = lut; },
});

/** Remove a LUT from the project; clips using it go back to no LUT. */
export const removeLut = (lutId: string): Command => ({
  label: 'Remove LUT',
  apply(p) {
    delete p.luts[lutId];
    for (const t of [...p.tracks, ...Object.values(p.compounds).flatMap((g) => g.tracks)]) for (const c of t.clips) if (isMedia(c as Clip) && (c as Draft<MediaClip>).grade.lut?.id === lutId) (c as Draft<MediaClip>).grade.lut = null;
  },
});

// ---------------------------------------------------------------- captions

const getCaptionTrack = (p: D, trackId: string): DTrack => {
  const t = getTrack(p, trackId);
  if (t.kind !== 'caption') throw new CommandError('This only works on caption tracks');
  return t;
};

/** A caption track to add to: the given one, else the first, else a new one. */
function captionTrackFor(p: D, trackId: string | undefined, newTrackId: string): DTrack {
  if (trackId) return getCaptionTrack(p, trackId);
  const existing = p.tracks.find((t) => t.kind === 'caption');
  if (existing) return existing;
  addTrack('caption', newTrackId).apply(p);
  return getCaptionTrack(p, newTrackId);
}

const captionClip = (p: D, id: string, start: Micros, duration: Micros, content: string): TextClip => {
  const t = captionTemplate('clean');
  return {
    type: 'text', id, start, duration, transform: identityTransform(),
    // The track's caption style is what's drawn; the clip keeps a copy so it stays readable if moved off the track.
    text: { content, style: structuredClone(t.style), animIn: { type: 'none', duration: 0 }, animOut: { type: 'none', duration: 0 } },
  };
};

/**
 * Put subtitle cues on a new caption track. Times snap to frames; cues that would overlap after
 * snapping are trimmed so each caption ends where the next one starts.
 */
export const importCaptions = (cues: Cue[], opts: { newTrackId?: string; ids?: string[]; name?: string; template?: string } = {}): Command => ({
  label: 'Import subtitles',
  apply(p) {
    if (!cues.length) throw new CommandError('There are no subtitles to import');
    const id = opts.newTrackId ?? newId('track');
    addTrack('caption', id).apply(p);
    const track = getCaptionTrack(p, id);
    if (opts.name) track.name = opts.name;
    if (opts.template) track.caption = captionStyleFrom(opts.template);
    const snapped = sequentialCues(cues.map((c) => ({ ...c, start: snap(p, c.start), end: snap(p, c.end) })));
    snapped.forEach((c, i) => {
      const duration = Math.max(oneFrame(p), c.end - c.start);
      const next = snapped[i + 1];
      if (next && c.start + duration > next.start) return; // only possible for sub-frame cues; drop them
      track.clips.push(captionClip(p, opts.ids?.[i] ?? newId('clip'), c.start, duration, c.text));
    });
    if (!track.clips.length) throw new CommandError('These subtitles are too short to place on the timeline');
  },
});

/** Add one caption at `at`, shortened so it ends before the next caption. */
export const addCaption = (at: Micros, content: string, opts: { trackId?: string; clipId?: string; newTrackId?: string } = {}): Command => ({
  label: 'Add caption',
  apply(p) {
    const track = captionTrackFor(p, opts.trackId, opts.newTrackId ?? newId('track'));
    const start = snap(p, at);
    if (track.clips.some((c) => start >= c.start && start < clipEnd(c))) throw new CommandError('There is already a caption here. Move the playhead to a gap.');
    const next = track.clips.find((c) => c.start > start);
    const duration = Math.min(snap(p, CAPTION_DEFAULT_US), next ? next.start - start : Infinity);
    if (duration < oneFrame(p)) throw new CommandError('There is no room for a caption here');
    track.clips.push(captionClip(p, opts.clipId ?? newId('clip'), start, duration, content));
    sortClips(track);
  },
});

/** Change a caption track's look, or switch it to a template. */
export const setCaptionStyle = (trackId: string, patch: { template?: string; style?: Partial<CaptionStyle['style']>; y?: number; anim?: CaptionStyle['anim']; highlight?: string | null }): Command => ({
  label: patch.template ? 'Apply caption template' : 'Change caption style',
  mergeKey: patch.template ? undefined : `caption:${trackId}:${Object.keys(patch).join(',')}:${Object.keys(patch.style ?? {}).join(',')}`,
  apply(p) {
    const track = getCaptionTrack(p, trackId);
    if (patch.template) track.caption = captionStyleFrom(patch.template);
    const cap = track.caption ??= captionStyleFrom('clean');
    if (patch.style) Object.assign(cap.style, patch.style);
    if (patch.y !== undefined) cap.y = Math.min(0.48, Math.max(-0.48, patch.y));
    if (patch.anim) cap.anim = patch.anim;
    if (patch.highlight !== undefined) cap.highlight = patch.highlight;
  },
});

/** Split each word's text on spaces so every whitespace-separated token has a time (shares the word's span). */
function tokensOf(words: CaptionCue['words']): Array<{ text: string; start: Micros; end: Micros }> {
  return words.flatMap((w) => {
    const parts = w.text.split(/\s+/).filter(Boolean);
    const step = (w.end - w.start) / Math.max(1, parts.length);
    return parts.map((text, i) => ({ text, start: Math.round(w.start + i * step), end: Math.round(w.start + (i + 1) * step) }));
  });
}

/**
 * Put recognised speech on a new caption track: one caption per cue, each keeping its words'
 * timings so the spoken word can be highlighted. Cues are in timeline µs.
 */
export const addAutoCaptions = (cues: CaptionCue[], opts: { newTrackId?: string; ids?: string[]; name?: string; template?: string; highlight?: string | null } = {}): Command => ({
  label: 'Auto captions',
  apply(p) {
    if (!cues.length) throw new CommandError('No speech was recognised');
    const id = opts.newTrackId ?? newId('track');
    addTrack('caption', id).apply(p);
    const track = getCaptionTrack(p, id);
    track.name = opts.name ?? 'Auto captions';
    if (opts.template) track.caption = captionStyleFrom(opts.template);
    if (opts.highlight !== undefined) track.caption!.highlight = opts.highlight;
    const timed = cues.map((c) => ({ ...c, start: snap(p, c.start), end: snap(p, c.end) }));
    timed.forEach((c, i) => {
      const next = timed[i + 1];
      const end = Math.min(next ? next.start : Infinity, Math.max(c.end, c.start + oneFrame(p)));
      if (end - c.start < oneFrame(p)) return;
      const tokens = tokensOf(c.words);
      const clip = captionClip(p, opts.ids?.[i] ?? newId('clip'), c.start, end - c.start, tokens.map((t) => t.text).join(' ') || c.text);
      if (tokens.length) clip.text.words = tokens.map((t) => ({ start: Math.max(0, t.start - c.start), end: Math.max(0, t.end - c.start) }));
      track.clips.push(clip);
    });
    if (!track.clips.length) throw new CommandError('The recognised speech is too short to place on the timeline');
  },
});

/**
 * A translated copy of a caption track: same timing and look, new text (one entry per caption, in
 * order). Word highlighting doesn't carry over (the words differ).
 */
export const addTranslatedTrack = (sourceTrackId: string, texts: string[], opts: { newTrackId?: string; ids?: string[]; name?: string } = {}): Command => ({
  label: 'Translate captions',
  apply(p) {
    const src = getCaptionTrack(p, sourceTrackId);
    if (texts.length !== src.clips.length) throw new CommandError('The translation does not match the captions');
    const id = opts.newTrackId ?? newId('track');
    addTrack('caption', id).apply(p);
    const track = getCaptionTrack(p, id);
    track.name = opts.name ?? `${src.name} (translated)`;
    track.caption = structuredClone(isDraft(src.caption) ? current(src.caption) : src.caption) ?? captionStyleFrom('clean');
    track.caption.highlight = null;
    // Sit just above the original so both languages can show together.
    track.caption.y = Math.max(-0.48, track.caption.y - 0.1);
    src.clips.forEach((c, i) => {
      track.clips.push(captionClip(p, opts.ids?.[i] ?? newId('clip'), c.start, c.duration, texts[i]!.trim() || (c as Draft<TextClip>).text.content));
    });
  },
});

/** Set a clip's start and end at once (the subtitle list edits timing this way). */
export const setClipTiming = (clipId: string, start: Micros, end: Micros): Command => ({
  label: 'Change caption timing',
  mergeKey: `timing:${clipId}`,
  apply(p) {
    const { track, clip } = locate(p, clipId);
    if (!isText(clip as Clip)) throw new CommandError('Only text and caption timing can be typed in');
    const s0 = snap(p, start), e0 = snap(p, end);
    if (e0 - s0 < oneFrame(p)) throw new CommandError('A caption must end after it starts');
    const delta = s0 - clip.start;
    clip.start = s0;
    clip.duration = e0 - s0;
    if (delta) shiftClipKeys(clip, -delta);
    sortClips(track);
    assertNoOverlap(track);
  },
});

// ---------------------------------------------------------------- motion & effects

/** Change a clip's animation presets or motion blur. */
export const setMotion = (clipId: string, patch: { in?: Partial<ClipMotion['in']>; out?: Partial<ClipMotion['out']>; loop?: Partial<ClipMotion['loop']>; motionBlur?: number }): Command => ({
  label: patch.motionBlur !== undefined ? 'Change motion blur' : 'Change animation',
  mergeKey: `motion:${clipId}:${Object.keys(patch).join(',')}`,
  apply(p) {
    const { clip } = locate(p, clipId);
    const m = clip.motion ??= noMotion();
    const dur = (v: number | undefined) => (v === undefined ? undefined : Math.min(clip.duration, Math.max(oneFrame(p), snap(p, v))));
    if (patch.in) Object.assign(m.in, { ...patch.in, ...(patch.in.duration !== undefined ? { duration: dur(patch.in.duration) } : {}) });
    if (patch.out) Object.assign(m.out, { ...patch.out, ...(patch.out.duration !== undefined ? { duration: dur(patch.out.duration) } : {}) });
    if (patch.loop) Object.assign(m.loop, { ...patch.loop, ...(patch.loop.speed !== undefined ? { speed: Math.min(4, Math.max(0.25, patch.loop.speed)) } : {}) });
    if (patch.motionBlur !== undefined) m.motionBlur = c01(patch.motionBlur);
  },
});

const FX_DEFAULTS: Record<FxType, { amount: number; speed: number }> = {
  rgbSplit: { amount: 0.5, speed: 0.5 }, glitch: { amount: 0.6, speed: 0.5 }, vhs: { amount: 0.7, speed: 0.4 }, grain: { amount: 0.4, speed: 0.5 },
  bars: { amount: 1, speed: 0 }, lightLeak: { amount: 0.6, speed: 0.3 }, flare: { amount: 0.6, speed: 0.3 }, flash: { amount: 0.8, speed: 0.4 },
  shake: { amount: 0.4, speed: 0.6 }, zoomPulse: { amount: 0.5, speed: 0.5 },
};
const MAX_FX = 16;

const visualMedia = (p: D, clipId: string) => {
  const r = locateMedia(p, clipId);
  if (getAsset(p, r.clip.assetId).kind === 'audio' || r.track.kind === 'audio') throw new CommandError('Effects need a video or image clip');
  return r.clip;
};

export const addFx = (clipId: string, type: FxType, id: string = newId('fx')): Command => ({
  label: 'Add effect',
  apply(p) {
    const clip = visualMedia(p, clipId);
    if (clip.fx.length >= MAX_FX) throw new CommandError(`A clip can have up to ${MAX_FX} effects`);
    clip.fx.push({ id, type, ...FX_DEFAULTS[type] });
  },
});

export const updateFx = (clipId: string, fxId: string, patch: { amount?: number; speed?: number }): Command => ({
  label: 'Change effect',
  mergeKey: `fx:${clipId}:${fxId}:${Object.keys(patch).join(',')}`,
  apply(p) {
    const f = visualMedia(p, clipId).fx.find((x) => x.id === fxId);
    if (!f) throw new CommandError('That effect is no longer on the clip');
    if (patch.amount !== undefined) f.amount = c01(patch.amount);
    if (patch.speed !== undefined) f.speed = c01(patch.speed);
  },
});

/** Move an effect earlier (−1) or later (+1) in the stack. */
export const moveFx = (clipId: string, fxId: string, dir: -1 | 1): Command => ({
  label: 'Reorder effects',
  apply(p) {
    const fx = visualMedia(p, clipId).fx;
    const i = fx.findIndex((x) => x.id === fxId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= fx.length) throw new CommandError("That effect can't move further");
    [fx[i], fx[j]] = [fx[j]!, fx[i]!];
  },
});

export const removeFx = (clipId: string, fxId: string): Command => ({
  label: 'Remove effect',
  apply(p) {
    const clip = visualMedia(p, clipId);
    const before = clip.fx.length;
    clip.fx = clip.fx.filter((x) => x.id !== fxId);
    if (clip.fx.length === before) throw new CommandError('That effect is no longer on the clip');
  },
});

// ---------------------------------------------------------------- audio processing

const audible = (p: D, clipId: string) => {
  const r = locateMedia(p, clipId);
  if (!getAsset(p, r.clip.assetId).media.hasAudio) throw new CommandError('This clip has no sound');
  return r.clip;
};

export const setDenoise = (clipId: string, amount: number): Command => ({
  label: 'Change noise reduction',
  mergeKey: `denoise:${clipId}`,
  apply(p) { audible(p, clipId).denoise = Math.round(c01(amount) * 10) / 10; },
});

export const setVoice = (clipId: string, voice: VoiceEffect): Command => ({
  label: 'Change voice effect',
  apply(p) { audible(p, clipId).voice = voice; },
});

/** Voice clean-up preset (rumble/hiss filters, light noise reduction, presence, compression). */
export const setEnhance = (clipId: string, on: boolean): Command => ({
  label: on ? 'Enhance voice' : 'Turn off voice enhance',
  apply(p) { audible(p, clipId).enhance = on; },
});

// ---------------------------------------------------------------- video processing

const processable = (p: D, clipId: string) => {
  const r = locateMedia(p, clipId);
  if (getAsset(p, r.clip.assetId).kind !== 'video') throw new CommandError('Only video clips can be stabilised or cut out');
  if (r.clip.reverse) throw new CommandError('Play the clip forwards first (reversed clips can’t be processed)');
  return r.clip;
};

/** Stabilisation smoothing: 0 = off, else 0.1–1 (rounded to tenths; each value is its own prepared file). */
export const setStabilize = (clipId: string, amount: number): Command => ({
  label: amount > 0 ? 'Stabilise clip' : 'Turn off stabilisation',
  apply(p) {
    const clip = processable(p, clipId);
    clip.stabilize = amount <= 0 ? 0 : Math.max(0.1, Math.round(c01(amount) * 10) / 10);
  },
});

/** Cut the person out of a video clip (the background becomes transparent). */
export const setRemoveBg = (clipId: string, on: boolean): Command => ({
  label: on ? 'Remove background' : 'Restore background',
  apply(p) { processable(p, clipId).removeBg = on; },
});

/**
 * Smart reframe: scale the clip to fill the canvas and keyframe its position to follow the subject.
 * Replaces any position keyframes the clip had.
 */
export const applyReframe = (clipId: string, r: ReframeResult): Command => ({
  label: 'Smart reframe',
  apply(p) {
    const { clip } = locateMedia(p, clipId);
    if (!r.x.length || !r.y.length) throw new CommandError('No subject was found to follow');
    clip.transform.scale.value = Math.min(PROP_LIMITS.scale[1], r.scale);
    dropKeys(clip.transform.scale);
    const keep = (k: ReframeResult['x']) => k.filter((kf) => kf.t >= 0 && kf.t <= clip.duration).map((kf) => ({ ...kf }));
    const xs = keep(r.x), ys = keep(r.y);
    clip.transform.x.value = xs[0]?.value ?? 0;
    clip.transform.y.value = ys[0]?.value ?? 0;
    clip.transform.x.keyframes = xs.length > 1 ? xs : undefined;
    clip.transform.y.keyframes = ys.length > 1 ? ys : undefined;
    if (!clip.transform.x.keyframes) dropKeys(clip.transform.x);
    if (!clip.transform.y.keyframes) dropKeys(clip.transform.y);
  },
});

/**
 * Motion tracking: keyframe a clip's position along a tracked path (timeline µs, canvas pixels
 * from the centre). Points are thinned to one every `everyUs`. Replaces position keyframes.
 */
export const applyTrackedPath = (clipId: string, points: Array<{ t: Micros; x: number; y: number }>, everyUs: Micros = 100_000): Command => ({
  label: 'Track motion',
  apply(p) {
    const { clip } = locate(p, clipId);
    const inside = points.filter((q) => q.t >= clip.start && q.t <= clipEnd(clip));
    if (inside.length < 2) throw new CommandError('The tracked path does not overlap this clip');
    const xs: Keyframe[] = [], ys: Keyframe[] = [];
    let last = -Infinity;
    inside.forEach((q, i) => {
      const rel = snap(p, q.t - clip.start);
      if (rel - last < everyUs && i !== inside.length - 1) return;
      if (rel === last) return;
      last = rel;
      xs.push({ t: rel, value: Math.round(q.x) || 0, easing: 'linear' });
      ys.push({ t: rel, value: Math.round(q.y) || 0, easing: 'linear' });
    });
    clip.transform.x.value = xs[0]!.value;
    clip.transform.y.value = ys[0]!.value;
    clip.transform.x.keyframes = xs;
    clip.transform.y.keyframes = ys;
  },
});

// ---------------------------------------------------------------- detection tools

/** Timeline time where forward source time `x` plays in a clip (no speed curve). */
function timelineAt(p: D, clip: Draft<MediaClip>, x: Micros): Micros {
  return timelineTimeOf(clip as MediaClip, getAsset(p, clip.assetId) as Asset, x);
}

const noCurve = (clip: Draft<MediaClip>) => {
  if (clip.ramp) throw new CommandError('Turn off the speed curve first (Speed tab), then try again');
};

/** Split a clip at the given forward source times (scene cuts). */
export const splitAtSourceTimes = (clipId: string, sourceTimes: Micros[], ids?: string[]): Command => ({
  label: 'Split at scene changes',
  apply(p) {
    const { track, clip } = locateMedia(p, clipId);
    noCurve(clip);
    const min = oneFrame(p);
    const cuts = [...new Set(sourceTimes.map((x) => snap(p, timelineAt(p, clip, x))))]
      .filter((t) => t - clip.start >= min && clipEnd(clip) - t >= min).sort((a, b) => b - a);
    if (!cuts.length) throw new CommandError('No scene changes were found inside this clip');
    // Right to left, so the original clip keeps its id and each cut lands in the current piece.
    const index = track.clips.findIndex((c) => c.id === clipId);
    cuts.forEach((t, i) => splitOne(p, track, index, t, ids?.[i] ?? newId('clip')));
  },
});

/**
 * Remove stretches of a clip given in forward source time (silences), closing each gap so later
 * clips on the track move left. `padUs` of sound is kept on each side of a removed stretch.
 */
export const removeSourceRanges = (clipId: string, ranges: Array<{ start: Micros; end: Micros }>, padUs = 0): Command => ({
  label: 'Remove silences',
  apply(p) {
    const { track, clip } = locateMedia(p, clipId);
    noCurve(clip);
    const min = oneFrame(p);
    const s0 = clip.start, s1 = clipEnd(clip);
    const cuts = ranges
      .map((r) => {
        const x = timelineAt(p, clip, r.start), y = timelineAt(p, clip, r.end);
        const a = Math.min(x, y), b = Math.max(x, y);
        // Padding keeps breathing room next to speech; a silence at the clip's edge has none to keep.
        return { a: snap(p, a <= s0 ? s0 : Math.max(s0, a + padUs)), b: snap(p, b >= s1 ? s1 : Math.min(s1, b - padUs)) };
      })
      .filter((r) => r.b - r.a >= min)
      .sort((x, y) => y.a - x.a);
    if (!cuts.length) throw new CommandError('No silences long enough to remove were found in this clip');
    if (cuts.reduce((sum, r) => sum + r.b - r.a, 0) > clip.duration - min) throw new CommandError('That would remove the whole clip. Lower the silence threshold.');
    for (const r of cuts) {
      // Isolate [a, b] as its own piece, delete it, and pull everything after it left.
      let i = track.clips.findIndex((c) => r.a >= c.start && r.a < clipEnd(c));
      if (i < 0) continue;
      if (r.a - track.clips[i]!.start >= min) { splitOne(p, track, i, r.a, newId('clip')); i++; }
      const piece = track.clips[i]!;
      if (clipEnd(piece) - r.b >= min) splitOne(p, track, i, r.b, newId('clip'));
      const removed = track.clips[i]!.duration;
      track.clips.splice(i, 1);
      for (let j = i; j < track.clips.length; j++) track.clips[j]!.start -= removed;
    }
    pruneTransitions(track);
  },
});

/** Add several markers at once (beat detection), skipping times that already have one. */
export const addMarkers = (times: Micros[], label = 'Beat', color: Marker['color'] = 'gold'): Command => ({
  label: 'Add beat markers',
  apply(p) {
    const have = new Set(p.markers.map((m) => m.t));
    let added = 0;
    for (const t of times) {
      const at = snap(p, t);
      if (have.has(at)) continue;
      have.add(at);
      p.markers.push({ id: newId('marker'), t: at, label, color });
      added++;
    }
    if (!added) throw new CommandError('No new beats to mark');
    p.markers.sort((a, b) => a.t - b.t);
  },
});

// ---------------------------------------------------------------- library items

/**
 * Place an asset at `at` without moving anything: on the first track of the right kind above the
 * main video track (or any audio track) with room, else on a new track. Used for stickers and
 * sound effects.
 */
export const placeAsset = (assetId: string, at: Micros, opts: { clipId?: string; newTrackId?: string; duration?: Micros; scale?: number; motion?: Partial<ClipMotion> } = {}): Command => ({
  label: 'Add to timeline',
  apply(p) {
    const asset = getAsset(p, assetId);
    const kind = trackKindFor(asset);
    const start = snap(p, at);
    const duration = Math.min(naturalDuration(p, asset), opts.duration !== undefined ? Math.max(oneFrame(p), snap(p, opts.duration)) : Infinity);
    const mainVideo = p.tracks.findIndex((t) => t.kind === 'video');
    const candidates = p.tracks.filter((t, i) => t.kind === kind && (kind === 'audio' || i > mainVideo));
    let track: DTrack | undefined = (kind === 'video' ? [...candidates].reverse() : candidates).find((t) => !overlaps(t, start, start + duration));
    if (!track) {
      const id = opts.newTrackId ?? newId('track');
      addTrack(kind, id).apply(p);
      track = getTrack(p, id);
    }
    const transform = identityTransform();
    if (opts.scale) transform.scale.value = opts.scale;
    const clip: MediaClip = {
      type: 'media', id: opts.clipId ?? newId('clip'), assetId, start, duration, in: 0, volume: 1, fadeIn: 0, fadeOut: 0, speed: 1, muted: false,
      transform, effects: neutralEffects(), ...mediaClipDefaults(),
    };
    if (opts.motion) clip.motion = { ...noMotion(), ...structuredClone(opts.motion) };
    track.clips.push(clip);
    sortClips(track);
  },
});

// ---------------------------------------------------------------- compound clips

/**
 * Group clips into one compound clip. The clips keep their tracks (as tracks inside the group) and
 * their timing; the group sits where they were, on the top track they came from (or a new track
 * above it if that spot is taken).
 */
export const groupClips = (clipIds: string[], opts: { compoundId?: string; clipId?: string; trackIds?: string[] } = {}): Command => ({
  label: 'Make compound clip',
  apply(p) {
    const picked = [...new Set(clipIds)].map((id) => locate(p, id));
    if (picked.length < 2) throw new CommandError('Select two or more clips to group');
    if (picked.some((r) => r.track.kind === 'caption')) throw new CommandError('Captions stay on their caption track: leave them out of the group');
    const from = Math.min(...picked.map((r) => r.clip.start));
    const to = Math.max(...picked.map((r) => clipEnd(r.clip)));
    const ids = new Set(picked.map((r) => r.clip.id));
    const sources = p.tracks.filter((t) => t.clips.some((c) => ids.has(c.id)));
    const compoundId = opts.compoundId ?? newId('group');
    let n = 0;
    const tracks = sources.map((t, i) => ({
      id: opts.trackIds?.[i] ?? newId('track'), kind: t.kind, name: t.name, muted: t.muted, hidden: t.hidden,
      clips: t.clips.filter((c) => ids.has(c.id)).map((c) => {
        const copy = structuredClone(isDraft(c) ? current(c) : c) as Clip;
        copy.start -= from;
        return copy;
      }),
    }));
    for (const t of tracks) { pruneTransitions(t as DTrack); n += t.clips.length; }
    for (const t of sources) { t.clips = t.clips.filter((c) => !ids.has(c.id)); pruneTransitions(t); }
    const number = Object.keys(p.compounds).length + 1;
    p.compounds[compoundId] = { id: compoundId, name: `Compound ${number}`, duration: to - from, tracks: tracks as Track[] };

    const visual = sources.filter((t) => t.kind === 'video');
    let home: DTrack = visual.length ? visual[visual.length - 1]! : sources[0]!;
    if (overlaps(home, from, to)) {
      const id = opts.trackIds?.[sources.length] ?? newId('track');
      const kind = home.kind;
      const count = p.tracks.filter((t) => t.kind === kind).length + 1;
      const fresh = { id, kind, name: `${TRACK_NAMES[kind]} ${count}`, clips: [], muted: false, hidden: false } as DTrack;
      p.tracks.splice(p.tracks.indexOf(home) + 1, 0, fresh);
      home = fresh;
    }
    home.clips.push({ type: 'compound', id: opts.clipId ?? newId('clip'), compoundId, start: from, duration: to - from, in: 0, volume: 1, muted: false, transform: identityTransform() } as DClip);
    sortClips(home);
    void n;
  },
});

/** A transform that can be folded into the clips inside without changing the picture. */
function bakeable(tr: Transform): boolean {
  return Object.values(tr).every((a) => !a.keyframes?.length) && tr.rotation.value === 0;
}

/**
 * Put a compound clip's clips back on the timeline, cut to the part of the group that was used.
 * The group's position, scale, opacity and volume are folded into the clips.
 */
export const ungroupClip = (clipId: string, opts: { trackIds?: string[]; splitIds?: string[] } = {}): Command => ({
  label: 'Ungroup compound clip',
  apply(p) {
    const { track, clip, index } = locate(p, clipId);
    if (clip.type !== 'compound') throw new CommandError('Select a compound clip to ungroup');
    const c = clip as Draft<CompoundClip>;
    const g = p.compounds[c.compoundId];
    if (!g) throw new CommandError('This compound clip is damaged');
    if (!bakeable(c.transform as Transform) || c.motion) throw new CommandError('Remove the compound clip\'s rotation, keyframes and animation before ungrouping it');
    const o = { x: c.transform.x.value, y: c.transform.y.value, s: c.transform.scale.value, a: c.transform.opacity.value };
    const shift = c.start - c.in, from = c.in, to = c.in + c.duration;
    track.clips.splice(index, 1);
    let splits = 0, made = 0;
    // A group used more than once (duplicated) would hand out the same clip ids twice: rename clashes.
    const idsIn = (tracks: readonly DTrack[]) => tracks.flatMap((t) => t.clips.map((x) => x.id));
    const stillUsed = allClips(p as Project).some((x) => x.type === 'compound' && x.compoundId === g.id);
    const taken = new Set([...idsIn(p.tracks), ...Object.values(p.compounds).filter((h) => stillUsed || h.id !== g.id).flatMap((h) => idsIn(h.tracks))]);
    const kindTracks = (kind: TrackKind) => p.tracks.filter((t) => t.kind === kind);
    let usedHome = false;
    for (const inner of g.tracks) {
      // Cut the inner track to the window the group used.
      const work = structuredClone(isDraft(inner) ? current(inner) : inner) as DTrack;
      for (const edge of [from, to]) {
        const i = work.clips.findIndex((x) => edge > x.start && edge < clipEnd(x));
        if (i >= 0) splitOne(p, work, i, edge, opts.splitIds?.[splits++] ?? newId('clip'));
      }
      const kept = work.clips.filter((x) => x.start >= from && clipEnd(x) <= to);
      if (!kept.length) continue;
      for (const x of kept) {
        if (taken.has(x.id)) x.id = opts.splitIds?.[splits++] ?? newId('clip');
        taken.add(x.id);
        x.start += shift;
        const tr = x.transform;
        for (const [prop, f] of [['x', (v: number) => o.x + o.s * v], ['y', (v: number) => o.y + o.s * v], ['scale', (v: number) => o.s * v], ['opacity', (v: number) => o.a * v]] as const) {
          tr[prop].value = f(tr[prop].value);
          for (const k of tr[prop].keyframes ?? []) k.value = f(k.value);
        }
        if (x.type !== 'text' && c.volume !== 1) {
          const m = x as Draft<MediaClip> | Draft<CompoundClip>;
          m.volume *= c.volume;
          for (const k of (m as Draft<MediaClip>).volumeKeys ?? []) k.value *= c.volume;
        }
        if (c.muted && x.type !== 'text') (x as Draft<MediaClip>).muted = true;
      }
      let target: DTrack;
      if (!usedHome && inner.kind === track.kind && !kept.some((x) => overlaps(track, x.start, clipEnd(x)))) { target = track; usedHome = true; }
      else {
        const id = opts.trackIds?.[made++] ?? newId('track');
        target = { id, kind: inner.kind, name: `${TRACK_NAMES[inner.kind]} ${kindTracks(inner.kind).length + 1}`, clips: [], muted: inner.muted, hidden: inner.hidden } as DTrack;
        const same = kindTracks(inner.kind);
        const at = inner.kind === track.kind ? p.tracks.indexOf(track) + 1 : same.length ? p.tracks.indexOf(same[same.length - 1]!) + 1 : p.tracks.length;
        p.tracks.splice(at, 0, target);
      }
      target.clips.push(...kept);
      sortClips(target);
      pruneTransitions(target);
      assertNoOverlap(target);
    }
    pruneCompounds(p);
  },
});

/** Forget groups no clip uses any more. */
function pruneCompounds(p: D) {
  const used = new Set<string>();
  const walk = (tracks: readonly DTrack[]) => {
    for (const t of tracks) for (const c of t.clips) if (c.type === 'compound' && !used.has((c as Draft<CompoundClip>).compoundId)) {
      const id = (c as Draft<CompoundClip>).compoundId;
      used.add(id);
      if (p.compounds[id]) walk(p.compounds[id].tracks);
    }
  };
  walk(p.tracks);
  for (const id of Object.keys(p.compounds)) if (!used.has(id)) delete p.compounds[id];
}

export const renameCompound = (compoundId: string, name: string): Command => ({
  label: 'Rename compound clip',
  mergeKey: `rename-group:${compoundId}`,
  apply(p) {
    const g = p.compounds[compoundId];
    if (!g) throw new CommandError('Compound clip not found');
    g.name = name.trim().slice(0, 80) || g.name;
  },
});
