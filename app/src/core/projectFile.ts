/**
 * The .ffproj file format: a JSON document wrapping the project model. Files are validated in full
 * on open so a damaged or hand-edited file produces a clear error instead of a broken editor.
 */
import { z } from 'zod';
import { HSL_RANGES, mediaClipDefaults, type Project } from './model';
import { PROJECT_SCHEMA_VERSION } from './project';

export const PROJECT_FILE_FORMAT = 'frameforge-project';
export const PROJECT_EXTENSION = 'ffproj';

const int = z.number().int();
const us = int.min(0);
const finite = z.number().finite();
const color = z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/);

const keyframe = z.object({ t: int, value: finite, easing: z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'hold']) });
const animated = z.object({ value: finite, keyframes: z.array(keyframe).optional() });
const transform = z.object({ x: animated, y: animated, scale: animated, rotation: animated, opacity: animated });
const effects = z.object({
  brightness: finite, contrast: finite, saturation: finite, temperature: finite, blur: finite, vignette: finite,
});
const transition = z.object({
  type: z.enum(['dissolve', 'dipBlack', 'dipWhite', 'slideLeft', 'slideUp', 'zoomIn', 'wipeLeft', 'slideRight', 'slideDown', 'zoomOut', 'spin', 'blur', 'circle', 'glitch', 'lightLeak']),
  duration: us,
});
const motionType = z.enum(['none', 'fade', 'zoomIn', 'zoomOut', 'slideLeft', 'slideRight', 'slideUp', 'slideDown', 'spin', 'pop']);
const motion = z.object({
  in: z.object({ type: motionType, duration: us }), out: z.object({ type: motionType, duration: us }),
  loop: z.object({ type: z.enum(['none', 'kenBurns', 'pulse', 'wiggle', 'bounce', 'float', 'spin']), speed: finite.min(0.1).max(10) }),
  motionBlur: finite.min(0).max(1),
});
const fx = z.object({
  id: z.string().min(1), type: z.enum(['rgbSplit', 'glitch', 'vhs', 'grain', 'bars', 'lightLeak', 'flare', 'flash', 'shake', 'zoomPulse']),
  amount: finite.min(0).max(1), speed: finite.min(0).max(1),
});

const c01 = finite.min(0).max(1);
const c11 = finite.min(-1).max(1);
const wheel = z.object({ x: c11, y: c11, level: c11 });
const curve = z.array(z.tuple([c01, c01])).min(2).max(16);
const grade = z.object({
  exposure: c11, tint: c11, highlights: c11, shadows: c11, lift: wheel, gamma: wheel, gain: wheel,
  hsl: z.object(Object.fromEntries(HSL_RANGES.map((r) => [r, z.object({ h: c11, s: c11, l: c11 })])) as Record<(typeof HSL_RANGES)[number], z.ZodObject<{ h: typeof c11; s: typeof c11; l: typeof c11 }>>),
  curves: z.object({ master: curve, red: curve, green: curve, blue: curve }),
  lut: z.object({ id: z.string().min(1), intensity: c01 }).nullable(),
});
const crop = z.object({ left: c01, top: c01, right: c01, bottom: c01 });
const mask = z.object({
  shape: z.enum(['none', 'rectangle', 'ellipse', 'linear', 'mirror']), x: c11, y: c11, width: finite.min(0).max(2), height: finite.min(0).max(2),
  rotation: finite, feather: c01, invert: z.boolean(),
});
const chroma = z.object({ enabled: z.boolean(), color, similarity: c01, smoothness: c01, spill: c01 });
const speedPoint = z.object({ u: c01, speed: finite.min(0.01).max(100) });

const base = { id: z.string().min(1), start: us, duration: us.min(1), transform, motion: motion.optional() };
const mediaClip = z.object({
  ...base, type: z.literal('media'), assetId: z.string().min(1), in: us, volume: finite.min(0), fadeIn: us, fadeOut: us,
  speed: finite.min(0.01).max(100), muted: z.boolean(), effects, transitionIn: transition.optional(),
  grade, crop, mask, chroma, blend: z.enum(['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'add', 'difference']),
  reverse: z.boolean(), ramp: z.array(speedPoint).min(2).max(16).nullable(), volumeKeys: z.array(keyframe).optional(),
  fx: z.array(fx).max(16), denoise: finite.min(0).max(1), voice: z.enum(['none', 'deep', 'chipmunk', 'robot', 'echo', 'radio', 'telephone', 'hall']),
  enhance: z.boolean(), stabilize: finite.min(0).max(1), removeBg: z.boolean(),
});
const textAnim = z.object({ type: z.enum(['none', 'fade', 'pop', 'slideUp', 'typewriter']), duration: us });
const textStyle = z.object({
  font: z.string().regex(/^(instrument|anton|lora|caveat|pack:[\w.-]{1,80}\/[\w.-]{1,80})$/), size: finite.positive(), weight: int, color,
  align: z.enum(['left', 'center', 'right']), outlineColor: color, outlineWidth: finite.min(0), box: z.boolean(), boxColor: color, shadow: z.boolean(),
});
const textClip = z.object({
  ...base, type: z.literal('text'),
  text: z.object({ content: z.string(), style: textStyle, animIn: textAnim, animOut: textAnim, words: z.array(z.object({ start: us, end: us })).max(2000).optional() }),
});
const compoundClip = z.object({ ...base, type: z.literal('compound'), compoundId: z.string().min(1), in: us, volume: finite.min(0), muted: z.boolean() });
const track = z.object({
  id: z.string().min(1), kind: z.enum(['video', 'audio', 'caption']), name: z.string(), muted: z.boolean(), hidden: z.boolean(),
  clips: z.array(z.discriminatedUnion('type', [mediaClip, textClip, compoundClip])),
  caption: z.object({ template: z.string(), style: textStyle, y: c11, anim: textAnim.shape.type, highlight: color.nullable().optional() }).optional(),
});
const asset = z.object({
  id: z.string().min(1), kind: z.enum(['video', 'audio', 'image']), name: z.string(), path: z.string(), size: int.min(0), hash: z.string(),
  alpha: z.literal('packed').optional(), placeholder: z.boolean().optional(),
  media: z.object({
    durationUs: us, hasVideo: z.boolean(), hasAudio: z.boolean(), width: int.optional(), height: int.optional(), fps: finite.optional(),
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(), videoCodec: z.string().optional(),
    audioCodec: z.string().optional(), sampleRate: int.optional(), channels: int.optional(), bitRate: finite.optional(),
  }),
});
const project = z.object({
  id: z.string().min(1), version: int, name: z.string(), createdAt: z.string(),
  settings: z.object({
    width: int.min(16).max(8192), height: int.min(16).max(8192), fps: z.object({ num: int.positive(), den: int.positive() }),
    sampleRate: int.positive(), background: color, formatId: z.enum(['vertical', 'landscape', 'square', 'portrait', 'custom']),
  }),
  assets: z.record(z.string(), asset),
  tracks: z.array(track).min(1),
  markers: z.array(z.object({ id: z.string().min(1), t: us, label: z.string(), color: z.enum(['gold', 'blue', 'green', 'red']) })),
  luts: z.record(z.string(), z.object({ id: z.string().min(1), name: z.string(), path: z.string().min(1) })),
  compounds: z.record(z.string(), z.object({ id: z.string().min(1), name: z.string(), duration: us.min(1), tracks: z.array(track).max(64) })),
});
const file = z.object({ format: z.literal(PROJECT_FILE_FORMAT), version: int, savedAt: z.string(), project });

export function serializeProject(p: Project, now = new Date()): string {
  return JSON.stringify({ format: PROJECT_FILE_FORMAT, version: PROJECT_SCHEMA_VERSION, savedAt: now.toISOString(), project: p }, null, 1);
}

export class ProjectFileError extends Error {}

/** Bring older files up to the current schema (each step only adds fields, with neutral defaults). */
function migrate(doc: { version: number; project?: Record<string, unknown> }): unknown {
  const p = doc.project as { markers?: unknown; luts?: unknown; compounds?: unknown; tracks?: Array<{ clips?: Array<Record<string, unknown>> }> } | undefined;
  if (!p || doc.version >= PROJECT_SCHEMA_VERSION) return doc;
  p.markers ??= [];
  p.luts ??= {};
  p.compounds ??= {};
  for (const t of p.tracks ?? []) for (const c of t.clips ?? []) if (c.type === 'media') for (const [k, v] of Object.entries(mediaClipDefaults())) c[k] ??= v;
  return doc;
}

/** Parse and validate a .ffproj document; throws ProjectFileError with a readable message. */
export function parseProject(text: string): Project {
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new ProjectFileError("This file isn't a FrameForge project (it isn't valid JSON)"); }
  const head = z.object({ format: z.string(), version: z.number() }).safeParse(json);
  if (!head.success || head.data.format !== PROJECT_FILE_FORMAT) throw new ProjectFileError("This file isn't a FrameForge project");
  if (head.data.version > PROJECT_SCHEMA_VERSION) throw new ProjectFileError('This project was saved by a newer version of FrameForge. Update the app to open it.');
  const parsed = file.safeParse(migrate(json as { version: number; project?: Record<string, unknown> }));
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new ProjectFileError(`This project file is damaged (${issue.path.join('.') || 'root'}: ${issue.message})`);
  }
  const p = parsed.data.project as Project;
  // Referential integrity: every media clip points at an asset, every compound clip at a group,
  // and groups don't contain themselves.
  const check = (tracks: Project['tracks'], inside: string[]) => {
    for (const t of tracks) for (const c of t.clips) {
      if (c.type === 'media' && !p.assets[c.assetId]) throw new ProjectFileError(`This project file is damaged (clip ${c.id} uses missing media ${c.assetId})`);
      if (c.type === 'compound') {
        const g = p.compounds[c.compoundId];
        if (!g) throw new ProjectFileError(`This project file is damaged (clip ${c.id} uses a missing compound clip)`);
        if (inside.includes(g.id) || inside.length > 8) throw new ProjectFileError('This project file is damaged (a compound clip contains itself)');
        check(g.tracks, [...inside, g.id]);
      }
    }
  };
  check(p.tracks, []);
  for (const a of Object.values(p.assets)) if (!a.path && !a.placeholder) throw new ProjectFileError(`This project file is damaged (media ${a.id} has no file)`);
  p.version = PROJECT_SCHEMA_VERSION;
  return p;
}
