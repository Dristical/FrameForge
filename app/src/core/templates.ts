/**
 * Templates: a finished edit with its media taken out. Every media file becomes a *slot* (a
 * placeholder asset) that keeps its place, timing, effects, text and animation; you fill the slots
 * with your own media. Templates are JSON (.fftemplate) and can ship in asset packs.
 */
import { addAssets, insertClip, insertText, setTransition } from './commands';
import { produce } from 'immer';
import { isMedia, type Asset, type AssetId, type MediaClip, type Project, type Track } from './model';
import { createProject, newId, PROJECT_SCHEMA_VERSION } from './project';
import { parseProject, PROJECT_FILE_FORMAT } from './projectFile';
import { TEXT_PRESETS } from './text';
import { CommandError, type Command } from './history';
import type { Micros } from './time';

export const TEMPLATE_FILE_FORMAT = 'frameforge-template';
export const TEMPLATE_EXTENSION = 'fftemplate';

export interface Template {
  name: string;
  description?: string;
  project: Project;
}

const allTracks = (p: Pick<Project, 'tracks' | 'compounds'>): Track[] => [...p.tracks, ...Object.values(p.compounds).flatMap((g) => g.tracks)];

/** Clips that use an asset, anywhere (inside compound clips too). */
const clipsUsing = (p: Project, assetId: AssetId): MediaClip[] => allTracks(p).flatMap((t) => t.clips).filter((c): c is MediaClip => isMedia(c) && c.assetId === assetId);

/** Empty slots the project still has, in timeline order. */
export function templateSlots(p: Project): Asset[] {
  return Object.values(p.assets).filter((a) => a.placeholder && clipsUsing(p, a.id).length > 0)
    .sort((a, b) => Math.min(...clipsUsing(p, a.id).map((c) => c.start)) - Math.min(...clipsUsing(p, b.id).map((c) => c.start)));
}

const SLOT_WORD = { video: 'Video', image: 'Photo', audio: 'Audio' } as const;

/** Turn a project into a template: media become numbered slots; LUT files are left out. */
export function makeTemplate(p: Project, name: string, description?: string): Template {
  const project = structuredClone(p);
  project.name = name;
  project.luts = {};
  for (const t of allTracks(project)) for (const c of t.clips) if (isMedia(c)) c.grade.lut = null;
  const used = Object.values(project.assets).filter((a) => clipsUsing(project, a.id).length > 0)
    .sort((a, b) => Math.min(...clipsUsing(project, a.id).map((c) => c.start)) - Math.min(...clipsUsing(project, b.id).map((c) => c.start)));
  const counts: Record<string, number> = {};
  const assets: Record<string, Asset> = {};
  for (const a of used) {
    counts[a.kind] = (counts[a.kind] ?? 0) + 1;
    assets[a.id] = {
      id: a.id, kind: a.kind, name: a.placeholder ? a.name : `${SLOT_WORD[a.kind]} ${counts[a.kind]}`, path: '', size: 0, hash: '', placeholder: true,
      media: { durationUs: a.media.durationUs, hasVideo: a.media.hasVideo, hasAudio: a.media.hasAudio, width: a.media.width, height: a.media.height },
    };
  }
  project.assets = assets;
  return { name, description, project };
}

export function serializeTemplate(t: Template): string {
  return JSON.stringify({ format: TEMPLATE_FILE_FORMAT, version: PROJECT_SCHEMA_VERSION, name: t.name, description: t.description, project: t.project });
}

/** Parse and check a .fftemplate document (same checks as a project file, and no real files). */
export function parseTemplate(text: string): Template {
  let json: { format?: unknown; version?: unknown; name?: unknown; description?: unknown; project?: unknown };
  try { json = JSON.parse(text); } catch { throw new Error("This isn't a FrameForge template (it isn't valid JSON)"); }
  if (json.format !== TEMPLATE_FILE_FORMAT || typeof json.name !== 'string' || typeof json.version !== 'number') throw new Error("This isn't a FrameForge template");
  let project: Project;
  try {
    project = parseProject(JSON.stringify({ format: PROJECT_FILE_FORMAT, version: json.version, savedAt: new Date(0).toISOString(), project: json.project }));
  } catch (err) {
    throw new Error(`This template is damaged: ${(err as Error).message.replace(/^This project file is damaged ?/, '')}`, { cause: err });
  }
  if (Object.values(project.assets).some((a) => !a.placeholder)) throw new Error('This template is damaged (it refers to files on another computer)');
  return { name: json.name.slice(0, 80), description: typeof json.description === 'string' ? json.description.slice(0, 200) : undefined, project };
}

/** A new project from a template. */
export function projectFromTemplate(t: Template, opts: { id?: string; now?: Date } = {}): Project {
  const p = structuredClone(t.project);
  p.id = opts.id ?? newId('project');
  p.createdAt = (opts.now ?? new Date()).toISOString();
  p.name = t.name;
  return p;
}

/**
 * Put real media into a slot: every clip using the slot switches to it (keeping place, timing and
 * looks), shortened if the new media is shorter. Video and photo slots take video or photos; audio
 * slots take audio.
 */
export const fillSlot = (slotId: AssetId, assetId: AssetId): Command => ({
  label: 'Fill template slot',
  apply(p) {
    const slot = p.assets[slotId], asset = p.assets[assetId];
    if (!slot?.placeholder) throw new CommandError('That slot is already filled');
    if (!asset || asset.placeholder) throw new CommandError('Choose imported media to fill the slot');
    if ((slot.kind === 'audio') !== (asset.kind === 'audio')) throw new CommandError(slot.kind === 'audio' ? 'This slot needs audio' : 'This slot needs a video or photo');
    for (const t of allTracks(p as Project)) {
      for (const c of t.clips) {
        if (!isMedia(c as MediaClip) || (c as MediaClip).assetId !== slotId) continue;
        const m = c as MediaClip;
        m.assetId = assetId;
        m.in = 0;
        if (asset.kind !== 'image') {
          const room = Math.floor(asset.media.durationUs / m.speed);
          if (room < m.duration) m.duration = Math.max(1, room);
        }
      }
    }
    delete p.assets[slotId];
  },
});

// ---------------------------------------------------------------- built-in templates (original, CC0)

function slotAsset(id: string, name: string, kind: Asset['kind'], seconds: number, w = 1080, h = 1920): Asset {
  return { id, kind, name, path: '', size: 0, hash: '', placeholder: true, media: { durationUs: seconds * 1e6, hasVideo: kind !== 'audio', hasAudio: kind !== 'image', width: w, height: h } };
}

const S = 1_000_000;
const preset = (id: string) => TEXT_PRESETS.find((t) => t.id === id)!;

function build(name: string, slots: Asset[], steps: Command[]): Project {
  const base = createProject('vertical', { name, id: 'template', now: new Date(0) });
  return produce(base, (d) => { for (const c of [addAssets(slots), ...steps]) c.apply(d); });
}

let textN = 0;
function textStep(id: string, content: string, at: Micros, duration: Micros, y?: number): Command {
  const p = preset(id);
  textN++;
  return insertText({ ...structuredClone(p.spec), content }, { at, duration, y: y ?? p.y, clipId: `text${textN}`, newTrackId: `texttrack${textN}` });
}

const dissolve = { type: 'dissolve', duration: 500_000 } as const;

export interface BuiltinTemplate { id: string; name: string; description: string; template: () => Template }

const tpl = (id: string, name: string, description: string, slots: Asset[], steps: () => Command[]): BuiltinTemplate =>
  ({ id, name, description, template: () => ({ name, description, project: build(name, slots, steps()) }) });

export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  tpl('quick-story', 'Quick story', 'Three shots with dissolves, a title and a closing line',
    [slotAsset('slot1', 'Video 1', 'video', 3), slotAsset('slot2', 'Video 2', 'video', 3), slotAsset('slot3', 'Video 3', 'video', 3)], () => [
      insertClip('slot1', { clipId: 'clip1' }), insertClip('slot2', { clipId: 'clip2' }), insertClip('slot3', { clipId: 'clip3' }),
      setTransition('clip2', dissolve), setTransition('clip3', dissolve),
      textStep('title', 'Your story', 0, 2 * S),
      textStep('subtitle', 'Follow for part two', 6 * S, 3 * S),
    ]),
  tpl('before-after', 'Before and after', 'Two shots with a wipe and labels',
    [slotAsset('before', 'Before', 'video', 3), slotAsset('after', 'After', 'video', 3)], () => [
      insertClip('before', { clipId: 'clip1' }), insertClip('after', { clipId: 'clip2' }),
      setTransition('clip2', { type: 'wipeLeft', duration: 600_000 }),
      textStep('caption', 'BEFORE', 0, 3 * S, -0.3),
      textStep('caption', 'AFTER', 3 * S, 3 * S, -0.3),
    ]),
  tpl('top-three', 'Top 3 countdown', 'A title card, then three numbered shots that slide in',
    [slotAsset('n3', 'Number 3', 'video', 3), slotAsset('n2', 'Number 2', 'video', 3), slotAsset('n1', 'Number 1', 'video', 3)], () => [
      insertClip('n3', { clipId: 'clip1', at: 2 * S }), insertClip('n2', { clipId: 'clip2' }), insertClip('n1', { clipId: 'clip3' }),
      setTransition('clip2', { type: 'slideLeft', duration: 400_000 }), setTransition('clip3', { type: 'slideLeft', duration: 400_000 }),
      textStep('title', 'Top 3', 0, 2 * S),
      textStep('caption', '3', 2 * S, 3 * S, -0.32), textStep('caption', '2', 5 * S, 3 * S, -0.32), textStep('caption', '1', 8 * S, 3 * S, -0.32),
    ]),
];

/** Every item of the project the user hasn't filled yet, for export checks. */
export const unfilledSlots = (p: Project) => templateSlots(p).length;
