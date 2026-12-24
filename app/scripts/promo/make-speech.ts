// A talking clip with long pauses, for the silence-removal short: three spoken lines (local Kokoro
// voice) with 1.8 s of silence between them, over the sunset sample clip.
// Writes build-cache/promo/media/talk-pauses.{wav,mp4}. Needs FRAMEFORGE_MODEL_DIR and make-media.ts first.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';

const modelDir = process.env.FRAMEFORGE_MODEL_DIR;
if (!modelDir) throw new Error('Set FRAMEFORGE_MODEL_DIR to the downloaded models folder');
env.localModelPath = modelDir.endsWith('/') ? modelDir : `${modelDir}/`;
env.allowRemoteModels = false;
env.allowLocalModels = true;
const media = join(import.meta.dirname, '..', '..', 'build-cache', 'promo', 'media');
const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });
const lines = ['So, I recorded this clip.', 'And I kept stopping to think.', 'Now the pauses are gone.'];
const rate = 24000, gap = new Float32Array(Math.round(rate * 1.8)), lead = new Float32Array(Math.round(rate * 0.6));
const parts: Float32Array[] = [lead];
for (const [i, l] of lines.entries()) {
  parts.push((await tts.generate(l, { voice: 'af_heart', speed: 1.0 })).audio);
  parts.push(i < lines.length - 1 ? gap : lead);
}
const n = parts.reduce((a, p) => a + p.length, 0);
const b = Buffer.alloc(44 + n * 2);
b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
let o = 44;
for (const p of parts) for (const s of p) { b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), o); o += 2; }
const wav = join(media, 'talk-pauses.wav');
writeFileSync(wav, b);
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-stream_loop', '-1', '-i', join(media, 'sunset-sky.mp4'), '-i', wav, '-map', '0:v', '-map', '1:a',
  '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-shortest', join(media, 'talk-pauses.mp4')]);
console.log(`talk-pauses: ${(n / rate).toFixed(2)} s`);
