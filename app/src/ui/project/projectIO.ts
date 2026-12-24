/**
 * Saving, opening, autosave and crash recovery from the renderer's side. Main does the file IO;
 * here we serialize/validate and keep the editor state (file path, dirty flag) in step.
 */
import { renameProject } from '@core/commands';
import type { Project } from '@core/model';
import { parseProject, ProjectFileError, serializeProject } from '@core/projectFile';
import { isDirty, useEditor } from '../state/editorStore';
import { toast } from '../state/toastStore';
import { prepare } from '../media/importer';

/** Autosave this long after the last edit, and at least this often while editing. */
const AUTOSAVE_DEBOUNCE_MS = 2_000;

export async function saveProject(saveAs = false): Promise<boolean> {
  const { doc, filePath } = useEditor.getState();
  if (!doc) return false;
  let project = doc.project;
  const res = await window.frameforge.saveProject(serializeProject(project), saveAs ? null : filePath);
  if (!res.ok) { toast.error(`Couldn't save: ${res.error.message}`); return false; }
  if (!res.value) return false; // cancelled
  // A project saved under a new file name takes that name (shown in the title bar and recent list).
  const fileName = res.value.path.split(/[\\/]/).pop()!.replace(/\.ffproj$/i, '');
  if ((saveAs || !filePath) && fileName && fileName !== project.name && useEditor.getState().dispatch(renameProject(fileName))) {
    project = useEditor.getState().doc!.project;
    const again = await window.frameforge.saveProject(serializeProject(project), res.value.path);
    if (!again.ok) { toast.error(`Couldn't save: ${again.error.message}`); return false; }
  }
  useEditor.getState().markSaved(res.value.path, project);
  void window.frameforge.clearAutosave(project.id);
  toast.success(`Saved ${res.value.path.split(/[\\/]/).pop()}`);
  return true;
}

/** Load a validated project into the editor and restart media preparation. */
async function load(project: Project, filePath: string | null, opts: { dirty?: boolean } = {}) {
  // Template slots have no file yet.
  const assets = Object.values(project.assets).filter((a) => !a.placeholder);
  const reg = await window.frameforge.registerAssets(assets);
  if (!reg.ok) throw new Error(reg.error.message);
  const exists = await window.frameforge.checkPaths(assets.map((a) => a.path));
  const missing = exists.ok ? assets.filter((_, i) => !exists.value[i]) : [];
  useEditor.getState().openProject(project, filePath, opts);
  for (const a of assets) if (!missing.includes(a)) void prepare(a);
  if (missing.length) {
    toast.error(missing.length === 1
      ? `"${missing[0]!.name}" is missing (moved or deleted). Its clips will be blank.`
      : `${missing.length} media files are missing (moved or deleted). Their clips will be blank.`);
  }
}

async function openText(path: string, text: string) {
  try {
    await load(parseProject(text), path);
    return true;
  } catch (err) {
    toast.error(err instanceof ProjectFileError ? err.message : `Couldn't open the project: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

export async function openProjectDialog(): Promise<boolean> {
  if (!(await confirmDiscard())) return false;
  const res = await window.frameforge.openProjectDialog();
  if (!res.ok) { toast.error(res.error.message); return false; }
  return res.value ? openText(res.value.path, res.value.text) : false;
}

export async function openProjectPath(path: string): Promise<boolean> {
  const res = await window.frameforge.openProjectPath(path);
  if (!res.ok) { toast.error(res.error.message); return false; }
  return openText(res.value.path, res.value.text);
}

export async function recoverProject(projectId: string, path: string | null): Promise<boolean> {
  const res = await window.frameforge.loadRecovery(projectId);
  if (!res.ok) { toast.error(res.error.message); return false; }
  try {
    await load(parseProject(res.value), path, { dirty: true });
    toast.success('Recovered your unsaved changes');
    return true;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
    return false;
  }
}

export async function discardRecovery(projectId: string) { await window.frameforge.clearAutosave(projectId); }

/**
 * Before leaving the current project (back to start, opening another): offer to save unsaved
 * work. Returns false if the user cancelled.
 */
export async function confirmDiscard(): Promise<boolean> {
  const s = useEditor.getState();
  if (!s.doc || !isDirty(s)) return true;
  const choice = await window.frameforge.askUnsaved();
  if (choice === 'cancel') return false;
  if (choice === 'save') return saveProject();
  void window.frameforge.clearAutosave(s.doc.project.id);
  return true;
}

export async function closeProject(): Promise<void> {
  if (!(await confirmDiscard())) return;
  useEditor.getState().closeProject();
}

/**
 * Keep main informed of unsaved changes (close prompt) and write an autosave shortly after edits,
 * so a crash or power cut loses at most a couple of seconds of work.
 */
export function startAutosave(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastDirty = false;
  const unsub = useEditor.subscribe((s, prev) => {
    const dirty = isDirty(s);
    if (dirty !== lastDirty || s.doc?.project.id !== prev.doc?.project.id) { lastDirty = dirty; window.frameforge.setDirty(dirty, s.doc?.project.id ?? null); }
    if (!s.doc || !dirty || s.doc.project === prev.doc?.project) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const cur = useEditor.getState();
      if (!cur.doc || !isDirty(cur)) return;
      void window.frameforge.autosave(cur.doc.project.id, serializeProject(cur.doc.project), { name: cur.doc.project.name, path: cur.filePath });
    }, AUTOSAVE_DEBOUNCE_MS);
  });
  const offClose = window.frameforge.onSaveBeforeClose(async () => {
    if (await saveProject()) window.frameforge.closeWindow();
  });
  return () => { unsub(); offClose(); if (timer) clearTimeout(timer); };
}
