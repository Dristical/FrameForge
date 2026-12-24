import type { Asset } from '@core/model';
import { createProject } from '@core/project';
import { emptyHistory, type DocState } from '@core/history';

export const S = 1_000_000;

export function asset(id: string, kind: Asset['kind'], seconds: number): Asset {
  return {
    id, kind, name: `${id}.${kind === 'image' ? 'png' : 'mp4'}`, path: `C:/media/${id}`, size: 1, hash: id,
    media: { durationUs: kind === 'image' ? 0 : seconds * S, hasVideo: kind !== 'audio', hasAudio: kind !== 'image', width: 1920, height: 1080 },
  };
}

export function doc(): DocState {
  return { project: createProject('landscape', { id: 'p', now: new Date(0) }), history: emptyHistory() };
}
