/**
 * Audio rules shared by live playback and export, so both produce the same sound:
 * which file a clip plays (tempo-stretched for speed changes) and its fade automation.
 */
import { valueAt } from '../core/animation';
import type { MediaClip } from '../core/model';
import { fadeGain } from '../core/timeline';
import { assetUrl, plainAudio, type AudioTreatment } from '../shared/ipc';

/** URL of prepared audio for an asset and treatment (speed, reverse, noise reduction, voice), if ready. */
export type TempoResolver = (assetId: string, treatment: AudioTreatment) => string | undefined;

export const treatmentOf = (clip: MediaClip): AudioTreatment => ({
  speed: clip.speed, reverse: clip.reverse, denoise: Math.round((clip.denoise ?? 0) * 10) / 10, voice: clip.voice ?? 'none', enhance: clip.enhance ?? false,
});

/** Volume automation is applied as linear ramps between samples this far apart. */
const VOLUME_STEP_S = 0.02;

export interface ClipAudioSource {
  url: string;
  /** Where the clip starts within that file, in seconds. */
  inSec: number;
}

/** The file and offset a clip's audio plays from; null while tempo audio is still being prepared. */
export function clipAudioSource(clip: MediaClip, tempo: TempoResolver): ClipAudioSource | null {
  // A reversed clip's `in` is measured in the reversed media, which is what the prepared file holds.
  const t = treatmentOf(clip);
  if (plainAudio(t)) return { url: assetUrl(clip.assetId, 'original'), inSec: clip.in / 1e6 };
  const url = tempo(clip.assetId, t);
  return url ? { url, inSec: clip.in / clip.speed / 1e6 } : null;
}

/**
 * Schedule a clip's fade-in/out on a gain param. `offsetUs` is how far into the clip playback
 * starts; `at(clipRelativeSec)` converts clip time to context time.
 */
export function scheduleFades(gain: AudioParam, clip: MediaClip, offsetUs: number, at: (clipSec: number) => number): void {
  const durSec = clip.duration / 1e6;
  const offSec = offsetUs / 1e6;
  gain.setValueAtTime(fadeGain(clip, offsetUs), at(offSec));
  if (clip.fadeIn > 0 && offsetUs < clip.fadeIn) gain.linearRampToValueAtTime(1, at(clip.fadeIn / 1e6));
  if (clip.fadeOut > 0) {
    const fadeStart = durSec - clip.fadeOut / 1e6;
    if (fadeStart > offSec) gain.setValueAtTime(1, at(fadeStart));
    gain.linearRampToValueAtTime(0, at(durSec));
  }
}

/**
 * Set a clip's volume on a gain param: constant, or following its volume keyframes from `offsetUs`
 * to the clip end. Preview and export call this with the same clip, so they sound the same.
 */
export function scheduleVolume(gain: AudioParam, clip: MediaClip, offsetUs: number, at: (clipSec: number) => number): void {
  const keys = clip.volumeKeys;
  if (!keys?.length) { gain.setValueAtTime(clip.volume, at(offsetUs / 1e6)); return; }
  const anim = { value: clip.volume, keyframes: keys };
  const from = offsetUs / 1e6, to = clip.duration / 1e6;
  gain.setValueAtTime(valueAt(anim, offsetUs), at(from));
  const steps = Math.ceil((to - from) / VOLUME_STEP_S);
  for (let i = 1; i <= steps; i++) {
    const t = Math.min(to, from + i * VOLUME_STEP_S);
    gain.linearRampToValueAtTime(valueAt(anim, Math.round(t * 1e6)), at(t));
  }
}
