import type { PreviewEngine } from '@engine/previewEngine';

/** The preview engine instance owned by the Preview panel, for shortcuts and the timeline. */
let engine: PreviewEngine | null = null;
export const setEngine = (e: PreviewEngine | null) => { engine = e; };
export const getEngine = () => engine;
