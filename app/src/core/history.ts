import { enablePatches, produceWithPatches, applyPatches, type Draft, type Patch } from 'immer';
import type { Project } from './model';

enablePatches();

export class CommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommandError';
  }
}

/** A single, undoable edit to the project document. */
export interface Command {
  /** Shown in Edit menu / undo tooltips, e.g. "Split clip". */
  label: string;
  /** Mutate the draft. Throw CommandError to reject the edit (nothing changes). */
  apply(draft: Draft<Project>): void;
  /**
   * Consecutive commands with the same mergeKey within MERGE_WINDOW_MS collapse into one undo step
   * (e.g. dragging a volume slider).
   */
  mergeKey?: string;
}

interface Entry {
  label: string;
  patches: Patch[];
  inverse: Patch[];
  mergeKey?: string;
  at: number;
}

export interface History {
  past: Entry[];
  future: Entry[];
}

export const MAX_HISTORY = 300;
export const MERGE_WINDOW_MS = 800;

export const emptyHistory = (): History => ({ past: [], future: [] });

export interface DocState {
  project: Project;
  history: History;
}

export function execute(state: DocState, cmd: Command, now = Date.now()): DocState {
  const [project, patches, inverse] = produceWithPatches(state.project, (d) => { cmd.apply(d); });
  if (patches.length === 0) return state;
  const past = [...state.history.past];
  const last = past[past.length - 1];
  if (cmd.mergeKey && last?.mergeKey === cmd.mergeKey && now - last.at < MERGE_WINDOW_MS) {
    past[past.length - 1] = { ...last, patches: [...last.patches, ...patches], inverse: [...inverse, ...last.inverse], at: now };
  } else {
    past.push({ label: cmd.label, patches, inverse, mergeKey: cmd.mergeKey, at: now });
    if (past.length > MAX_HISTORY) past.shift();
  }
  return { project, history: { past, future: [] } };
}

export function undo(state: DocState): DocState {
  const entry = state.history.past[state.history.past.length - 1];
  if (!entry) return state;
  return {
    project: applyPatches(state.project, entry.inverse),
    history: { past: state.history.past.slice(0, -1), future: [entry, ...state.history.future] },
  };
}

export function redo(state: DocState): DocState {
  const entry = state.history.future[0];
  if (!entry) return state;
  return {
    project: applyPatches(state.project, entry.patches),
    history: { past: [...state.history.past, { ...entry, mergeKey: undefined }], future: state.history.future.slice(1) },
  };
}

export const undoLabel = (h: History) => h.past[h.past.length - 1]?.label ?? null;
export const redoLabel = (h: History) => h.future[0]?.label ?? null;
