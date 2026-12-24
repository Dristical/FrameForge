/**
 * Asset packs (.ffpack): a zip archive with a `pack.json` manifest at its root and the files it
 * lists. Packs add stickers (PNG, WebP or Lottie JSON), LUTs, fonts, sounds, text styles, looks
 * and templates to the library. Format guide: docs/packs/PACK_FORMAT.md.
 */
import { z } from 'zod';

export const PACK_FORMAT = 'frameforge-pack';
export const PACK_FORMAT_VERSION = 1;
export const PACK_EXTENSION = 'ffpack';
export const TEMPLATE_FORMAT = 'frameforge-template';
/** The editable pack that holds what the user adds themselves. */
export const USER_PACK_ID = 'my-library';

/** Install limits (an archive outside these is refused before anything is written). */
export const PACK_LIMITS = { archiveBytes: 300 * 1024 * 1024, totalBytes: 500 * 1024 * 1024, fileBytes: 100 * 1024 * 1024, files: 1000, items: 2000 };

/** Allowed file extensions for each item type that has a file. */
export const PACK_FILE_TYPES = {
  sticker: ['png', 'webp', 'json'],
  lut: ['cube'],
  font: ['ttf', 'otf', 'woff', 'woff2'],
  sound: ['wav', 'mp3', 'ogg', 'flac', 'm4a'],
  template: ['fftemplate'],
} as const;
export type PackFileItemType = keyof typeof PACK_FILE_TYPES;
export const ALLOWED_PACK_EXTENSIONS = new Set<string>([...Object.values(PACK_FILE_TYPES).flat(), 'json', 'md', 'txt']);

const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, 'use lowercase letters, digits, dots, dashes or underscores');
/** A relative path inside the pack: forward slashes, no `..`, no leading slash or drive. */
export const packPath = z.string().max(200).regex(/^(?!\/)(?![a-zA-Z]:)(?!.*(^|\/)\.\.(\/|$))[\w ./()-]+$/, 'not a safe file path');
const name = z.string().trim().min(1).max(80);
const color = z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/);
const c11 = z.number().min(-1).max(1);
const wheel = z.object({ x: c11, y: c11, level: c11 }).partial();

export const textStyleSchema = z.object({
  /** Bundled font id, or `pack:self/<itemId>` for a font in the same pack. */
  font: z.string().regex(/^(instrument|anton|lora|caveat|pack:[\w.-]{1,80}\/[\w.-]{1,80})$/),
  size: z.number().min(8).max(600), weight: z.number().int().min(100).max(900), color,
  align: z.enum(['left', 'center', 'right']), outlineColor: color, outlineWidth: z.number().min(0).max(60), box: z.boolean(), boxColor: color, shadow: z.boolean(),
});
const anim = z.object({ type: z.enum(['none', 'fade', 'pop', 'slideUp', 'typewriter']), duration: z.number().int().min(0).max(10_000_000) });
const effects = z.object({ brightness: c11, contrast: c11, saturation: c11, temperature: c11, blur: z.number().min(0).max(1), vignette: z.number().min(0).max(1) });
const grade = z.object({ exposure: c11, tint: c11, highlights: c11, shadows: c11, lift: wheel, gamma: wheel, gain: wheel }).partial();

const fileItem = <T extends PackFileItemType>(type: T) => z.object({ id, type: z.literal(type), name, file: packPath });
export const packItemSchema = z.discriminatedUnion('type', [
  fileItem('sticker'),
  fileItem('lut'),
  fileItem('font').extend({ weight: z.number().int().min(100).max(900).optional() }),
  fileItem('sound'),
  fileItem('template').extend({ description: z.string().max(200).optional() }),
  z.object({ id, type: z.literal('textStyle'), name, style: textStyleSchema, animIn: anim.optional(), animOut: anim.optional(), sample: z.string().max(60).optional() }),
  z.object({ id, type: z.literal('look'), name, effects, grade: grade.optional() }),
]);
export type PackItem = z.infer<typeof packItemSchema>;
export type PackItemType = PackItem['type'];

export const packManifestSchema = z.object({
  format: z.literal(PACK_FORMAT),
  formatVersion: z.number().int().min(1).max(PACK_FORMAT_VERSION),
  id,
  name,
  version: z.string().regex(/^\d+\.\d+\.\d+$/, 'use a version like 1.0.0'),
  author: name,
  /** SPDX licence identifier for everything in the pack, e.g. CC0-1.0, CC-BY-4.0, OFL-1.1. */
  licence: z.string().min(2).max(60),
  description: z.string().max(400).optional(),
  homepage: z.string().url().max(200).optional(),
  items: z.array(packItemSchema).max(PACK_LIMITS.items),
}).superRefine((m, ctx) => {
  const seen = new Set<string>();
  m.items.forEach((it, i) => {
    if (seen.has(it.id)) ctx.addIssue({ code: 'custom', path: ['items', i, 'id'], message: `duplicate item id "${it.id}"` });
    seen.add(it.id);
    if ('file' in it) {
      const ext = it.file.split('.').pop()!.toLowerCase();
      if (!(PACK_FILE_TYPES[it.type as PackFileItemType] as readonly string[]).includes(ext)) ctx.addIssue({ code: 'custom', path: ['items', i, 'file'], message: `a ${it.type} can't be a .${ext} file` });
    }
  });
});
export type PackManifest = z.infer<typeof packManifestSchema>;

/** A pack as the renderer sees it: file items carry absolute paths on this computer. */
export interface InstalledPack {
  id: string;
  name: string;
  version: string;
  author: string;
  licence: string;
  description?: string;
  homepage?: string;
  /** The user's own editable library. */
  user: boolean;
  items: Array<PackItem & { path?: string }>;
}

/** What the user can add to their own library from a file. */
export type UserFileKind = 'sticker' | 'lut' | 'font' | 'sound';

/** Readable first problem in a manifest. */
export function manifestProblem(err: z.ZodError): string {
  const i = err.issues[0]!;
  return `${i.path.join('.') || 'pack.json'}: ${i.message}`;
}

/** Replace `pack:self/` in a text style's font with the pack's real id. */
export const resolveSelfFont = (font: string, packId: string) => font.replace(/^pack:self\//, `pack:${packId}/`);
