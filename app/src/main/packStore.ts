/**
 * Installed asset packs live in `<userData>/packs/<id>/` (an unpacked copy of the .ffpack). The
 * user's own library is a pack too (`my-library`) that the app writes to. Archives are checked in
 * full (size, file count, paths, file types, manifest) before anything is written.
 */
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, posix, relative, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';
import {
  ALLOWED_PACK_EXTENSIONS, PACK_FILE_TYPES, PACK_FORMAT, PACK_FORMAT_VERSION, PACK_LIMITS, USER_PACK_ID, manifestProblem, packManifestSchema, packPath,
  type InstalledPack, type PackItem, type PackManifest, type UserFileKind,
} from '../shared/packs';

export class PackError extends Error {}

const MANIFEST = 'pack.json';
const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const slug = (s: string) => s.toLowerCase().replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'item';
const ext = (f: string) => extname(f).slice(1).toLowerCase();

/** Font weight guessed from a file name ("Inter-Bold.ttf" → 700). */
export function weightFromName(file: string): number {
  const n = basename(file).toLowerCase();
  for (const [re, w] of [[/thin|hairline/, 100], [/extra-?light|ultra-?light/, 200], [/light/, 300], [/medium/, 500], [/semi-?bold|demi/, 600], [/extra-?bold|ultra-?bold/, 800], [/black|heavy/, 900], [/bold/, 700]] as const) if (re.test(n)) return w;
  return 400;
}

/** Does this JSON look like a Lottie animation? (version, frame rate, in/out points, size, layers) */
export function isLottie(json: unknown): boolean {
  const j = json as Record<string, unknown>;
  return !!j && typeof j === 'object' && typeof j.fr === 'number' && j.fr > 0 && typeof j.ip === 'number' && typeof j.op === 'number' && j.op > j.ip
    && typeof j.w === 'number' && typeof j.h === 'number' && Array.isArray(j.layers);
}

export class PackStore {
  constructor(readonly root: string) {}

  private dir = (id: string) => {
    if (!ID_RE.test(id)) throw new PackError('Not a valid pack id');
    return join(this.root, id);
  };

  private async readManifest(id: string): Promise<PackManifest> {
    const parsed = packManifestSchema.safeParse(JSON.parse(await readFile(join(this.dir(id), MANIFEST), 'utf8')));
    if (!parsed.success) throw new PackError(`The pack "${id}" is damaged (${manifestProblem(parsed.error)})`);
    return parsed.data;
  }

  private async writeManifest(m: PackManifest) {
    await writeFile(join(this.dir(m.id), MANIFEST), JSON.stringify(m, null, 2));
  }

  /** The user's library, created on first use. */
  private async userManifest(): Promise<PackManifest> {
    try { return await this.readManifest(USER_PACK_ID); } catch {
      const m: PackManifest = { format: PACK_FORMAT, formatVersion: PACK_FORMAT_VERSION, id: USER_PACK_ID, name: 'My library', version: '1.0.0', author: 'You', licence: 'LicenseRef-Personal', items: [] };
      await mkdir(this.dir(USER_PACK_ID), { recursive: true });
      await this.writeManifest(m);
      return m;
    }
  }

  private present(m: PackManifest): InstalledPack {
    const dir = this.dir(m.id);
    return {
      id: m.id, name: m.name, version: m.version, author: m.author, licence: m.licence, description: m.description, homepage: m.homepage,
      user: m.id === USER_PACK_ID,
      items: m.items.map((it) => ('file' in it ? { ...it, path: join(dir, ...it.file.split('/')) } : it)),
    };
  }

  async list(): Promise<InstalledPack[]> {
    await mkdir(this.root, { recursive: true });
    const user = await this.userManifest();
    const out = [this.present(user)];
    for (const e of await readdir(this.root, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name === USER_PACK_ID || !ID_RE.test(e.name)) continue;
      try { out.push(this.present(await this.readManifest(e.name))); } catch (err) { console.warn('[packs] skipped', e.name, (err as Error).message); }
    }
    return out;
  }

  /** Check and unpack a .ffpack archive. Installing a pack with the same id replaces it (upgrade). */
  async install(archive: string): Promise<InstalledPack> {
    const { size } = await stat(archive);
    if (size > PACK_LIMITS.archiveBytes) throw new PackError('That pack is too large (over 300 MB)');
    let problem: string | null = null;
    let total = 0, count = 0;
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(new Uint8Array(await readFile(archive)), {
        filter: (f) => {
          if (problem || f.name.endsWith('/')) return false;
          count++;
          total += f.originalSize;
          const name = f.name.replace(/^\.\//, '');
          if (count > PACK_LIMITS.files) problem = 'it has too many files';
          else if (total > PACK_LIMITS.totalBytes) problem = 'it unpacks to more than 500 MB';
          else if (f.originalSize > PACK_LIMITS.fileBytes) problem = `${name} is larger than 100 MB`;
          else if (!packPath.safeParse(name).success || name.split('/').length > 5) problem = `it contains an unsafe file path (${name})`;
          else if (!ALLOWED_PACK_EXTENSIONS.has(ext(name))) problem = `it contains a file type packs can't have (${name})`;
          return !problem;
        },
      });
    } catch (err) {
      throw new PackError(problem ? `This pack can't be installed: ${problem}` : `This isn't a valid .ffpack file (${(err as Error).message})`);
    }
    if (problem) throw new PackError(`This pack can't be installed: ${problem}`);
    // Allow archives made by zipping the pack's folder (everything inside one top folder).
    const names = Object.keys(files).map((n) => n.replace(/^\.\//, ''));
    let prefix = '';
    if (!names.includes(MANIFEST)) {
      const top = new Set(names.map((n) => n.split('/')[0]));
      const only = [...top][0];
      if (top.size === 1 && names.includes(`${only}/${MANIFEST}`)) prefix = `${only}/`;
      else throw new PackError("This isn't a FrameForge pack (it has no pack.json)");
    }
    const get = (n: string) => files[n] ?? files[`./${n}`];
    let json: unknown;
    try { json = JSON.parse(new TextDecoder().decode(get(prefix + MANIFEST))); } catch { throw new PackError('This pack is damaged (pack.json is not valid JSON)'); }
    const parsed = packManifestSchema.safeParse(json);
    if (!parsed.success) throw new PackError(`This pack is damaged (${manifestProblem(parsed.error)})`);
    const m = parsed.data;
    if (m.id === USER_PACK_ID) throw new PackError(`A pack can't use the id "${USER_PACK_ID}"`);
    for (const it of m.items) if ('file' in it && !get(prefix + it.file)) throw new PackError(`This pack is damaged (${it.file} is listed but missing)`);
    for (const it of m.items) {
      if (it.type === 'sticker' && ext(it.file) === 'json') {
        let ok = false;
        try { ok = isLottie(JSON.parse(new TextDecoder().decode(get(prefix + it.file)))); } catch { /* not JSON */ }
        if (!ok) throw new PackError(`This pack is damaged (${it.file} is not a Lottie animation)`);
      }
    }

    await mkdir(this.root, { recursive: true });
    const staging = join(this.root, `.installing-${randomUUID()}`);
    try {
      for (const n of names) {
        if (prefix && !n.startsWith(prefix)) continue;
        const rel = n.slice(prefix.length);
        const out = join(staging, ...rel.split('/'));
        if (relative(staging, out).startsWith('..')) throw new PackError('This pack contains an unsafe file path');
        await mkdir(dirname(out), { recursive: true });
        await writeFile(out, get(n)!);
      }
      await rm(this.dir(m.id), { recursive: true, force: true });
      await rename(staging, this.dir(m.id));
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
    return this.present(m);
  }

  async remove(id: string): Promise<void> {
    if (id === USER_PACK_ID) throw new PackError("Your own library can't be removed; remove its items instead");
    await rm(this.dir(id), { recursive: true, force: true });
  }

  private uniqueId(m: PackManifest, base: string) {
    let id = slug(base), n = 2;
    while (m.items.some((i) => i.id === id)) id = `${slug(base)}-${n++}`;
    return id;
  }

  /** Copy a file into the user's library as a sticker, LUT, font or sound. */
  async addUserFile(kind: UserFileKind, src: string): Promise<InstalledPack> {
    const e = ext(src);
    if (!(PACK_FILE_TYPES[kind] as readonly string[]).includes(e)) throw new PackError(`A ${kind} must be ${PACK_FILE_TYPES[kind].map((x) => `.${x}`).join(', ')}`);
    const { size } = await stat(src);
    if (size > PACK_LIMITS.fileBytes) throw new PackError('That file is too large (over 100 MB)');
    if (kind === 'sticker' && e === 'json') {
      let ok = false;
      try { ok = isLottie(JSON.parse(await readFile(src, 'utf8'))); } catch { /* not JSON */ }
      if (!ok) throw new PackError("That JSON file isn't a Lottie animation");
    }
    const m = await this.userManifest();
    const id = this.uniqueId(m, basename(src));
    const file = posix.join(`${kind}s`, `${id}.${e}`);
    await mkdir(join(this.dir(USER_PACK_ID), `${kind}s`), { recursive: true });
    await copyFile(src, join(this.dir(USER_PACK_ID), ...file.split('/')));
    const name = basename(src).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 80) || id;
    const item = (kind === 'font' ? { id, type: kind, name, file, weight: weightFromName(src) } : { id, type: kind, name, file }) as PackItem;
    m.items.push(item);
    await this.writeManifest(m);
    return this.present(m);
  }

  /** Save a text style, look or template into the user's library. */
  async addUserItem(item: Extract<PackItem, { type: 'textStyle' | 'look' }> | { type: 'template'; name: string; description?: string; content: string }): Promise<InstalledPack> {
    const m = await this.userManifest();
    const id = this.uniqueId(m, item.name);
    if (item.type === 'template') {
      if (item.content.length > 20 * 1024 * 1024) throw new PackError('That template is too large');
      const file = `templates/${id}.fftemplate`;
      await mkdir(join(this.dir(USER_PACK_ID), 'templates'), { recursive: true });
      await writeFile(join(this.dir(USER_PACK_ID), 'templates', `${id}.fftemplate`), item.content);
      m.items.push({ id, type: 'template', name: item.name, file, ...(item.description ? { description: item.description } : {}) });
    } else {
      m.items.push({ ...item, id });
    }
    const parsed = packManifestSchema.safeParse(m);
    if (!parsed.success) throw new PackError(`That can't be saved (${manifestProblem(parsed.error)})`);
    await this.writeManifest(parsed.data);
    return this.present(parsed.data);
  }

  async removeUserItem(itemId: string): Promise<InstalledPack> {
    const m = await this.userManifest();
    const item = m.items.find((i) => i.id === itemId);
    if (!item) throw new PackError('That item is no longer in your library');
    m.items = m.items.filter((i) => i !== item);
    await this.writeManifest(m);
    if ('file' in item) await rm(join(this.dir(USER_PACK_ID), ...item.file.split('/')), { force: true });
    return this.present(m);
  }

  /** Bytes of one item's file (fonts, Lottie JSON, templates). */
  async readItem(packId: string, itemId: string): Promise<Uint8Array> {
    const m = packId === USER_PACK_ID ? await this.userManifest() : await this.readManifest(packId);
    const item = m.items.find((i) => i.id === itemId);
    if (!item || !('file' in item)) throw new PackError('That pack item has no file');
    const path = join(this.dir(packId), ...item.file.split('/'));
    if ((await stat(path)).size > PACK_LIMITS.fileBytes) throw new PackError('That file is too large');
    return new Uint8Array(await readFile(path));
  }

  /**
   * Write a pack as a .ffpack archive: its manifest (with `meta` applied, e.g. to share your own
   * library under a new id, name and licence) and the files its items use.
   */
  async exportPack(id: string, dest: string, meta?: Partial<Pick<PackManifest, 'id' | 'name' | 'author' | 'licence' | 'version' | 'description'>>): Promise<number> {
    const src = id === USER_PACK_ID ? await this.userManifest() : await this.readManifest(id);
    const parsed = packManifestSchema.safeParse({ ...src, ...meta });
    if (!parsed.success) throw new PackError(manifestProblem(parsed.error));
    const m = parsed.data;
    if (m.id === USER_PACK_ID) throw new PackError('Give the pack its own id before sharing it');
    if (!m.items.length) throw new PackError('This pack is empty');
    const entries: Record<string, Uint8Array> = { [MANIFEST]: new TextEncoder().encode(JSON.stringify(m, null, 2)) };
    for (const it of m.items) if ('file' in it) entries[it.file] = new Uint8Array(await readFile(join(this.dir(id), ...it.file.split('/'))));
    const zip = zipSync(entries, { level: 6 });
    await writeFile(dest, zip);
    return zip.length;
  }
}

/** Every file under a folder, as forward-slash paths relative to it. */
export async function listFiles(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await listFiles(p, base));
    else out.push(relative(base, p).split(sep).join('/'));
  }
  return out;
}
