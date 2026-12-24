/// <reference lib="dom" />
// Records the app tour for the guide video: drives the installed FrameForge (or the dev build)
// through the guide's steps on sample media, captures frames with Chromium's screencast, and
// writes build-cache/promo/tour/{frames/*.jpg, frames.txt (ffconcat), marks.json}.
// A cursor overlay (drawn by this script, not part of the app) glides to each control before
// it's clicked, so viewers can follow along.
//   node scripts/promo/record-tour.ts [path\to\FrameForge.exe]
import { _electron as electron, type Locator } from 'playwright';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const appDir = join(import.meta.dirname, '..', '..');
const media = join(appDir, 'build-cache', 'promo', 'media');
const outDir = join(appDir, 'build-cache', 'promo', 'tour');
const exe = process.argv[2] ?? join(process.env.LOCALAPPDATA!, 'Programs', 'FrameForge', 'FrameForge.exe');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(join(outDir, 'frames'), { recursive: true });

const userData = mkdtempSync(join(tmpdir(), 'frameforge-tour-'));
const app = await electron.launch({ executablePath: exe, args: [], env: { ...process.env, FRAMEFORGE_USER_DATA: userData, FRAMEFORGE_NO_CLOSE_PROMPT: '1' } as Record<string, string> });
const page = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]!; w.setContentSize(1920, 1080); w.center(); });
await page.setViewportSize({ width: 1920, height: 1080 });

// ------------------------------------------------------------ screencast
const cdp = await page.context().newCDPSession(page);
const frames: { file: string; t: number }[] = [];
const t0 = Date.now();
cdp.on('Page.screencastFrame', async (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
  const file = `${String(frames.length).padStart(5, '0')}.jpg`;
  frames.push({ file, t: Date.now() - t0 });
  writeFileSync(join(outDir, 'frames', file), Buffer.from(f.data, 'base64'));
  await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });

const marks: Record<string, number> = {};
const mark = (name: string) => { marks[name] = Date.now() - t0; console.log(`${(marks[name] / 1000).toFixed(1)} s  ${name}`); };
const hold = (ms: number) => page.waitForTimeout(ms);

// ------------------------------------------------------------ cursor overlay
// Built with DOM APIs (allowed by the app's CSP), sits above everything, ignores the pointer.
await page.evaluate(() => {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '28'); svg.setAttribute('height', '28'); svg.setAttribute('viewBox', '0 0 28 28');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M4 2 L4 22 L9.5 17 L13 25.5 L16.5 24 L13 15.8 L20.5 15.8 Z');
  path.setAttribute('fill', '#ffffff'); path.setAttribute('stroke', '#121318'); path.setAttribute('stroke-width', '1.6'); path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  const c = document.createElement('div');
  c.id = 'tour-cursor';
  Object.assign(c.style, { position: 'fixed', left: '0', top: '0', zIndex: '2147483647', pointerEvents: 'none', transform: 'translate(960px, 700px)', transition: 'transform 650ms cubic-bezier(.3,.7,.2,1)', filter: 'drop-shadow(0 2px 4px rgba(0,0,0,.5))' });
  c.appendChild(svg);
  document.documentElement.appendChild(c);
});
async function moveTo(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const b = (await target.boundingBox())!;
  const x = b.x + b.width / 2 - 4, y = b.y + b.height / 2 - 2;
  await page.evaluate(([px, py]) => { document.getElementById('tour-cursor')!.style.transform = `translate(${px}px, ${py}px)`; }, [x, y]);
  await hold(800);
}
async function click(target: Locator) {
  await moveTo(target);
  await page.evaluate(() => {
    const c = document.getElementById('tour-cursor')!;
    const ring = document.createElement('div');
    Object.assign(ring.style, { position: 'absolute', left: '-14px', top: '-14px', width: '32px', height: '32px', borderRadius: '50%', border: '2px solid #F4B740', opacity: '1', transform: 'scale(.4)', transition: 'transform 450ms ease-out, opacity 450ms ease-out' });
    c.appendChild(ring);
    requestAnimationFrame(() => { ring.style.transform = 'scale(1.4)'; ring.style.opacity = '0'; });
    setTimeout(() => ring.remove(), 500);
  });
  await target.click();
  await hold(350);
}
const mockOpen = (files: string[]) => app.evaluate(({ dialog }, paths) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: paths })) as typeof dialog.showOpenDialog; }, files);
const mockSave = (file: string) => app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof dialog.showSaveDialog; }, file);
const seek = (s: number) => page.evaluate((us) => (window as unknown as { ffEngine: { seek(us: number): void } }).ffEngine.seek(us), s * 1e6);
const card = (name: string) => page.getByRole('region', { name: 'Media library' }).locator('article, li, div').filter({ hasText: name }).first();

try {
  // Step 5: pick a shape
  await page.getByRole('heading', { name: 'What are you making?' }).waitFor();
  await hold(1500);
  mark('start');
  await hold(2500);
  await click(page.getByRole('button', { name: /^New Vertical project/ }));
  await page.getByRole('button', { name: 'Import media' }).first().waitFor();
  await hold(1200);

  // Step 6: import
  mark('import');
  const files = ['sunset-sky.mp4', 'deep-zoom.mp4', 'city-lights.mp4', 'calm-bed.wav'].map((f) => join(media, f));
  await mockOpen(files);
  await click(page.getByRole('button', { name: 'Import media' }).first());
  await page.getByRole('button', { name: 'Add calm-bed.wav to timeline' }).waitFor();
  await hold(2500);

  // Step 7: timeline
  mark('timeline');
  for (const f of ['sunset-sky.mp4', 'deep-zoom.mp4', 'city-lights.mp4', 'calm-bed.wav']) {
    const add = page.getByRole('button', { name: `Add ${f} to timeline` });
    await card(f).hover().catch(() => undefined);
    await click(add);
    await hold(500);
  }
  await hold(800);
  await seek(0);
  await page.keyboard.press('Space');
  await hold(3500);
  await page.keyboard.press('Space');
  await hold(500);
  const second = page.locator('[data-testid="clip"]').filter({ hasText: 'deep-zoom' }).first();
  await click(second);
  await seek(11.5);
  await hold(600);
  await page.keyboard.press('s');
  await hold(1500);

  // Step 8: title
  mark('title');
  await seek(1.5);
  await click(page.getByRole('tablist', { name: 'Library' }).getByRole('tab', { name: 'Text' }));
  await hold(700);
  await click(page.getByRole('button', { name: 'Add Title text' }));
  await hold(800);
  const text = page.getByRole('textbox', { name: 'Text content' });
  await moveTo(text);
  await text.fill('');
  await text.pressSequentially('My first edit', { delay: 90 });
  await hold(400);
  await seek(3); // past the title's pop-in, so it's fully on screen
  await hold(2400);

  // Step 9: export
  mark('export');
  await click(page.getByRole('button', { name: 'Export', exact: true }).first());
  await hold(1800);
  const dialog = page.getByRole('dialog');
  const out = join(process.env.PUBLIC ?? 'C:\\Users\\Public', 'Videos', 'my-first-edit.mp4'); // a natural-looking path; deleted below
  await mockSave(out);
  await click(dialog.getByRole('button', { name: 'Export', exact: true }));
  await dialog.getByText(/Export finished/).waitFor({ timeout: 120_000 });
  await hold(3000);
  mark('end');
} finally {
  await cdp.send('Page.stopScreencast').catch(() => undefined);
  const stopped = Date.now() - t0;
  await hold(300).catch(() => undefined);
  await app.close().catch(() => undefined);
  // Constant 30 fps ffconcat list: each output frame shows the newest captured frame at that time
  // (the screencast only sends frames when something changes), so the video's timeline matches
  // marks.json exactly. frames.json keeps the raw capture times.
  const lines = ['ffconcat version 1.0'];
  const total = Math.round((stopped / 1000) * 30);
  for (let k = 0, i = 0; k < total; k++) {
    while (i + 1 < frames.length && frames[i + 1]!.t <= (k * 1000) / 30) i++;
    lines.push(`file 'frames/${frames[i]!.file}'`, 'duration 0.0333333');
  }
  writeFileSync(join(outDir, 'frames.json'), JSON.stringify({ stopped, frames }));
  writeFileSync(join(outDir, 'frames.txt'), lines.join('\n') + '\n');
  writeFileSync(join(outDir, 'marks.json'), JSON.stringify(marks, null, 1));
  rmSync(userData, { recursive: true, force: true });
  rmSync(join(process.env.PUBLIC ?? 'C:\\Users\\Public', 'Videos', 'my-first-edit.mp4'), { force: true });
  console.log(`${frames.length} frames over ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
