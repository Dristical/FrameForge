// Speaks the guide's narration with the local Kokoro model the app uses for voice-over (no
// network). Needs FRAMEFORGE_MODEL_DIR. Writes build-cache/promo/voice/<id>.wav (24 kHz mono).
//   FRAMEFORGE_MODEL_DIR=D:/frameforge-cache/models node scripts/promo/narrate.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
import { NARRATION } from './guide.ts';

const modelDir = process.env.FRAMEFORGE_MODEL_DIR;
if (!modelDir) throw new Error('Set FRAMEFORGE_MODEL_DIR to the downloaded models folder');
env.localModelPath = modelDir.endsWith('/') ? modelDir : `${modelDir}/`;
env.allowRemoteModels = false;
env.allowLocalModels = true;
const out = join(import.meta.dirname, '..', '..', 'build-cache', 'promo', 'voice');
mkdirSync(out, { recursive: true });
const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });

function wav(samples: Float32Array, rate: number): Buffer {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), 44 + i * 2);
  return b;
}
for (const [id, text] of Object.entries(NARRATION)) {
  const r = await tts.generate(text, { voice: 'af_heart', speed: 1.0 });
  writeFileSync(join(out, `${id}.wav`), wav(r.audio, r.sampling_rate));
  console.log(`${id}: ${(r.audio.length / r.sampling_rate).toFixed(2)} s`);
}
