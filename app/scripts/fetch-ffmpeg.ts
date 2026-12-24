// Stages the FFmpeg that the Windows installer bundles into app/build/ffmpeg (ffmpeg.exe,
// ffprobe.exe, their DLLs, the licence and where to get the source). The build is pinned in
// scripts/ffmpeg-build.json by release, file name and SHA-256; the download is cached in
// FRAMEFORGE_CACHE (default app/build-cache) and refused if the checksum differs.
//   node scripts/fetch-ffmpeg.ts            stage the pinned build
//   node scripts/fetch-ffmpeg.ts --latest   print the newest matching build, to update the pin
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { unzipSync } from 'fflate';

const appDir = join(import.meta.dirname, '..');
const pin = JSON.parse(readFileSync(join(import.meta.dirname, 'ffmpeg-build.json'), 'utf8')) as { version: string; release: string; asset: string; sha256: string };
const REPO = 'GyanD/codexffmpeg';

if (process.argv.includes('--latest')) {
  const releases = await (await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers: { accept: 'application/vnd.github+json' } })).json() as Array<{ tag_name: string; assets: Array<{ name: string; digest?: string }> }>;
  // Version tags (9.1, 9.0.2…) are kept; the dated git builds are not.
  const r = releases.find((x) => /^\d+(\.\d+)+$/.test(x.tag_name));
  const a = r?.assets.find((x) => x.name === `ffmpeg-${r.tag_name}-full_build-shared.zip`);
  if (!r || !a) throw new Error('No versioned full shared build found');
  console.log(JSON.stringify({ version: r.tag_name, release: r.tag_name, asset: a.name, sha256: a.digest?.replace(/^sha256:/, '') }, null, 2));
  process.exit(0);
}

const cacheDir = process.env.FRAMEFORGE_CACHE ?? join(appDir, 'build-cache');
const zipPath = join(cacheDir, pin.asset);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

let zip: Buffer | null = existsSync(zipPath) ? readFileSync(zipPath) : null;
if (zip && sha(zip) !== pin.sha256) { console.log('Cached FFmpeg zip has the wrong checksum; downloading again.'); zip = null; }
if (!zip) {
  const url = `https://github.com/${REPO}/releases/download/${pin.release}/${pin.asset}`;
  console.log(`Downloading ${pin.asset}…`);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`${res.status} for ${url}. Check the release still exists, or run "node scripts/fetch-ffmpeg.ts --latest" and update scripts/ffmpeg-build.json.`);
  }
  zip = Buffer.from(await res.arrayBuffer());
  if (sha(zip) !== pin.sha256) throw new Error(`Checksum mismatch for ${pin.asset}: got ${sha(zip)}`);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(zipPath, zip);
}

const out = join(appDir, 'build', 'ffmpeg');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const files = unzipSync(zip, { filter: (f) => /\/bin\/(ffmpeg|ffprobe)\.exe$|\/bin\/[^/]+\.dll$|^[^/]+\/(LICENSE|README\.txt)$/i.test(f.name) });
for (const [name, data] of Object.entries(files)) {
  const file = basename(name);
  writeFileSync(join(out, file === 'LICENSE' ? 'LICENSE.txt' : file === 'README.txt' ? 'BUILD-INFO.txt' : file), data);
}
if (!existsSync(join(out, 'ffmpeg.exe')) || !existsSync(join(out, 'ffprobe.exe'))) throw new Error('The zip has no ffmpeg.exe / ffprobe.exe in bin/');

// What FrameForge uses: filters for captions, stabilisation, noise reduction and silences, and
// the encoders the export fallback offers (src/main/exportFiles.ts).
const ff = (arg: string) => execFileSync(join(out, 'ffmpeg.exe'), ['-hide_banner', arg], { maxBuffer: 8 << 20 }).toString();
const filters = ff('-filters'), encoders = ff('-encoders');
for (const f of ['whisper', 'vidstabdetect', 'vidstabtransform', 'afftdn', 'silencedetect', 'atempo']) {
  if (!new RegExp(`\\s${f}\\s`).test(filters)) throw new Error(`This FFmpeg build has no ${f} filter`);
}
for (const e of ['libx264', 'libx265', 'libvpx-vp9', 'libsvtav1', 'libaom-av1', 'aac', 'libopus', 'libmp3lame']) {
  if (!new RegExp(`\\s${e}\\s`).test(encoders)) throw new Error(`This FFmpeg build has no ${e} encoder`);
}
const version = execFileSync(join(out, 'ffmpeg.exe'), ['-hide_banner', '-version']).toString().split('\n')[0]!.split(' Copyright')[0]!.trim();
writeFileSync(join(out, 'SOURCE.txt'), [
  `FrameForge bundles ${version}`,
  `Build: https://github.com/${REPO}/releases/tag/${pin.release} (${pin.asset}, SHA-256 ${pin.sha256}), made by https://www.gyan.dev/ffmpeg/builds/`,
  'Licence: GNU General Public License version 3 (see LICENSE.txt), the same licence as FrameForge.',
  `FFmpeg source code: https://github.com/FFmpeg/FFmpeg/tree/n${pin.version}`,
  'The libraries built into it, with their versions and sources, are listed in BUILD-INFO.txt.',
  '',
].join('\r\n'));
console.log(`Staged ${version} in build/ffmpeg (${Object.keys(files).length} files).`);
