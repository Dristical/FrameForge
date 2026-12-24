/**
 * Project files on disk: save/open .ffproj, the recent list, and crash-recovery autosaves.
 * Every write is atomic (temp file + rename) so a crash can't leave a half-written project.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { app } from 'electron';
import type { AutosaveMeta, RecentProject, RecoveryEntry } from '../shared/ipc';

const MAX_RECENT = 10;
/** Project files above this size are refused (a real project is a few hundred KB). */
export const MAX_PROJECT_BYTES = 50 * 1024 * 1024;

const autosaveDir = () => join(app.getPath('userData'), 'autosave');
const recentFile = () => join(app.getPath('userData'), 'recent.json');
const safeId = (id: string) => {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error('Invalid project id');
  return id;
};

export async function atomicWrite(path: string, data: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

export async function readProjectFile(path: string): Promise<string> {
  if (extname(path).toLowerCase() !== '.ffproj') throw new Error('FrameForge projects end in .ffproj');
  const buf = await readFile(path);
  if (buf.byteLength > MAX_PROJECT_BYTES) throw new Error('This file is too large to be a FrameForge project');
  return buf.toString('utf8');
}

export async function recentProjects(): Promise<RecentProject[]> {
  try {
    const list = JSON.parse(await readFile(recentFile(), 'utf8')) as RecentProject[];
    return list.filter((r) => existsSync(r.path));
  } catch {
    return [];
  }
}

export async function addRecent(path: string, name: string): Promise<void> {
  const list = (await recentProjects()).filter((r) => r.path.toLowerCase() !== path.toLowerCase());
  list.unshift({ path, name: name || basename(path, '.ffproj'), openedAt: new Date().toISOString() });
  await atomicWrite(recentFile(), JSON.stringify(list.slice(0, MAX_RECENT), null, 1));
}

export async function autosave(projectId: string, text: string, meta: AutosaveMeta): Promise<void> {
  const id = safeId(projectId);
  await atomicWrite(join(autosaveDir(), `${id}.ffproj`), text);
  await atomicWrite(join(autosaveDir(), `${id}.json`), JSON.stringify({ ...meta, projectId: id, savedAt: new Date().toISOString() }));
}

export async function clearAutosave(projectId: string): Promise<void> {
  const id = safeId(projectId);
  await rm(join(autosaveDir(), `${id}.ffproj`), { force: true });
  await rm(join(autosaveDir(), `${id}.json`), { force: true });
}

export async function listRecovery(): Promise<RecoveryEntry[]> {
  if (!existsSync(autosaveDir())) return [];
  const out: RecoveryEntry[] = [];
  for (const f of await readdir(autosaveDir())) {
    if (!f.endsWith('.json')) continue;
    try {
      const meta = JSON.parse(await readFile(join(autosaveDir(), f), 'utf8')) as RecoveryEntry;
      if (existsSync(join(autosaveDir(), `${safeId(meta.projectId)}.ffproj`))) out.push(meta);
    } catch { /* ignore unreadable entries */ }
  }
  return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export function loadRecovery(projectId: string): Promise<string> {
  return readFile(join(autosaveDir(), `${safeId(projectId)}.ffproj`), 'utf8');
}

/** The project file an autosave belongs to, as recorded when it was written (null if never saved). */
export async function recoveryPath(projectId: string): Promise<string | null> {
  try {
    const meta = JSON.parse(await readFile(join(autosaveDir(), `${safeId(projectId)}.json`), 'utf8')) as RecoveryEntry;
    return typeof meta.path === 'string' && extname(meta.path).toLowerCase() === '.ffproj' ? meta.path : null;
  } catch { return null; }
}
