import { getPreset, type FormatPreset } from './formats';
import type { Project, Track } from './model';
import type { Rational } from './time';

export type { Project, ProjectSettings } from './model';

export const PROJECT_SCHEMA_VERSION = 7;

let idCounter = 0;
/** Unique id; uses crypto.randomUUID where available (renderer, Node ≥ 19). */
export function newId(prefix: string): string {
  const uuid = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${(idCounter++).toString(36)}`;
  return `${prefix}_${uuid.replace(/-/g, '').slice(0, 12)}`;
}

export function defaultTracks(): Track[] {
  return [
    { id: 'track_v1', kind: 'video', name: 'Video 1', clips: [], muted: false, hidden: false },
    { id: 'track_a1', kind: 'audio', name: 'Audio 1', clips: [], muted: false, hidden: false },
  ];
}

export function createProject(formatId: FormatPreset['id'], opts: { name?: string; fps?: Rational; id?: string; now?: Date } = {}): Project {
  const preset = getPreset(formatId);
  return {
    id: opts.id ?? newId('proj'),
    version: PROJECT_SCHEMA_VERSION,
    name: opts.name?.trim() || 'Untitled project',
    createdAt: (opts.now ?? new Date()).toISOString(),
    settings: {
      width: preset.width,
      height: preset.height,
      fps: opts.fps ?? preset.fps,
      sampleRate: 48_000,
      background: '#000000',
      formatId,
    },
    assets: {},
    tracks: defaultTracks(),
    markers: [],
    luts: {},
    compounds: {},
  };
}
