/**
 * Downloads and verifies the optional AI models in shared/models.ts. Files land under
 * `<dir>/<repo>/<path>` (the layout transformers.js reads from) and are written to a `.part` file
 * first, so a cancelled or failed download never leaves a file that looks complete. A model counts
 * as installed when its marker names the pinned revision and every file has the expected size.
 * No Electron imports: unit-tested against a local HTTP server.
 */
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileUrl, modelById, modelSize, type ModelInfo } from '../shared/models';

export interface ModelProgress { id: string; received: number; total: number }

export class ModelStore {
  private active = new Map<string, AbortController>();

  constructor(readonly dir: string, private readonly urlOf: (m: ModelInfo, path: string) => string = (m, p) => fileUrl(m, { path: p, size: 0 })) {}

  modelDir(m: ModelInfo) { return join(this.dir, ...m.repo.split('/')); }
  filePath(m: ModelInfo, path: string) { return join(this.modelDir(m), ...path.split('/')); }
  private marker(m: ModelInfo) { return join(this.modelDir(m), `.frameforge-${m.id}`); }

  async installed(id: string): Promise<boolean> {
    const m = modelById(id);
    if (!m) return false;
    try {
      if ((await readFile(this.marker(m), 'utf8')).trim() !== m.revision) return false;
      for (const f of m.files) if ((await stat(this.filePath(m, f.path))).size !== f.size) return false;
      return true;
    } catch { return false; }
  }

  isDownloading(id: string) { return this.active.has(id); }

  /** Download every file of a model, verifying size and SHA-256. Resolves when installed. */
  async download(id: string, onProgress: (p: ModelProgress) => void): Promise<void> {
    const m = modelById(id);
    if (!m) throw new Error(`Unknown model ${id}`);
    if (this.active.has(id)) throw new Error('This model is already downloading');
    if (await this.installed(id)) return;
    const ctrl = new AbortController();
    this.active.set(id, ctrl);
    const total = modelSize(m);
    let done = 0;
    try {
      for (const f of m.files) {
        const target = this.filePath(m, f.path);
        try {
          if ((await stat(target)).size === f.size && (!f.sha256 || (await sha256File(target)) === f.sha256)) { done += f.size; onProgress({ id, received: done, total }); continue; }
        } catch { /* not there yet */ }
        await mkdir(dirname(target), { recursive: true });
        const part = `${target}.part`;
        const res = await fetch(this.urlOf(m, f.path), { signal: ctrl.signal, redirect: 'follow' });
        if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${f.path}`);
        const hash = createHash('sha256');
        const out = createWriteStream(part);
        let got = 0;
        try {
          for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
            got += chunk.byteLength;
            if (got > f.size) throw new Error(`${f.path} is larger than expected`);
            hash.update(chunk);
            if (!out.write(chunk)) await new Promise<void>((r) => out.once('drain', () => r()));
            onProgress({ id, received: done + got, total });
          }
        } finally {
          await new Promise<void>((r) => out.end(() => r()));
        }
        if (got !== f.size) { await rm(part, { force: true }); throw new Error(`${f.path} was ${got} bytes, expected ${f.size}`); }
        const digest = hash.digest('hex');
        if (f.sha256 && digest !== f.sha256) { await rm(part, { force: true }); throw new Error(`${f.path} failed its checksum, so it was discarded`); }
        await rename(part, target);
        done += f.size;
      }
      await writeFile(this.marker(m), m.revision);
    } catch (err) {
      if (ctrl.signal.aborted) throw new Error('Download cancelled', { cause: err });
      throw err;
    } finally {
      this.active.delete(id);
    }
  }

  cancel(id: string) { this.active.get(id)?.abort(); }

  async remove(id: string) {
    const m = modelById(id);
    if (!m) return;
    this.cancel(id);
    await rm(this.marker(m), { force: true });
    // Models share no files, and each model owns its repo folder.
    await rm(this.modelDir(m), { recursive: true, force: true });
  }
}

export async function sha256File(path: string): Promise<string> {
  const { createReadStream } = await import('node:fs');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
