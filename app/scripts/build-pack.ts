// Builds an installable .ffpack from a pack source folder (a pack.json plus the files it lists),
// checking it the same way FrameForge does when installing. Usage:
//   node scripts/build-pack.ts <pack folder> [output.ffpack]
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { zipSync, type Zippable } from 'fflate';
// @ts-expect-error -- Node runs this file directly (type stripping), which needs the .ts extension.
import { ALLOWED_PACK_EXTENSIONS, PACK_EXTENSION, PACK_LIMITS, manifestProblem, packManifestSchema } from '../src/shared/packs.ts';

const [src, outArg] = process.argv.slice(2);
if (!src) throw new Error('Usage: node scripts/build-pack.ts <pack folder> [output.ffpack]');
const root = resolve(src);
const fail = (msg: string): never => { console.error(`✗ ${msg}`); process.exit(1); };

const manifestPath = join(root, 'pack.json');
if (!existsSync(manifestPath)) fail(`No pack.json in ${root}`);
let raw: unknown;
try { raw = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch (err) { fail(`pack.json isn't valid JSON: ${String(err)}`); }
const parsed = packManifestSchema.safeParse(raw);
if (!parsed.success) fail(`pack.json: ${manifestProblem(parsed.error)}`);
const manifest = parsed.data as { id: string; name: string; version: string; items: Array<{ id: string; type: string; file?: string }> };

const files: Zippable = { 'pack.json': readFileSync(manifestPath) };
let total = 0;
const add = (rel: string) => {
  const ext = rel.split('.').pop()!.toLowerCase();
  if (!ALLOWED_PACK_EXTENSIONS.has(ext)) fail(`${rel}: .${ext} files can't go in a pack`);
  const abs = join(root, ...rel.split('/'));
  if (!existsSync(abs) || !statSync(abs).isFile()) fail(`${rel} is listed in pack.json but missing`);
  const bytes = readFileSync(abs);
  if (bytes.length > PACK_LIMITS.fileBytes) fail(`${rel} is larger than ${PACK_LIMITS.fileBytes / 1e6} MB`);
  total += bytes.length;
  files[rel] = bytes;
};

for (const item of manifest.items) {
  if (!item.file) continue;
  add(item.file);
  if (item.type === 'sticker' && item.file.endsWith('.json')) {
    const j = JSON.parse(readFileSync(join(root, ...item.file.split('/')), 'utf8')) as Record<string, unknown>;
    const ok = typeof j.fr === 'number' && j.fr > 0 && typeof j.op === 'number' && typeof j.ip === 'number' && j.op > j.ip && typeof j.w === 'number' && typeof j.h === 'number' && Array.isArray(j.layers);
    if (!ok) fail(`${item.file} isn't a Lottie animation (needs fr, ip, op, w, h and layers)`);
    if (JSON.stringify(j).includes('"x":"')) console.warn(`! ${item.file} uses expressions; FrameForge ignores them, so the sticker may not move as intended`);
  }
}
for (const extra of ['README.md', 'LICENSE.txt', 'LICENSE.md']) if (existsSync(join(root, extra))) add(extra);
if (total > PACK_LIMITS.totalBytes) fail('The pack is too large');

const zip = zipSync(files, { level: 9 });
const out = resolve(outArg ?? `${manifest.id}-${manifest.version}.${PACK_EXTENSION}`);
writeFileSync(out, zip);
console.log(`✓ ${manifest.name} ${manifest.version}: ${manifest.items.length} items, ${Object.keys(files).length} files → ${out} (${(zip.length / 1024).toFixed(1)} KB)`);
console.log(`  Source folder: ${basename(root)}`);
