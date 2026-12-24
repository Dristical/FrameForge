/** Local AI state: which models are installed or downloading, and progress of running AI tasks. */
import { create } from 'zustand';
import type { ModelStatus } from '@shared/ipc';

interface AiState {
  models: Record<string, ModelStatus>;
  /** Running tasks by key (e.g. "transcribe", "reframe:<clipId>") → progress 0..1. */
  tasks: Record<string, number>;
  caps: { whisper: boolean; vidstab: boolean } | null;
  setModel(s: ModelStatus): void;
  setModels(list: ModelStatus[]): void;
  setTask(key: string, progress: number | null): void;
  setCaps(c: { whisper: boolean; vidstab: boolean }): void;
}

export const useAi = create<AiState>((set) => ({
  models: {},
  tasks: {},
  caps: null,
  setModel: (s) => set((st) => ({ models: { ...st.models, [s.id]: s } })),
  setModels: (list) => set({ models: Object.fromEntries(list.map((m) => [m.id, m])) }),
  setTask: (key, progress) => set((st) => {
    const tasks = { ...st.tasks };
    if (progress === null) delete tasks[key];
    else tasks[key] = progress;
    return { tasks };
  }),
  setCaps: (caps) => set({ caps }),
}));

export const modelReady = (id: string) => useAi.getState().models[id]?.installed === true;
