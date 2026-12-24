/**
 * Opens media through the ffmedia:// protocol (range-streamed, never fully loaded into memory)
 * and caches one demuxer per asset + variant.
 */
import { ALL_FORMATS, AudioBufferSink, Input, UrlSource, VideoSampleSink, type InputAudioTrack, type InputVideoTrack } from 'mediabunny';
import { assetUrl } from '../shared/ipc';

/** `fx-<key>`: a prepared stabilised / background-removed copy (see clipProcessKey). */
export type Variant = 'original' | 'proxy' | 'reverse' | `fx-${string}`;

/** Prepared files with a cut-out hold colour on the left half and the matte on the right. */
export const isPacked = (v: Variant) => v.startsWith('fx-') && v.endsWith('m');

/**
 * Which file to decode for a layer. Reversed clips use the prepared backwards file once it exists
 * (its time runs from the original's last frame).
 */
export type VariantResolver = (assetId: string, reverse: boolean, process?: string) => Variant;

/** Time to request from the chosen file for a layer whose forward source time is `forwardUs`. */
export function variantTime(variant: Variant, forwardUs: number, durationUs: number, frameUs: number): number {
  return variant === 'reverse' ? Math.max(0, durationUs - frameUs - forwardUs) : forwardUs;
}

export interface OpenedVideo {
  track: InputVideoTrack;
  sink: VideoSampleSink;
  /** Timestamp (s) of the first frame; source time 0 maps here. */
  firstTimestamp: number;
  canDecode: boolean;
}

export interface OpenedAudio {
  track: InputAudioTrack;
  sink: AudioBufferSink;
  firstTimestamp: number;
}

const inputs = new Map<string, Input>();
const videos = new Map<string, Promise<OpenedVideo | null>>();
const audios = new Map<string, Promise<OpenedAudio | null>>();

function input(assetId: string, variant: Variant): Input {
  const key = `${assetId}:${variant}`;
  let i = inputs.get(key);
  if (!i) {
    i = new Input({ formats: ALL_FORMATS, source: new UrlSource(assetUrl(assetId, variant)) });
    inputs.set(key, i);
  }
  return i;
}

export function openVideo(assetId: string, variant: Variant): Promise<OpenedVideo | null> {
  const key = `${assetId}:${variant}`;
  let p = videos.get(key);
  if (!p) {
    p = (async () => {
      const track = await input(assetId, variant).getPrimaryVideoTrack();
      if (!track) return null;
      const canDecode = await track.canDecode();
      return { track, sink: new VideoSampleSink(track), firstTimestamp: await track.getFirstTimestamp(), canDecode };
    })();
    p.catch(() => videos.delete(key));
    videos.set(key, p);
  }
  return p;
}

export function openAudio(assetId: string): Promise<OpenedAudio | null> {
  return openAudioUrl(assetUrl(assetId, 'original'));
}

/** Open the audio of any ffmedia:// URL (an asset, or a prepared file such as tempo-stretched audio). */
export function openAudioUrl(url: string): Promise<OpenedAudio | null> {
  let p = audios.get(url);
  if (!p) {
    p = (async () => {
      const i = new Input({ formats: ALL_FORMATS, source: new UrlSource(url) });
      const track = await i.getPrimaryAudioTrack();
      if (!track || !(await track.canDecode())) return null;
      return { track, sink: new AudioBufferSink(track), firstTimestamp: await track.getFirstTimestamp() };
    })();
    p.catch(() => audios.delete(url));
    audios.set(url, p);
  }
  return p;
}

/** Whether the original file decodes in this browser (false → a proxy is needed). */
export async function canDecodeOriginal(assetId: string): Promise<boolean> {
  try {
    return (await openVideo(assetId, 'original'))?.canDecode ?? false;
  } catch {
    return false;
  }
}

const images = new Map<string, Promise<ImageBitmap>>();
export function loadImage(assetId: string): Promise<ImageBitmap> {
  let p = images.get(assetId);
  if (!p) {
    p = fetch(assetUrl(assetId)).then((r) => {
      if (!r.ok) throw new Error(`Image not available (${r.status})`);
      return r.blob();
    }).then((b) => createImageBitmap(b, { imageOrientation: 'from-image' }));
    p.catch(() => images.delete(assetId));
    images.set(assetId, p);
  }
  return p;
}

/** Forget cached demuxers for an asset (e.g. after its proxy finishes or it is removed). */
export function releaseAsset(assetId: string): void {
  for (const map of [inputs, videos] as Map<string, unknown>[]) {
    for (const key of [...map.keys()]) if (key === assetId || key.startsWith(`${assetId}:`)) map.delete(key);
  }
  audios.delete(assetUrl(assetId, 'original'));
  images.delete(assetId);
}
