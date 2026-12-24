/**
 * Getting a project's LUT files into the engine's LUT registry: on import (dialog), and when a
 * project is opened or exported (files read again from disk by path).
 */
import { addLut } from '@core/commands';
import { LutError } from '@core/color';
import type { Project } from '@core/model';
import { allMediaClips } from '@core/compound';
import { getLut, hasLut, lutError, markLutFailed, registerLut } from '@engine/luts';
import { useEditor } from '../state/editorStore';
import { getEngine } from '../state/engineRef';
import { toast } from '../state/toastStore';

const loading = new Map<string, Promise<void>>();

function load(id: string, path: string): Promise<void> {
  let p = loading.get(id);
  if (!p) {
    p = (async () => {
      const res = await window.frameforge.readLut(path);
      if (!res.ok) throw new Error(res.error.message);
      registerLut(id, res.value.text);
      getEngine()?.redraw();
    })().catch((err: unknown) => {
      markLutFailed(id, err instanceof Error ? err.message : String(err));
      loading.delete(id);
    });
    loading.set(id, p);
  }
  return p;
}

/** Start loading any of the project's LUTs that aren't loaded yet (preview picks them up when ready). */
export function loadProjectLuts(project: Project): void {
  for (const lut of Object.values(project.luts)) if (!hasLut(lut.id) && !lutError(lut.id)) void load(lut.id, lut.path);
}

/** Export needs every LUT a clip uses; a missing file is an error, never a silent ungraded export. */
export async function ensureLuts(project: Project): Promise<void> {
  const used = new Set(allMediaClips(project).flatMap((c) => (c.grade.lut ? [c.grade.lut.id] : [])));
  for (const id of used) {
    const ref = project.luts[id];
    if (!ref) throw new Error('A clip uses a LUT that is not in this project');
    if (!getLut(id)) { loading.delete(id); await load(id, ref.path); }
    if (!getLut(id)) throw new Error(`The LUT "${ref.name}" couldn't be loaded: ${lutError(id) ?? 'unknown error'}`);
  }
}

/** Pick a .cube file and add it to the project. Returns the new LUT's id, or null. */
export async function importLut(): Promise<string | null> {
  const res = await window.frameforge.importLut();
  if (!res.ok) { toast.error(`Couldn't import the LUT: ${res.error.message}`); return null; }
  if (!res.value) return null;
  const id = `lut-${crypto.randomUUID().slice(0, 8)}`;
  try {
    registerLut(id, res.value.text);
  } catch (err) {
    toast.error(err instanceof LutError ? `That LUT can't be used: ${err.message}` : `Couldn't read the LUT: ${String(err)}`);
    return null;
  }
  useEditor.getState().dispatch(addLut({ id, name: res.value.name, path: res.value.path }));
  return id;
}

/** Add a LUT file from an asset pack to the project (or reuse it if it's already there). Returns its id. */
export async function lutFromPath(path: string, name: string): Promise<string | null> {
  const same = (a: string) => a.replace(/\\/g, '/').toLowerCase() === path.replace(/\\/g, '/').toLowerCase();
  const existing = Object.values(useEditor.getState().doc!.project.luts).find((l) => same(l.path));
  if (existing) return existing.id;
  const res = await window.frameforge.readLut(path);
  if (!res.ok) { toast.error(`Couldn't read the LUT: ${res.error.message}`); return null; }
  const id = `lut-${crypto.randomUUID().slice(0, 8)}`;
  try { registerLut(id, res.value.text); } catch (err) {
    toast.error(err instanceof LutError ? `That LUT can't be used: ${err.message}` : `Couldn't read the LUT: ${String(err)}`);
    return null;
  }
  useEditor.getState().dispatch(addLut({ id, name, path }));
  return id;
}
