import { create } from 'zustand';
import type { ClipboardEntry } from '@core/commands';
import { CommandError, emptyHistory, execute, redo, undo, type Command, type DocState } from '@core/history';
import type { Project } from '@core/model';
import { toast } from './toastStore';

export interface Range { in: number | null; out: number | null }

interface EditorState {
  doc: DocState | null;
  selection: string[];
  /** Mirrored from the preview engine for display; the engine owns the real clock. */
  timeUs: number;
  playing: boolean;
  /** Where the project was last saved/opened (null = never saved). */
  filePath: string | null;
  /** The project as last saved; the document is dirty when it differs. */
  savedProject: Project | null;
  /** In/out points (I and O keys) used to export part of the timeline. */
  range: Range;
  clipboard: ClipboardEntry[];
  openProject(project: Project, filePath?: string | null, opts?: { dirty?: boolean }): void;
  closeProject(): void;
  markSaved(filePath: string, project: Project): void;
  /** Apply an edit. Returns false (and shows why) if the edit was rejected. */
  dispatch(cmd: Command): boolean;
  undo(): void;
  redo(): void;
  select(ids: string[]): void;
  setTime(us: number): void;
  setPlaying(playing: boolean): void;
  setRange(range: Range): void;
  setClipboard(entries: ClipboardEntry[]): void;
}

export const useEditor = create<EditorState>((set, get) => ({
  doc: null,
  selection: [],
  timeUs: 0,
  playing: false,
  filePath: null,
  savedProject: null,
  range: { in: null, out: null },
  clipboard: [],
  openProject: (project, filePath = null, opts = {}) => set({
    doc: { project, history: emptyHistory() }, selection: [], timeUs: 0, playing: false,
    filePath, savedProject: opts.dirty ? null : project, range: { in: null, out: null },
  }),
  closeProject: () => set({ doc: null, selection: [], timeUs: 0, playing: false, filePath: null, savedProject: null, range: { in: null, out: null } }),
  markSaved: (filePath, project) => set({ filePath, savedProject: project }),
  dispatch(cmd) {
    const { doc } = get();
    if (!doc) return false;
    try {
      const nextDoc = execute(doc, cmd);
      // Drop selected ids that no longer exist (transitions are "tr:<clipId>", markers "marker:<id>").
      const ids = new Set(nextDoc.project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
      const markers = new Set(nextDoc.project.markers.map((m) => `marker:${m.id}`));
      set({ doc: nextDoc, selection: get().selection.filter((id) => markers.has(id) || ids.has(id.startsWith('tr:') ? id.slice(3) : id)) });
      return true;
    } catch (err) {
      if (err instanceof CommandError) toast.error(err.message);
      else { console.error(err); toast.error('Something went wrong applying that edit'); }
      return false;
    }
  },
  undo() {
    const { doc } = get();
    if (doc?.history.past.length) set({ doc: undo(doc) });
  },
  redo() {
    const { doc } = get();
    if (doc?.history.future.length) set({ doc: redo(doc) });
  },
  select: (ids) => set({ selection: ids }),
  setTime: (us) => set({ timeUs: us }),
  setPlaying: (playing) => set({ playing }),
  setRange: (range) => set({ range }),
  setClipboard: (entries) => set({ clipboard: entries }),
}));

export const useProject = () => useEditor((s) => s.doc!.project);
export const isDirty = (s: { doc: DocState | null; savedProject: Project | null }) => !!s.doc && s.doc.project !== s.savedProject;
