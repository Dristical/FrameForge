import { createHash } from 'node:crypto';
import { open, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Asset } from '../core/model';
import { newId } from '../core/project';
import { ffprobeJson, type FfprobeJson } from './ffmpeg';
import { interpretProbe } from './probeInterpret';

const SAMPLE = 256 * 1024;

/** Fast fingerprint: size + first and last 256 KB. Good enough to recognise a moved file. */
export async function fingerprint(path: string, size: number): Promise<string> {
  const h = createHash('sha1').update(String(size));
  const fh = await open(path, 'r');
  try {
    const head = Buffer.alloc(Math.min(SAMPLE, size));
    await fh.read(head, 0, head.length, 0);
    h.update(head);
    if (size > SAMPLE * 2) {
      const tail = Buffer.alloc(SAMPLE);
      await fh.read(tail, 0, SAMPLE, size - SAMPLE);
      h.update(tail);
    }
  } finally {
    await fh.close();
  }
  return h.digest('hex').slice(0, 20);
}

export async function probeAsset(path: string): Promise<Asset> {
  const info = await stat(path);
  if (!info.isFile()) throw new Error('Not a file');
  let json: FfprobeJson;
  try {
    json = await ffprobeJson(path);
  } catch {
    throw new Error('Unsupported or damaged file');
  }
  const { kind, media } = interpretProbe(path, json);
  // Animated stickers made by FrameForge: colour on the left half, alpha on the right.
  const packed = kind === 'video' && /\.ffalpha\.mp4$/i.test(path) && !!media.width;
  if (packed) media.width = Math.floor(media.width! / 2);
  return { id: newId('asset'), kind, name: basename(path).replace(/(--[a-z0-9-]+)?\.ffalpha\.mp4$/i, '.mp4'), path, size: info.size, hash: await fingerprint(path, info.size), media, ...(packed ? { alpha: 'packed' as const } : {}) };
}
