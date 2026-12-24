// Collects the licence text of every production npm dependency (including the ones Vite bundles
// into the renderer, whose node_modules copies the installer leaves out) into
// app/build/THIRD_PARTY_LICENSES.txt, which the installer ships in resources/.
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const appDir = join(import.meta.dirname, '..');
const dirs = execSync('npm ls --omit=dev --all --parseable', { cwd: appDir, encoding: 'utf8', maxBuffer: 16 << 20 })
  .split(/\r?\n/).filter((d) => d && d !== appDir && d.includes('node_modules'));

const seen = new Set<string>();
const parts: string[] = [];
const missing: string[] = [];
for (const dir of [...new Set(dirs)].sort()) {
  const pkgFile = join(dir, 'package.json');
  if (!existsSync(pkgFile)) continue;
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8')) as { name: string; version: string; license?: string | { type: string } };
  const id = `${pkg.name}@${pkg.version}`;
  if (seen.has(id)) continue;
  seen.add(id);
  const licence = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? 'unknown';
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying|notice)(\.(md|txt|markdown))?$/i.test(f));
  const text = file ? readFileSync(join(dir, file), 'utf8').trim() : null;
  if (!text) missing.push(id);
  parts.push(`${'='.repeat(78)}\n${id} (${licence})\n${'='.repeat(78)}\n\n${text ?? `No licence file in the package; its package.json declares ${licence}.`}\n`);
}
mkdirSync(join(appDir, 'build'), { recursive: true });
writeFileSync(join(appDir, 'build', 'THIRD_PARTY_LICENSES.txt'),
  `Licences of the open-source packages included in FrameForge.\nElectron's and Chromium's licences are in LICENSE.electron.txt and LICENSES.chromium.html next to FrameForge.exe; FFmpeg's are in resources/ffmpeg.\n\n${parts.join('\n')}`);
console.log(`Wrote build/THIRD_PARTY_LICENSES.txt (${seen.size} packages${missing.length ? `; no licence file in: ${missing.join(', ')}` : ''})`);
