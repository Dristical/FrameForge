/**
 * Phase 5 editing features through the UI: copy/paste/duplicate, J/K/L shuttle, freeze frame,
 * detach audio, and exporting an in/out range in other codecs (checked with ffprobe).
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { engineTime, fixtures, launch, mockOpenDialog, mockSaveDialog, seek, shots, inspectorTab } from './helpers';

let app: ElectronApplication;
let page: Page;
const out = mkdtempSync(join(tmpdir(), 'frameforge-edit5-'));
const files = [join(fixtures, 'h264-1080p30.mp4')];
const v1 = () => page.getByTestId('lane-track_v1').getByTestId('clip');
const exportDialog = () => page.getByRole('dialog', { name: 'Export' });
const duration = () => page.getByTestId('timecode').locator('span');

function probe(file: string) {
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8' })) as {
    streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number }>; format: { duration: string; format_name: string };
  };
}

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  for (const f of files) if (!existsSync(f)) throw new Error(`Missing fixture ${f}: run "npm run fixtures"`);
  ({ app, page } = await launch());
  page.on('pageerror', (e) => console.log('[page error]', e.message));
  await page.getByRole('button', { name: /^New Landscape project/ }).click();
  await mockOpenDialog(app, files);
  await page.getByRole('button', { name: 'Import media' }).first().click();
  await page.getByRole('list', { name: 'Imported media' }).getByRole('listitem').first().dblclick();
  await expect(v1()).toHaveCount(1);
});
test.afterAll(async () => { await app?.close(); });

test('copy, paste at the playhead, duplicate, undo', async () => {
  await v1().first().click();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('End');
  await page.keyboard.press('Control+v');
  await expect(v1()).toHaveCount(2);
  await expect(v1().nth(1)).toHaveAttribute('aria-label', /starts 5\.00 seconds/);
  await page.keyboard.press('Control+d');
  await expect(v1()).toHaveCount(3);
  await expect(v1().nth(2)).toHaveAttribute('aria-label', /starts 10\.00 seconds/);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(v1()).toHaveCount(1);
});

test('J/K/L shuttle', async () => {
  await seek(page, 2);
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('l');
  await page.keyboard.press('l'); // 2×
  await page.waitForTimeout(500);
  await page.keyboard.press('k');
  const afterForward = await engineTime(page);
  expect(afterForward).toBeGreaterThan(2.6);
  await page.keyboard.press('j');
  await page.waitForTimeout(400);
  await page.keyboard.press('k');
  expect(await engineTime(page)).toBeLessThan(afterForward - 0.2);
});

test('freeze frame holds the playhead frame for 2 seconds', async () => {
  await seek(page, 2);
  await v1().first().click();
  await page.keyboard.press('Shift+F');
  await expect(v1()).toHaveCount(3);
  await expect(duration()).toContainText('00:07:00');
  await expect(v1().nth(1)).toHaveAttribute('aria-label', /starts 2\.00 seconds, 2\.00 seconds long/);
  await expect(v1().nth(2)).toHaveAttribute('aria-label', /starts 4\.00 seconds/);
});

test('detach audio moves the sound to its own track', async () => {
  await v1().first().click();
  await inspectorTab(page, 'Audio');
  await page.getByRole('button', { name: 'Detach audio' }).click();
  await expect(page.getByTestId('lane-track_a1').getByTestId('clip')).toHaveCount(1);
  await expect(v1().first()).toContainText('Muted');
  // The detached copy is audio-only: no picture controls, and it can't be detached again.
  const inspector = page.getByRole('region', { name: 'Inspector' });
  await expect(inspector.getByRole('heading', { name: 'Effects' })).toHaveCount(0);
  await expect(inspector.getByRole('button', { name: 'Detach audio' })).toHaveCount(0);
  await expect(inspector.getByRole('heading', { name: 'Audio' })).toBeVisible();
  await page.screenshot({ path: join(shots, 'p5-editing.png') });
});

test('in/out range exports only that part, as VP9 WebM', async () => {
  await seek(page, 1);
  await page.keyboard.press('i');
  await seek(page, 3);
  await page.keyboard.press('o');
  await page.keyboard.press('Control+e');
  await expect(exportDialog().getByRole('radio', { name: 'In to out' })).toHaveAttribute('aria-checked', 'true');
  await exportDialog().getByLabel('Resolution').selectOption('720');
  await exportDialog().getByLabel('Format').selectOption('vp9');
  const file = join(out, 'range.webm');
  await mockSaveDialog(app, file);
  await expect(exportDialog().getByRole('button', { name: 'Export', exact: true })).toBeEnabled({ timeout: 20_000 });
  await exportDialog().getByRole('button', { name: 'Export', exact: true }).click();
  await expect(exportDialog().getByText(/Export finished/)).toBeVisible({ timeout: 120_000 });
  await exportDialog().getByRole('button', { name: 'Done' }).click();
  const info = probe(file);
  expect(info.format.format_name).toContain('webm');
  expect(info.streams.find((s) => s.codec_type === 'video')).toMatchObject({ codec_name: 'vp9', width: 1280, height: 720 });
  expect(info.streams.find((s) => s.codec_type === 'audio')?.codec_name).toBe('opus');
  expect(Number(info.format.duration)).toBeCloseTo(2, 0);
});

for (const codec of ['hevc', 'av1'] as const) {
  test(`${codec.toUpperCase()} export works or says honestly that it can't`, async () => {
    await page.keyboard.press('Control+e');
    await exportDialog().getByLabel('Resolution').selectOption('720');
    await exportDialog().getByLabel('Format').selectOption(codec);
    const exportBtn = exportDialog().getByRole('button', { name: 'Export', exact: true });
    await expect(exportBtn.or(exportDialog().getByText(/can't be encoded on this computer/)).first()).toBeVisible({ timeout: 20_000 });
    await expect(exportDialog().getByRole('button', { name: 'Checking encoder…' })).toHaveCount(0, { timeout: 20_000 });
    if (!(await exportBtn.isEnabled())) {
      console.log(`[${codec}] not encodable on this machine (dialog says so)`);
      await page.keyboard.press('Escape');
      return;
    }
    const viaFfmpeg = await exportDialog().getByText(/converts with FFmpeg/).isVisible();
    const file = join(out, `range-${codec}.mp4`);
    await mockSaveDialog(app, file);
    await exportBtn.click();
    await expect(exportDialog().getByText(/Export finished/)).toBeVisible({ timeout: 300_000 });
    await exportDialog().getByRole('button', { name: 'Done' }).click();
    const info = probe(file);
    console.log(`[${codec}] exported via ${viaFfmpeg ? 'FFmpeg fallback' : 'WebCodecs'}`);
    expect(info.streams.find((s) => s.codec_type === 'video')).toMatchObject({ codec_name: codec, width: 1280, height: 720 });
    expect(Number(info.format.duration)).toBeCloseTo(2, 0);
  });
}

test('the FFmpeg fallback renders an intermediate and re-encodes it (forced)', async () => {
  await page.evaluate(() => { (globalThis as { ffForceFfmpegExport?: boolean }).ffForceFfmpegExport = true; });
  await page.keyboard.press('Control+e');
  await exportDialog().getByLabel('Resolution').selectOption('720');
  await exportDialog().getByLabel('Format').selectOption('vp9');
  await expect(exportDialog().getByText(/converts with FFmpeg/)).toBeVisible({ timeout: 20_000 });
  const file = join(out, 'fallback.webm');
  await mockSaveDialog(app, file);
  await exportDialog().getByRole('button', { name: 'Export', exact: true }).click();
  await expect(exportDialog().getByText(/Converting with FFmpeg/)).toBeVisible({ timeout: 60_000 });
  await expect(exportDialog().getByText(/Export finished/)).toBeVisible({ timeout: 300_000 });
  await exportDialog().getByRole('button', { name: 'Done' }).click();
  await page.evaluate(() => { (globalThis as { ffForceFfmpegExport?: boolean }).ffForceFfmpegExport = false; });
  const info = probe(file);
  expect(info.streams.find((s) => s.codec_type === 'video')).toMatchObject({ codec_name: 'vp9', width: 1280, height: 720 });
  expect(info.streams.find((s) => s.codec_type === 'audio')?.codec_name).toBe('opus');
  expect(Number(info.format.duration)).toBeCloseTo(2, 0);
});

test('4K 60 fps H.264 export', async () => {
  // Without a GPU (e.g. CI runners) 420 frames of 4K are rendered and encoded in software.
  test.setTimeout(660_000);
  await page.keyboard.press('Alt+x'); // clear in/out: export the whole 7 s timeline
  await page.keyboard.press('Control+e');
  await exportDialog().getByRole('radio', { name: /YouTube 4K/ }).click();
  await exportDialog().getByLabel('Frame rate').selectOption('60');
  await expect(exportDialog().getByRole('radio', { name: 'Whole timeline' })).toHaveAttribute('aria-checked', 'true');
  const exportBtn = exportDialog().getByRole('button', { name: 'Export', exact: true });
  await expect(exportBtn).toBeEnabled({ timeout: 20_000 });
  const file = join(out, '4k60.mp4');
  await mockSaveDialog(app, file);
  const started = Date.now();
  await exportBtn.click();
  await expect(exportDialog().getByText(/Export finished/)).toBeVisible({ timeout: 600_000 });
  console.log(`[4k60] 7 s timeline exported in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  await exportDialog().getByRole('button', { name: 'Done' }).click();
  const info = probe(file);
  expect(info.streams.find((s) => s.codec_type === 'video')).toMatchObject({ codec_name: 'h264', width: 3840, height: 2160 });
  expect((info.streams.find((s) => s.codec_type === 'video') as { r_frame_rate?: string }).r_frame_rate).toBe('60/1');
  expect(Number(info.format.duration)).toBeCloseTo(7, 0);
});

test('save the frame under the playhead as a full-size PNG', async () => {
  await seek(page, 1);
  const file = join(out, 'frame.png');
  await mockSaveDialog(app, file);
  await page.getByRole('button', { name: 'Save this frame as PNG' }).click();
  await expect(page.getByText('Saved frame to frame.png')).toBeVisible({ timeout: 20_000 });
  expect(probe(file).streams[0]).toMatchObject({ codec_name: 'png', width: 1920, height: 1080 });
});
