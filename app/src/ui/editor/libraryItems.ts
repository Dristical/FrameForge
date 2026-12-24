/** Adding built-in stickers and sound effects: generate the file once, import it, place it at the playhead. */
import { placeAsset } from '@core/commands';
import type { Asset } from '@core/model';
import { stickerById, type Sticker } from '@core/stickers';
import { SFX_RATE, synthesize } from '@core/sfx';
import { importPaths } from '../media/importer';
import { useEditor } from '../state/editorStore';
import { toast } from '../state/toastStore';

const newId = (p: string) => `${p}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
const samePath = (a: string, b: string) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();

/** The project's asset for a file, importing it if needed. */
export async function assetFor(path: string): Promise<Asset | null> {
  const existing = Object.values(useEditor.getState().doc!.project.assets).find((a) => samePath(a.path, path));
  if (existing) return existing;
  const [asset] = await importPaths([path]);
  return asset ?? null;
}

/** Render a sticker to a transparent PNG. */
export async function renderSticker(s: Sticker, size = 512): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d')!;
  const k = size / 100;
  // A small margin so thick outlines at the edge aren't clipped.
  ctx.setTransform(k * 0.94, 0, 0, k * 0.94, size * 0.03, size * 0.03);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const l of s.layers) {
    const path = new Path2D(l.d);
    if (l.fill) { ctx.fillStyle = l.fill; ctx.fill(path); }
    if (l.stroke) { ctx.strokeStyle = l.stroke; ctx.lineWidth = l.width ?? 4; ctx.stroke(path); }
  }
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

export async function addSticker(id: string) {
  const s = stickerById(id);
  if (!s) return;
  const saved = await window.frameforge.saveSticker(`sticker-${s.id}`, await renderSticker(s));
  if (!saved.ok) { toast.error(`Couldn't add the sticker: ${saved.error.message}`); return; }
  const asset = await assetFor(saved.value);
  if (!asset) return;
  const { timeUs, dispatch, select } = useEditor.getState();
  const clipId = newId('clip');
  if (dispatch(placeAsset(asset.id, timeUs, { clipId, duration: 3_000_000, scale: 0.35, motion: { in: { type: s.animIn, duration: 400_000 }, loop: { type: s.loop, speed: 1 } } }))) select([clipId]);
}

export async function addSoundEffect(id: string) {
  const saved = await window.frameforge.soundEffect(id);
  if (!saved.ok) { toast.error(`Couldn't add the sound: ${saved.error.message}`); return; }
  const asset = await assetFor(saved.value);
  if (!asset) return;
  const { timeUs, dispatch, select } = useEditor.getState();
  const clipId = newId('clip');
  if (dispatch(placeAsset(asset.id, timeUs, { clipId }))) select([clipId]);
}

let previewCtx: AudioContext | null = null;
/** Play a sound effect straight from the synthesiser (no file needed). */
export function previewSoundEffect(id: string) {
  previewCtx ??= new AudioContext();
  const samples = synthesize(id);
  const buf = previewCtx.createBuffer(1, samples.length, SFX_RATE);
  buf.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
  const src = previewCtx.createBufferSource();
  src.buffer = buf;
  src.connect(previewCtx.destination);
  void previewCtx.resume().then(() => src.start());
}

// ---------------------------------------------------------------- asset-pack items

const stickerFiles = new Map<string, string>();

/** Place a pack sticker (PNG/WebP as an image, Lottie as an animated clip) at the playhead. */
export async function addPackSticker(item: { id: string; name: string; path?: string; packId: string; file: string }) {
  if (!item.path) return;
  let path = item.path;
  let duration = 3_000_000;
  if (/\.json$/i.test(item.file)) {
    const key = `${item.packId}/${item.id}`;
    const cached = stickerFiles.get(key);
    if (cached) path = cached;
    else {
      const bytes = await window.frameforge.readPackItem(item.packId, item.id);
      if (!bytes.ok) { toast.error(`Couldn't read the sticker: ${bytes.error.message}`); return; }
      try {
        const { renderLottie } = await import('./lottieSticker');
        const out = await renderLottie(JSON.parse(new TextDecoder().decode(bytes.value)));
        // "<sticker name>--<pack>-<item>": unique per pack item; the importer shows only the name part.
        const slug = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        const fileId = `${slug(item.name).slice(0, 30) || 'sticker'}--${slug(key)}`.slice(0, 80).replace(/-+$/, '');
        const saved = await window.frameforge.saveAnimatedSticker(fileId, out.mp4);
        if (!saved.ok) { toast.error(`Couldn't add the sticker: ${saved.error.message}`); return; }
        path = saved.value;
        stickerFiles.set(key, path);
        duration = Math.round(out.seconds * 1e6);
      } catch (err) {
        toast.error(`This animated sticker couldn't be drawn: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }
  }
  const asset = await assetFor(path);
  if (!asset) return;
  if (asset.kind === 'video') duration = asset.media.durationUs;
  const { timeUs, dispatch, select } = useEditor.getState();
  const clipId = newId('clip');
  if (dispatch(placeAsset(asset.id, timeUs, { clipId, duration, scale: 0.35, motion: { in: { type: 'pop', duration: 400_000 } } }))) select([clipId]);
}

/** Place a pack sound at the playhead. */
export async function addPackSound(path: string | undefined) {
  if (!path) return;
  const asset = await assetFor(path);
  if (!asset) return;
  const { timeUs, dispatch, select } = useEditor.getState();
  const clipId = newId('clip');
  if (dispatch(placeAsset(asset.id, timeUs, { clipId }))) select([clipId]);
}

let soundPreview: HTMLAudioElement | null = null;
/** Listen to a pack sound (served from the packs folder). */
export function previewPackSound(packId: string, file: string) {
  soundPreview?.pause();
  soundPreview = new Audio(packFileUrl(packId, file));
  void soundPreview.play().catch(() => undefined);
}

/** URL of a file inside an installed pack (images and sounds only are shown or played). */
export const packFileUrl = (packId: string, file: string) => `ffmedia://pack/${encodeURIComponent(packId)}/${file.split('/').map(encodeURIComponent).join('/')}`;
