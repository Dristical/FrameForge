import { create } from 'zustand';

export interface MediaRuntime {
  poster?: string;
  strip?: string;
  stripFrames?: number;
  peaks?: Uint8Array;
  proxy?: { status: 'running' | 'done' | 'failed'; progress: number };
  /** null while unknown. false → preview needs a proxy. */
  decodable?: boolean | null;
  error?: string;
  /** Pitch-preserved audio per speed (key: speed × 100). */
  tempo?: Record<string, string>;
  /** The video played backwards, for reversed clips. */
  reverse?: { status: 'running' | 'done' | 'failed'; progress: number };
  /** Prepared stabilised / cut-out video, by process key (see clipProcessKey). */
  process?: Record<string, { status: 'running' | 'done' | 'failed'; progress: number; error?: string }>;
}

interface MediaState {
  byAsset: Record<string, MediaRuntime>;
  update(assetId: string, patch: Partial<MediaRuntime>): void;
}

export const useMedia = create<MediaState>((set) => ({
  byAsset: {},
  update: (assetId, patch) => set((s) => ({ byAsset: { ...s.byAsset, [assetId]: { ...s.byAsset[assetId], ...patch } } })),
}));
