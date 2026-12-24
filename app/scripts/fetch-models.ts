// Downloads the optional AI models for development and tests, into FRAMEFORGE_MODEL_DIR (the app
// reads models from there when the variable is set). Usage:
//   FRAMEFORGE_MODEL_DIR=D:/frameforge-cache/models node scripts/fetch-models.ts whisper-tiny kokoro ...
// With no ids, fetches the set the E2E tests use. Prints the SHA-256 of files the registry has no
// hash for, so they can be pinned.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
// @ts-expect-error -- Node runs this file directly (type stripping), which needs the .ts extension.
import { MODELS, fileUrl } from '../src/shared/models.ts';

const dir = process.env.FRAMEFORGE_MODEL_DIR;
if (!dir) throw new Error('Set FRAMEFORGE_MODEL_DIR');
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ['whisper-tiny', 'whisper-base', 'whisper-vad', 'kokoro', 'modnet', 'yunet', 'opus-mt-en-es'];

for (const id of wanted) {
  const m = MODELS.find((x) => x.id === id);
  if (!m) throw new Error(`Unknown model ${id}`);
  for (const f of m.files) {
    const target = join(dir, ...m.repo.split('/'), ...f.path.split('/'));
    if (!existsSync(target) || statSync(target).size !== f.size) {
      process.stdout.write(`${id}: ${f.path} (${(f.size / 1e6).toFixed(1)} MB)… `);
      let buf: Buffer | null = null;
      for (let attempt = 1; !buf; attempt++) {
        try {
          const res = await fetch(fileUrl(m, f));
          if (!res.ok) throw new Error(`${res.status} for ${f.path}`);
          buf = Buffer.from(await res.arrayBuffer());
        } catch (err) {
          if (attempt >= 4) throw err;
          await new Promise((r) => setTimeout(r, 3000 * attempt));
        }
      }
      if (buf.length !== f.size) throw new Error(`${f.path}: ${buf.length} bytes, expected ${f.size}`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, buf);
      console.log('done');
    }
    const digest = createHash('sha256').update(readFileSync(target)).digest('hex');
    if (f.sha256 && digest !== f.sha256) throw new Error(`${id}/${f.path}: checksum mismatch`);
    if (!f.sha256) console.log(`  unpinned ${id}/${f.path} sha256 ${digest}`);
  }
  writeFileSync(join(dir, ...m.repo.split('/'), `.frameforge-${m.id}`), m.revision);
  console.log(`${id} ready`);
}
