/**
 * Phase 9 through the UI: templates (start screen, slots, export guard), asset packs (install the
 * example pack, animated Lottie sticker, pack LUT, text style, look, My library), compound clips
 * (Ctrl+G / Ctrl+Shift+G), MP3 export, and a second pack built here with a PNG sticker, a sound
 * and a font (generated or OFL, nothing committed).
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appDir, fixtures, inspectorTab, launch, mockOpenDialog, mockSaveDialog, seek, shots } from './helpers';

let app: ElectronApplication;
let page: Page;
const out = mkdtempSync(join(tmpdir(), 'frameforge-p9-'));
const packFile = join(out, 'example.ffpack');
const mediaPackFile = join(out, 'media.ffpack');

/** A pack with one item of each binary kind: a generated PNG disc, a generated tone, an OFL font. */
function buildMediaPack() {
  const dir = join(out, 'media-pack');
  for (const sub of ['stickers', 'sounds', 'fonts']) mkdirSync(join(dir, sub), { recursive: true });
  const ff = (args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'pipe' });
  // Solid green disc with transparent corners.
  ff(['-f', 'lavfi', '-i', 'color=c=black:s=256x256', '-frames:v', '1', '-vf',
    "format=rgba,geq=r='30':g='200':b='60':a='if(lt(hypot(X-128,Y-128),110),255,0)'", join(dir, 'stickers/green-dot.png')]);
  ff(['-f', 'lavfi', '-i', 'sine=frequency=880:duration=1.5', '-ac', '2', '-ar', '48000', join(dir, 'sounds/tone.wav')]);
  const lora = join(appDir, 'node_modules/@fontsource-variable/lora');
  copyFileSync(join(lora, 'files/lora-latin-wght-normal.woff2'), join(dir, 'fonts/lora.woff2'));
  copyFileSync(join(lora, 'LICENSE'), join(dir, 'fonts/LORA-LICENSE.txt'));
  writeFileSync(join(dir, 'pack.json'), JSON.stringify({
    format: 'frameforge-pack', formatVersion: 1, id: 'e2e-media', name: 'Test media pack', version: '1.0.0',
    author: 'FrameForge tests', licence: 'CC0-1.0 (font: OFL-1.1)',
    items: [
      { id: 'green-dot', type: 'sticker', name: 'Green dot', file: 'stickers/green-dot.png' },
      { id: 'tone', type: 'sound', name: 'Test tone', file: 'sounds/tone.wav' },
      { id: 'lora', type: 'font', name: 'Lora (pack copy)', file: 'fonts/lora.woff2' },
    ],
  }, null, 2));
  execFileSync(process.execPath, [join(appDir, 'scripts/build-pack.ts'), dir, mediaPackFile], { stdio: 'pipe' });
}

/** Mean RGB of a square at the centre of the preview canvas. */
const previewCentre = () => page.evaluate(() => {
  const src = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]')!;
  const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
  const ctx = c.getContext('2d')!; ctx.drawImage(src, 0, 0);
  const d = ctx.getImageData(Math.round(src.width / 2) - 2, Math.round(src.height / 2) - 2, 4, 4).data;
  return [d[0]!, d[1]!, d[2]!];
});
/** A cheap fingerprint of the whole preview frame, to tell two renders apart. */
const previewFingerprint = () => page.evaluate(() => {
  const src = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]')!;
  const c = document.createElement('canvas'); c.width = 96; c.height = Math.round(96 * src.height / src.width);
  const ctx = c.getContext('2d')!; ctx.drawImage(src, 0, 0, c.width, c.height);
  return Array.from(ctx.getImageData(0, 0, c.width, c.height).data);
});

interface ClipLite { id: string; type: string; start: number; duration: number; assetId?: string; compoundId?: string; grade?: { lut: { id: string } | null }; effects?: { temperature: number }; text?: { content: string; style: { font: string } } }
interface AssetLite { name: string; kind: string; path: string; placeholder?: boolean; alpha?: string; media: { width?: number; height?: number; durationUs: number } }
interface ProjectLite { tracks: Array<{ id: string; kind: string; clips: ClipLite[] }>; assets: Record<string, AssetLite>; luts: Record<string, { name: string }>; compounds: Record<string, { name: string }> }
type W = { ffStores: { editor: { getState(): { doc: { project: ProjectLite }; select(ids: string[]): void } } } };
const project = () => page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as W).ffStores.editor.getState().doc.project)) as ProjectLite);
const clips = async () => (await project()).tracks.flatMap((t) => t.clips);
const select = (ids: string[]) => page.evaluate((x) => (window as unknown as W).ffStores.editor.getState().select(x), ids);
const libTab = async (name: string) => { await page.getByRole('tablist', { name: 'Library' }).getByRole('tab', { name, exact: true }).click(); };
const lib = (name: string) => page.getByRole('region', { name: `${name} library` });
const inspector = () => page.getByRole('region', { name: 'Inspector' });

async function settled() {
  const ok = () => page.waitForFunction(() => (window as unknown as { ffEngine: { frameSettled: boolean } }).ffEngine.frameSettled, null, { timeout: 20_000 });
  await ok(); await page.waitForTimeout(100); await ok();
}

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  execFileSync(process.execPath, [join(appDir, 'scripts/build-pack.ts'), join(appDir, '../docs/packs/example-pack'), packFile], { stdio: 'pipe' });
  buildMediaPack();
  ({ app, page } = await launch());
  page.on('pageerror', (e) => console.log('[page error]', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('[console error]', m.text()); });
});
test.afterAll(async () => { await app?.close().catch(() => undefined); });

test('start from a template: slots show in Media, export waits until they are filled', async () => {
  const templates = page.getByRole('navigation', { name: 'Start from a template' });
  await expect(templates.getByRole('button', { name: 'Quick story' })).toBeVisible();
  await page.screenshot({ path: join(shots, 'p9-start-templates.png') });
  await templates.getByRole('button', { name: 'Before and after' }).click();

  const slots = page.getByRole('list', { name: 'Empty template slots' });
  await expect(slots.getByRole('listitem')).toHaveCount(2);
  expect((await clips()).filter((c) => c.type === 'text').map((c) => c.text!.content)).toEqual(['BEFORE', 'AFTER']);

  await page.keyboard.press('Control+e');
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await expect(dialog.getByText(/This template has 2 empty slots/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Export', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.screenshot({ path: join(shots, 'p9-template-slots.png') });

  await mockOpenDialog(app, [join(fixtures, 'motion-640x360.mp4')]);
  await slots.getByRole('button', { name: 'Fill Before with a file from your PC' }).click();
  await expect(slots.getByRole('listitem')).toHaveCount(1);
  await mockOpenDialog(app, [join(fixtures, 'scenes-640x360.mp4')]);
  await slots.getByRole('button', { name: 'Fill After with a file from your PC' }).click();
  await expect(slots).toHaveCount(0);

  const p = await project();
  expect(Object.values(p.assets).some((a) => a.placeholder)).toBe(false);
  const video = p.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'media').map((c) => p.assets[c.assetId!]!.name);
  expect(video).toEqual(['motion-640x360.mp4', 'scenes-640x360.mp4']);
  await seek(page, 4);
  await settled();
  await page.screenshot({ path: join(shots, 'p9-template-filled.png') });
});

test('install the example pack from a .ffpack file', async () => {
  await libTab('Packs');
  await mockOpenDialog(app, [packFile]);
  await lib('Packs').getByRole('button', { name: /Install a pack/ }).click();
  const row = lib('Packs').getByRole('list', { name: 'Installed packs' }).getByRole('listitem');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('FrameForge example pack');
  await expect(row).toContainText('2 stickers, 1 LUT, 2 text styles, 2 looks');
  await page.screenshot({ path: join(shots, 'p9-packs.png') });
});

test('animated (Lottie) sticker becomes a cut-out clip that preview draws', async () => {
  await libTab('Stickers');
  const group = lib('Stickers').getByRole('group', { name: 'FrameForge example pack stickers' });
  await group.getByRole('button', { name: 'Add Bounce star sticker' }).click();
  await expect.poll(async () => Object.values((await project()).assets).find((a) => a.name === 'bounce-star.mp4')?.alpha, { timeout: 60_000 }).toBe('packed');
  const asset = Object.values((await project()).assets).find((a) => a.name === 'bounce-star.mp4')!;
  expect(asset.kind).toBe('video');
  expect(asset.media.width).toBe(512);
  expect(asset.media.height).toBe(512);
  expect(asset.media.durationUs).toBeGreaterThanOrEqual(2_900_000);
  const ffprobe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', asset.path]).toString().trim();
  expect(ffprobe).toBe('1024,512');
  const id = Object.entries((await project()).assets).find(([, a]) => a.name === 'bounce-star.mp4')![0];
  const sticker = (await clips()).find((c) => c.assetId === id)!;
  await seek(page, (sticker.start + 1_000_000) / 1e6);
  await settled();
  // The sticker sits over the video: its gold fill must show at the centre of the frame.
  const centre = await page.evaluate(() => {
    const src = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]')!;
    const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    const ctx = c.getContext('2d')!; ctx.drawImage(src, 0, 0);
    const d = ctx.getImageData(Math.round(src.width / 2) - 2, Math.round(src.height / 2) - 2, 4, 4).data;
    return [d[0]!, d[1]!, d[2]!];
  });
  expect(centre[0]).toBeGreaterThan(180);
  expect(centre[2]).toBeLessThan(140);
  await page.screenshot({ path: join(shots, 'p9-lottie-sticker.png') });
});

test('pack text style, look and LUT apply from the library', async () => {
  await libTab('Text');
  await lib('Text').getByRole('group', { name: 'Pack text styles' }).getByRole('button', { name: 'Add Punch title text' }).click();
  const title = (await clips()).find((c) => c.type === 'text' && c.text!.content === 'BIG NEWS');
  expect(title?.text!.style.font).toBe('anton');

  const video = (await clips()).find((c) => c.type === 'media' && c.start === 0)!;
  await select([video.id]);
  await libTab('Effects');
  await lib('Effects').getByRole('group', { name: 'Pack looks' }).getByRole('button', { name: 'Apply Golden hour look' }).click();
  expect((await clips()).find((c) => c.id === video.id)!.effects!.temperature).toBeCloseTo(0.3);

  await inspectorTab(page, 'Colour');
  await inspector().getByRole('combobox', { name: 'LUT' }).selectOption({ label: 'Warm film' });
  await expect.poll(async () => Object.values((await project()).luts).map((l) => l.name)).toEqual(['Warm film']);
  expect((await clips()).find((c) => c.id === video.id)!.grade!.lut).not.toBeNull();
  await seek(page, 1);
  await settled();
  await page.screenshot({ path: join(shots, 'p9-pack-look-lut.png') });
});

test('save a text style and a look to My library', async () => {
  const title = (await clips()).find((c) => c.type === 'text' && c.text!.content === 'BIG NEWS')!;
  await select([title.id]);
  await inspector().getByRole('button', { name: 'Save this style' }).click();
  await inspector().getByRole('textbox', { name: 'Style name' }).fill('My punch');
  await inspector().getByRole('button', { name: 'Save', exact: true }).click();
  await libTab('Packs');
  const mine = lib('Packs').getByRole('list', { name: 'My library items' });
  await expect(mine.getByText('My punch')).toBeVisible();
  await libTab('Text');
  await expect(lib('Text').getByRole('button', { name: 'Add My punch text' })).toBeVisible();

  const video = (await clips()).find((c) => c.type === 'media' && c.start === 0)!;
  await select([video.id]);
  await libTab('Effects');
  await lib('Effects').getByRole('button', { name: "Save this clip's look" }).click();
  await lib('Effects').getByRole('textbox', { name: 'Look name' }).fill('Warm grade');
  await lib('Effects').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(lib('Effects').getByRole('button', { name: 'Apply Warm grade look' })).toBeVisible();
  await page.screenshot({ path: join(shots, 'p9-my-library.png') });
});

test('compound clip: Ctrl+G groups, the inspector edits it, Ctrl+Shift+G ungroups', async () => {
  const pair = (await project()).tracks.find((t) => t.kind === 'video')!.clips.slice(0, 2).map((c) => c.id);
  expect(pair).toHaveLength(2);
  await select(pair);
  await page.keyboard.press('Control+g');
  await expect.poll(async () => (await clips()).filter((c) => c.type === 'compound').length).toBe(1);
  await expect(inspector().getByRole('textbox', { name: 'Compound clip name' })).toHaveValue('Compound 1');
  await inspector().getByRole('textbox', { name: 'Compound clip name' }).fill('Intro');
  expect(Object.values((await project()).compounds).map((g) => g.name)).toEqual(['Intro']);
  await seek(page, 4);
  await settled();
  await page.screenshot({ path: join(shots, 'p9-compound.png') });
  // Shortcuts are ignored while typing in a field.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Control+Shift+g');
  await expect.poll(async () => (await clips()).filter((c) => c.type === 'compound').length).toBe(0);
  const ids = new Set((await clips()).map((c) => c.id));
  for (const id of pair) expect(ids.has(id)).toBe(true);
});

test('video scopes read the rendered frame', async () => {
  await seek(page, 5);
  await settled();
  await page.getByRole('button', { name: 'Show video scopes' }).click();
  const scopes = page.getByRole('region', { name: 'Video scopes' });
  const lit = () => page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="scope-canvas"]')!;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    // Traces only: grid lines and labels are drawn faint (low alpha).
    for (let i = 0; i < d.length; i += 4) if (d[i + 3]! > 100 && d[i]! + d[i + 1]! + d[i + 2]! > 90) n++;
    return n;
  });
  for (const mode of ['Waveform', 'Parade', 'Vectorscope', 'Histogram']) {
    await scopes.getByRole('radio', { name: mode }).click();
    await expect.poll(lit, { timeout: 5000 }).toBeGreaterThan(mode === 'Vectorscope' ? 20 : 200);
    if (mode === 'Waveform' || mode === 'Vectorscope') await page.screenshot({ path: join(shots, `p9-scopes-${mode.toLowerCase()}.png`) });
  }
  await scopes.getByRole('button', { name: 'Close scopes' }).click();
  await expect(scopes).toHaveCount(0);
});

test('audio-only export as MP3', async () => {
  const file = join(out, 'story.mp3');
  await page.keyboard.press('Control+e');
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('radio', { name: 'Audio only' }).click();
  await dialog.getByRole('radio', { name: 'MP3' }).click();
  await dialog.getByRole('radio', { name: '192 kbps' }).click();
  await expect(dialog.getByText(/48 kHz stereo MP3 · 192 kbps/)).toBeVisible();
  await page.screenshot({ path: join(shots, 'p9-export-mp3.png') });
  await mockSaveDialog(app, file);
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(dialog.getByText(/Export finished/)).toBeVisible({ timeout: 120_000 });
  expect(existsSync(file)).toBe(true);
  const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,sample_rate,channels:format=duration', '-of', 'json', file]).toString();
  const info = JSON.parse(probe) as { streams: Array<{ codec_name: string; sample_rate: string; channels: number }>; format: { duration: string } };
  expect(info.streams).toHaveLength(1);
  expect(info.streams[0]!.codec_name).toBe('mp3');
  expect(info.streams[0]!.channels).toBe(2);
  expect(Number(info.format.duration)).toBeGreaterThan(5);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
});

test('a pack with a PNG sticker, a sound and a font: each lands in its library and works', async () => {
  await libTab('Packs');
  await mockOpenDialog(app, [mediaPackFile]);
  await lib('Packs').getByRole('button', { name: /Install a pack/ }).click();
  const rows = lib('Packs').getByRole('list', { name: 'Installed packs' }).getByRole('listitem');
  await expect(rows.filter({ hasText: 'Test media pack' })).toContainText('1 sticker, 1 sound, 1 font');

  // PNG sticker: an image clip on top, drawn by the shared render path.
  await seek(page, 1);
  await libTab('Stickers');
  await lib('Stickers').getByRole('group', { name: 'Test media pack stickers' }).getByRole('button', { name: 'Add Green dot sticker' }).click();
  await expect.poll(async () => Object.values((await project()).assets).some((a) => a.name === 'green-dot.png')).toBe(true);
  const dotId = Object.entries((await project()).assets).find(([, a]) => a.name === 'green-dot.png')![0];
  expect((await project()).assets[dotId]!.kind).toBe('image');
  const dot = (await clips()).find((c) => c.assetId === dotId)!;
  await seek(page, (dot.start + 1_000_000) / 1e6);
  await settled();
  const centre = await previewCentre();
  expect(centre[1]).toBeGreaterThan(150);
  expect(centre[0]).toBeLessThan(100);
  await page.screenshot({ path: join(shots, 'p9-pack-png-sticker.png') });

  // Sound: an audio clip with the pack file's length.
  await libTab('Audio');
  const sounds = lib('Audio').getByRole('list', { name: 'Pack sounds' });
  await expect(sounds.getByRole('listitem')).toContainText('Test tone');
  await sounds.getByRole('button', { name: 'Add Test tone sound' }).click();
  await expect.poll(async () => Object.values((await project()).assets).find((a) => a.name === 'tone.wav')?.kind).toBe('audio');
  const tone = Object.entries((await project()).assets).find(([, a]) => a.name === 'tone.wav')!;
  expect(tone[1].media.durationUs).toBeGreaterThan(1_400_000);
  expect(tone[1].media.durationUs).toBeLessThan(1_600_000);
  const toneClip = (await project()).tracks.find((t) => t.clips.some((c) => c.assetId === tone[0]))!;
  expect(toneClip.kind).toBe('audio');

  // Font: registered, offered in the text inspector, and it changes the rendered title.
  await expect.poll(() => page.evaluate(() => [...document.fonts].some((f) => f.family.includes('pack_e2e-media_lora') && f.status === 'loaded'))).toBe(true);
  const title = (await clips()).find((c) => c.type === 'text' && c.text!.content === 'BIG NEWS')!;
  await select([title.id]);
  await seek(page, (title.start + 1_000_000) / 1e6);
  await settled();
  const before = await previewFingerprint();
  await inspector().getByRole('combobox', { name: 'Font' }).selectOption({ label: 'Lora (pack copy)' });
  await expect.poll(async () => (await clips()).find((c) => c.id === title.id)!.text!.style.font).toBe('pack:e2e-media/lora');
  await settled();
  const after = await previewFingerprint();
  const changed = before.reduce((n, v, i) => n + (Math.abs(v - after[i]!) > 24 ? 1 : 0), 0);
  expect(changed).toBeGreaterThan(50);
  await page.screenshot({ path: join(shots, 'p9-pack-font.png') });
});
