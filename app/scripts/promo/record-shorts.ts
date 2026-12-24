/// <reference lib="dom" />
// Records the feature demos for the vertical shorts by driving the built app (npm run build) on
// sample media, the same way record-tour.ts records the guide. Sessions:
//   captions  type a script → Add voice-over → Generate captions → play (needs FRAMEFORGE_MODEL_DIR)
//   silence   a talking clip with long pauses → Remove silences
//   export    three clips and a title → Export; keeps the exported file
// Captured at 2× pixel density in a 1280×800 window, so crops stay sharp on a phone screen.
// Writes build-cache/promo/shorts/<session>/{frames/*.jpg, frames.txt, marks.json[, voiceover.wav]}.
//   FRAMEFORGE_MODEL_DIR=… node scripts/promo/record-shorts.ts captions|silence
import { _electron as electron, type Locator } from 'playwright';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const session = process.argv[2];
if (session !== 'captions' && session !== 'silence' && session !== 'export') throw new Error('Usage: record-shorts.ts captions|silence|export');
const appDir = join(import.meta.dirname, '..', '..');
const media = join(appDir, 'build-cache', 'promo', 'media');
const outDir = join(appDir, 'build-cache', 'promo', 'shorts', session);
rmSync(outDir, { recursive: true, force: true });
mkdirSync(join(outDir, 'frames'), { recursive: true });

const userData = mkdtempSync(join(tmpdir(), 'frameforge-shorts-'));
const app = await electron.launch({ args: [appDir], env: { ...process.env, FRAMEFORGE_USER_DATA: userData, FRAMEFORGE_NO_CLOSE_PROMPT: '1' } as Record<string, string> });
const page = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]!; w.setContentSize(1280, 800); w.center(); });
await page.setViewportSize({ width: 1280, height: 800 });

const cdp = await page.context().newCDPSession(page);
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false });
const frames: { file: string; t: number }[] = [];
const t0 = Date.now();
cdp.on('Page.screencastFrame', async (f: { data: string; sessionId: number }) => {
  const file = `${String(frames.length).padStart(5, '0')}.jpg`;
  frames.push({ file, t: Date.now() - t0 });
  writeFileSync(join(outDir, 'frames', file), Buffer.from(f.data, 'base64'));
  await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 2560, maxHeight: 1600, everyNthFrame: 1 });

type Rect = { x: number; y: number; w: number; h: number };
const marks: Record<string, number> = {};
const rects: Record<string, Record<string, Rect>> = {};
const regions = () => ({
  library: page.locator('[aria-label$=" library"]').first(), preview: page.getByLabel(/^Preview frame/),
  timeline: page.getByLabel('Timeline', { exact: true }), inspector: page.getByLabel('Inspector', { exact: true }),
});
// Marks the time and where each panel is (in CSS pixels; the frames are 2× that).
const mark = async (name: string) => {
  marks[name] = Date.now() - t0;
  console.log(`${(marks[name] / 1000).toFixed(1)} s  ${name}`);
  rects[name] = {};
  for (const [k, l] of Object.entries(regions())) {
    const b = await l.boundingBox().catch(() => null);
    if (b) rects[name]![k] = { x: b.x, y: b.y, w: b.width, h: b.height };
  }
};
const hold = (ms: number) => page.waitForTimeout(ms);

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
  Object.assign(c.style, { position: 'fixed', left: '0', top: '0', zIndex: '2147483647', pointerEvents: 'none', transform: 'translate(960px, 700px)', transition: 'transform 450ms cubic-bezier(.3,.7,.2,1)', filter: 'drop-shadow(0 2px 4px rgba(0,0,0,.5))' });
  c.appendChild(svg);
  document.documentElement.appendChild(c);
});
async function moveTo(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const b = (await target.boundingBox())!;
  await page.evaluate(([px, py]) => { document.getElementById('tour-cursor')!.style.transform = `translate(${px}px, ${py}px)`; }, [b.x + b.width / 2 - 4, b.y + b.height / 2 - 2]);
  await hold(550);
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
  await hold(250);
}
const mockOpen = (files: string[]) => app.evaluate(({ dialog }, paths) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: paths })) as typeof dialog.showOpenDialog; }, files);
const seek = (s: number) => page.evaluate((us) => (window as unknown as { ffEngine: { seek(us: number): void } }).ffEngine.seek(us), s * 1e6);
type Project = { assets: Record<string, { name: string; path: string }>; tracks: { kind: string; clips: { id: string }[] }[] };
const project = () => page.evaluate(() => (window as unknown as { ffStores: { editor: { getState(): { doc: { project: unknown } } } } }).ffStores.editor.getState().doc.project) as Promise<Project>;
const until = async (ok: (p: Project) => boolean, ms: number) => { const end = Date.now() + ms; while (!ok(await project())) { if (Date.now() > end) throw new Error('Timed out'); await hold(200); } };

async function start(file: string) {
  await page.getByRole('heading', { name: 'What are you making?' }).waitFor();
  await page.getByRole('button', { name: /^New Vertical project/ }).click();
  await mockOpen([join(media, file)]);
  await page.getByRole('button', { name: 'Import media' }).first().click();
  await page.getByRole('button', { name: `Add ${file} to timeline` }).click();
  await until((p) => p.tracks.some((t) => t.clips.length > 0), 15_000);
  await seek(0);
  await hold(1500);
}

try {
  if (session === 'captions') {
    await start('deep-zoom.mp4');
    await page.getByRole('tablist', { name: 'Library' }).getByRole('tab', { name: 'AI' }).click();
    await hold(800);
    await mark('script');
    const box = page.getByRole('textbox', { name: 'Voice-over text' });
    await click(box);
    await box.pressSequentially('This video was edited for free, on my own PC.', { delay: 45 });
    await hold(300);
    await click(page.getByRole('button', { name: 'Add voice-over' }));
    await until((p) => Object.values(p.assets).some((a) => /voiceover-/.test(a.name)), 90_000);
    await mark('voiced');
    await hold(900);
    await mark('captions');
    await click(page.getByRole('button', { name: 'Generate captions' }));
    await until((p) => p.tracks.some((t) => t.kind === 'caption' && t.clips.length > 0), 120_000);
    await mark('captioned');
    await hold(900);
    await seek(0);
    await hold(600);
    await mark('play');
    await page.keyboard.press('Space');
    await hold(4800);
    await page.keyboard.press('Space');
    await mark('end');
    const vo = Object.values((await project()).assets).find((a) => /voiceover-/.test(a.name))!;
    copyFileSync(vo.path, join(outDir, 'voiceover.wav'));
  } else if (session === 'silence') {
    await start('talk-pauses.mp4');
    await mark('before');
    await hold(1800);
    const clip = page.locator('[data-testid="clip"]').filter({ hasText: 'talk-pauses' }).first();
    await click(clip);
    const tab = page.getByRole('tablist', { name: 'Clip settings' }).getByRole('tab', { name: 'Audio', exact: true });
    await click(tab);
    await hold(500);
    await mark('remove');
    await click(page.getByRole('button', { name: 'Remove silences' }));
    await page.getByText(/Removed silences/).waitFor({ timeout: 30_000 });
    await mark('removed');
    await hold(2600);
    await mark('end');
    // The kept pieces of the source, so the short can play exactly what the edit kept.
    const kept = (await project()).tracks.flatMap((t) => t.clips as unknown as { start: number; duration: number; in: number }[]).sort((a, b) => a.start - b.start);
    writeFileSync(join(outDir, 'kept.json'), JSON.stringify(kept.map((c) => ({ in: c.in / 1e6, duration: c.duration / 1e6 }))));
  } else {
    await page.getByRole('heading', { name: 'What are you making?' }).waitFor();
    await page.getByRole('button', { name: /^New Vertical project/ }).click();
    const files = ['sunset-sky.mp4', 'deep-zoom.mp4', 'city-lights.mp4'];
    await mockOpen(files.map((f) => join(media, f)));
    await page.getByRole('button', { name: 'Import media' }).first().click();
    await page.getByRole('button', { name: 'Add city-lights.mp4 to timeline' }).waitFor();
    await hold(800);
    await mark('add');
    for (const f of files) {
      await page.getByRole('region', { name: 'Media library' }).locator('article, li, div').filter({ hasText: f }).first().hover().catch(() => undefined);
      await click(page.getByRole('button', { name: `Add ${f} to timeline` }));
      await hold(250);
    }
    await seek(1);
    await click(page.getByRole('tablist', { name: 'Library' }).getByRole('tab', { name: 'Text' }));
    await click(page.getByRole('button', { name: 'Add Title text' }));
    const text = page.getByRole('textbox', { name: 'Text content' });
    await text.fill('');
    await text.pressSequentially('Made for free', { delay: 50 });
    await seek(3);
    await hold(700);
    await mark('export');
    await click(page.getByRole('button', { name: 'Export', exact: true }).first());
    await hold(900);
    const dialog = page.getByRole('dialog');
    const file = join(outDir, 'exported.mp4');
    await app.evaluate(({ dialog: d }, p) => { d.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof d.showSaveDialog; }, file);
    await click(dialog.getByRole('button', { name: 'Export', exact: true }));
    await dialog.getByText(/Export finished/).waitFor({ timeout: 180_000 });
    await mark('finished');
    await hold(1800);
    await mark('end');
  }
} finally {
  await cdp.send('Page.stopScreencast').catch(() => undefined);
  const stopped = Date.now() - t0;
  await app.close().catch(() => undefined);
  const lines = ['ffconcat version 1.0'];
  const total = Math.round((stopped / 1000) * 30);
  for (let k = 0, i = 0; k < total; k++) {
    while (i + 1 < frames.length && frames[i + 1]!.t <= (k * 1000) / 30) i++;
    lines.push(`file 'frames/${frames[i]!.file}'`, 'duration 0.0333333');
  }
  writeFileSync(join(outDir, 'frames.txt'), lines.join('\n') + '\n');
  writeFileSync(join(outDir, 'marks.json'), JSON.stringify({ marks, rects }, null, 1));
  rmSync(userData, { recursive: true, force: true });
}
