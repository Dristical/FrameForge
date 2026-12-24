/**
 * Phase 5 acceptance: export through the dialog and verify the file with ffprobe, check that an
 * exported frame matches the preview (preview = export), change speed, save/open a project, and
 * recover unsaved work after the process is killed.
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtures, launch, mockOpenDialog, mockSaveDialog, seek, shots, inspectorTab } from './helpers';

let app: ElectronApplication;
let page: Page;
let userData: string;
const out = mkdtempSync(join(tmpdir(), 'frameforge-export-'));
const files = ['h264-1080p30.mp4', 'tone-3s.wav'].map((f) => join(fixtures, f));
const card = (name: string) => page.getByRole('list', { name: 'Imported media' }).getByRole('listitem').filter({ hasText: name });
const clips = () => page.getByTestId('clip');
const exportDialog = () => page.getByRole('dialog', { name: 'Export' });

function probe(file: string) {
  const json = execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8' });
  return JSON.parse(json) as { streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string }>; format: { duration: string } };
}

/** Grey-level 27×48 thumbnail of a frame, from the exported file. */
function exportedThumb(file: string, seconds: number): number[] {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(seconds), '-i', file, '-frames:v', '1', '-vf', 'scale=27:48:flags=area,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20 });
  return [...raw];
}

/** Same thumbnail from the preview canvas. */
function previewThumb(): Promise<number[]> {
  return page.evaluate(() => {
    const src = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]')!;
    const c = document.createElement('canvas');
    c.width = 27; c.height = 48;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, 27, 48);
    const d = ctx.getImageData(0, 0, 27, 48).data;
    const g: number[] = [];
    for (let i = 0; i < d.length; i += 4) g.push(Math.round(0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!));
    return g;
  });
}

async function settle() {
  let last = '';
  for (let i = 0; i < 40; i++) {
    const now = JSON.stringify(await previewThumb());
    if (now === last) return;
    last = now;
    await page.waitForTimeout(150);
  }
}

async function runExport(file: string) {
  await mockSaveDialog(app, file);
  await exportDialog().getByRole('button', { name: 'Export', exact: true }).click();
  await expect(exportDialog().getByText(/Export finished/)).toBeVisible({ timeout: 120_000 });
}

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  for (const f of files) if (!existsSync(f)) throw new Error(`Missing fixture ${f}: run "npm run fixtures"`);
  ({ app, page, userData } = await launch());
  page.on('pageerror', (e) => console.log('[page error]', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('[console error]', m.text()); });
  await page.getByRole('button', { name: /^New Vertical project/ }).click();
  await mockOpenDialog(app, files);
  await page.getByRole('button', { name: 'Import media' }).first().click();
  await expect(card('tone-3s.wav')).toBeVisible();
  await card('h264-1080p30.mp4').dblclick();
  await card('tone-3s.wav').dblclick();
  await expect(clips()).toHaveCount(2);
});
test.afterAll(async () => { await app?.close().catch(() => undefined); });

test('export dialog offers presets, sizes and an honest encoder check', async () => {
  await page.keyboard.press('Control+e');
  await expect(exportDialog()).toBeVisible();
  await expect(exportDialog().getByRole('radio', { name: /TikTok \/ Reels/ })).toHaveAttribute('aria-checked', 'true');
  await expect(exportDialog().getByText('1080 × 1920 · 30 fps · H.264 (MP4)')).toBeVisible();
  await expect(exportDialog().getByRole('button', { name: 'Export', exact: true })).toBeEnabled({ timeout: 15_000 });
  await page.screenshot({ path: join(shots, 'p5-export-dialog.png') });
  await page.keyboard.press('Escape');
  await expect(exportDialog()).toBeHidden();
});

test('muting the video clip from the inspector', async () => {
  await clips().filter({ hasText: 'h264-1080p30.mp4' }).click();
  await inspectorTab(page, 'Audio');
  await page.getByLabel('Mute clip').check();
  await expect(clips().filter({ hasText: 'h264-1080p30.mp4' })).toContainText('Muted');
  await page.keyboard.press('Control+e');
});

test('exports a playable H.264/AAC MP4 that matches the timeline', async () => {
  const file = join(out, 'tiktok.mp4');
  await runExport(file);
  await page.screenshot({ path: join(shots, 'p5-export-done.png') });
  const info = probe(file);
  const v = info.streams.find((s) => s.codec_type === 'video')!;
  const a = info.streams.find((s) => s.codec_type === 'audio')!;
  expect(v.codec_name).toBe('h264');
  expect([v.width, v.height]).toEqual([1080, 1920]);
  expect(v.r_frame_rate).toBe('30/1');
  expect(a.codec_name).toBe('aac');
  expect(Number(info.format.duration)).toBeCloseTo(5, 0);
  expect(readdirSync(out).some((f) => f.endsWith('.part'))).toBe(false);
  await exportDialog().getByRole('button', { name: 'Done' }).click();
});

test('preview = export: an exported frame matches the preview frame', async () => {
  for (const t of [1.0, 3.5]) {
    await seek(page, t);
    await settle();
    const preview = await previewThumb();
    const exported = exportedThumb(join(out, 'tiktok.mp4'), t);
    const mad = preview.reduce((sum, p, i) => sum + Math.abs(p - exported[i]!), 0) / preview.length;
    console.log(`[preview=export] t=${t}s mean abs diff ${mad.toFixed(2)}`);
    expect(mad).toBeLessThan(6);
  }
});

test('the exported audio is the timeline mix', async () => {
  // The video clip is muted; tone-3s.wav plays for 3 s, then silence. The export must follow.
  expect(meanDb(join(out, 'tiktok.mp4'), 1)).toBeGreaterThan(-40);
  expect(meanDb(join(out, 'tiktok.mp4'), 4)).toBeLessThan(meanDb(join(out, 'tiktok.mp4'), 1) - 20);
});

test('speed 2× halves the clip and exports with pitch-preserved audio', async () => {
  await clips().filter({ hasText: 'tone-3s.wav' }).click();
  await inspectorTab(page, 'Speed');
  await page.getByRole('group', { name: 'Speed presets' }).getByRole('button', { name: '2×' }).click();
  await expect(page.getByText(/Pitch is preserved/)).toBeVisible();
  await expect(clips().filter({ hasText: 'tone-3s.wav' })).toContainText('2×');
  const dur = await page.evaluate(() => {
    const s = (window as unknown as { ffStores: { editor: { getState(): { doc: { project: { tracks: Array<{ clips: Array<{ assetId?: string; duration: number }> }> } } } } } }).ffStores;
    const p = s.editor.getState().doc.project;
    return p.tracks.flatMap((t) => t.clips).find((c) => c.assetId && c.duration < 2_000_000)?.duration;
  });
  expect(dur).toBe(1_500_000);
  await page.keyboard.press('Control+e');
  await exportDialog().getByRole('radio', { name: 'Audio only' }).click();
  const wav = join(out, 'fast.wav');
  await runExport(wav);
  await exportDialog().getByRole('button', { name: 'Done' }).click();
  const info = probe(wav);
  expect(info.streams[0]!.codec_name).toBe('pcm_s16le');
  expect(Number(info.format.duration)).toBeCloseTo(5, 0);
  expect(meanDb(wav, 0.5)).toBeGreaterThan(-40);
  expect(meanDb(wav, 2)).toBeLessThan(-60);
  // Pitch preserved: the tone's dominant frequency is unchanged (the fixture is a 440 Hz sine).
  expect(Math.abs(dominantHz(wav, 0.2) - dominantHz(join(fixtures, 'tone-3s.wav'), 0.2))).toBeLessThan(15);
});

test('save, edit, autosave, then recover after the process is killed', async () => {
  const projectFile = join(out, 'My edit.ffproj');
  await mockSaveDialog(app, projectFile);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-state')).toHaveText('Saved');
  expect(JSON.parse(readFileSync(projectFile, 'utf8')).format).toBe('frameforge-project');

  // An unsaved edit: split the video clip.
  await seek(page, 2);
  await clips().first().click();
  await page.keyboard.press('s');
  await expect(page.getByTestId('save-state')).toHaveText('Unsaved changes');
  const clipCount = await clips().count();
  const autosaveDir = join(userData, 'autosave');
  await expect.poll(() => existsSync(autosaveDir) && readdirSync(autosaveDir).some((f) => f.endsWith('.ffproj')), { timeout: 10_000 }).toBe(true);

  app.process().kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 500));
  ({ app, page } = await launch(userData));
  const banner = page.getByTestId('recovery');
  await expect(banner).toContainText('My edit');
  await expect(banner).toContainText('My edit.ffproj');
  await page.screenshot({ path: join(shots, 'p5-recovery.png') });
  await banner.getByRole('button', { name: 'Recover' }).click();
  await expect(clips()).toHaveCount(clipCount);
  await expect(page.getByTestId('save-state')).toHaveText('Unsaved changes');
  await page.screenshot({ path: join(shots, 'p5-recovered.png') });
});

test('a saved project opens from the start screen with its edit intact', async () => {
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-state')).toHaveText('Saved');
  const count = await clips().count();
  await page.getByRole('button', { name: 'Back to start' }).click();
  await expect(page.getByRole('navigation', { name: 'Recent projects' })).toContainText('My edit');
  await mockOpenDialog(app, [join(out, 'My edit.ffproj')]);
  await page.getByRole('button', { name: 'Open project…' }).click();
  await expect(clips()).toHaveCount(count);
  await expect(page.getByTestId('save-state')).toHaveText('Saved');
});

function meanDb(file: string, from: number): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(from), '-t', '0.8', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /mean_volume: (-?[\d.]+) dB/.exec(r.stderr);
  return m ? Number(m[1]) : -Infinity;
}

/** Dominant frequency by counting zero crossings over half a second of mono audio. */
function dominantHz(file: string, from: number): number {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(from), '-t', '0.5', '-i', file, '-ac', '1', '-ar', '48000', '-f', 's16le', '-'], { maxBuffer: 1 << 22 });
  const samples = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) if ((samples[i - 1]! < 0) !== (samples[i]! < 0)) crossings++;
  return crossings / 2 / (samples.length / 48000);
}
