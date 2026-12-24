// Installs dist/FrameForge-Setup-<version>.exe silently into a temporary folder, checks the files
// a clean machine needs, runs E2E specs against the installed FrameForge.exe (with FFmpeg hidden
// from its PATH, so the bundled copy must work), then uninstalls it again.
//   node scripts/test-installer.ts [spec ...]    default: launch, export, phase8, phase9
// The silent install adds a Start-menu entry and desktop shortcut for the current user until the
// uninstaller runs at the end.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const appDir = join(import.meta.dirname, '..');
const { version } = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')) as { version: string };
const setup = join(appDir, 'dist', `FrameForge-Setup-${version}.exe`);
if (!existsSync(setup)) throw new Error(`No installer at ${setup}: run "npm run dist" first`);

const dir = mkdtempSync(join(tmpdir(), 'frameforge-install-'));
console.log(`Installing ${setup} into ${dir}…`);
// NSIS: /S is silent, /D= must come last and is taken verbatim.
const inst = spawnSync(setup, ['/S', `/D=${dir}`], { stdio: 'inherit', windowsVerbatimArguments: true });
if (inst.status !== 0) throw new Error(`Installer exited with ${inst.status}`);

const exe = join(dir, 'FrameForge.exe');
const uninstaller = join(dir, 'Uninstall FrameForge.exe');
let failed = false;
try {
  for (const f of [exe, uninstaller, 'resources/app.asar', 'resources/ffmpeg/ffmpeg.exe', 'resources/ffmpeg/ffprobe.exe', 'resources/ffmpeg/SOURCE.txt',
    'resources/LICENSE.txt', 'resources/THIRD_PARTY_NOTICES.md', 'resources/THIRD_PARTY_LICENSES.txt', 'resources/app.asar.unpacked/node_modules/onnxruntime-node']) {
    const p = f.includes(':') ? f : join(dir, f);
    if (!existsSync(p)) throw new Error(`Missing after install: ${f}`);
  }
  console.log('Installed files are all there.');
  const specs = process.argv.slice(2).length ? process.argv.slice(2) : ['launch', 'export', 'phase8', 'phase9'];
  const r = spawnSync('npx', ['playwright', 'test', ...specs.map((s) => `tests/e2e/${s}.spec.ts`), '--reporter=line'], {
    cwd: appDir, stdio: 'inherit', shell: true, env: { ...process.env, FRAMEFORGE_APP_EXE: exe },
  });
  failed = r.status !== 0;
} finally {
  console.log('Uninstalling…');
  if (existsSync(uninstaller)) {
    // _?= runs the uninstaller in place, so it finishes before we remove the folder.
    const u = spawnSync(uninstaller, ['/S', `_?=${dir}`], { stdio: 'inherit', windowsVerbatimArguments: true });
    if (u.status !== 0) console.error(`Uninstaller exited with ${u.status}`);
  }
  rmSync(dir, { recursive: true, force: true });
}
if (failed) { console.error('E2E against the installed app failed.'); process.exit(1); }
console.log('Installed app passed.');
