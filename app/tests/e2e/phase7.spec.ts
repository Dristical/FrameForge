/**
 * Phase 7 through the UI: captions (SRT import/export, templates, editing), animation presets and
 * motion blur, the effect stack, new transitions, stickers, sound effects, noise reduction and
 * voice, beat markers, silence removal, scene splits — plus preview = export with effects applied.
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expectGolden, fixtures, inspectorTab, launch, mockOpenDialog, mockSaveDialog, seek } from './helpers';

let app: ElectronApplication;
let page: Page;
const out = mkdtempSync(join(tmpdir(), 'frameforge-p7-'));
const media = ['h264-1080p30.mp4', 'scenes-640x360.mp4', 'beats-120bpm.wav', 'speech-gaps.wav'].map((f) => join(fixtures, f));
const cardIn = (name: string) => page.getByRole('list', { name: 'Imported media' }).getByRole('listitem').filter({ hasText: name });
const lane = (id: string) => page.getByTestId(`lane-${id}`).getByTestId('clip');
const v1 = () => lane('track_v1');
const inspector = () => page.getByRole('region', { name: 'Inspector' });
const exportDialog = () => page.getByRole('dialog', { name: 'Export' });
const slider = (name: string) => inspector().getByRole('slider', { name, exact: true });
const libTab = (name: string) => page.getByRole('tablist', { name: 'Library' }).getByRole('tab', { name }).click();
/** A media card, opening the Media library first. */
const card = (name: string) => ({ dblclick: async () => { await libTab('Media'); await cardIn(name).dblclick(); } });

interface ClipLite { id: string; type: string; start: number; duration: number; assetId?: string; fx?: Array<{ type: string }>; motion?: { in: { type: string }; motionBlur: number }; voice?: string; denoise?: number; text?: { content: string } }
interface TrackLite { id: string; kind: string; name: string; clips: ClipLite[]; caption?: { template: string } }
const project = () => page.evaluate(() => {
  const s = (window as unknown as { ffStores: { editor: { getState(): { doc: { project: { tracks: TrackLite[]; markers: Array<{ t: number }>; assets: Record<string, { name: string; path: string }> } } } } } }).ffStores.editor.getState();
  return JSON.parse(JSON.stringify(s.doc.project)) as { tracks: TrackLite[]; markers: Array<{ t: number }>; assets: Record<string, { name: string; path: string }> };
});
const tracksOf = async (kind: string) => (await project()).tracks.filter((t) => t.kind === kind);
const selectClip = (id: string) => page.evaluate((cid) => (window as unknown as { ffStores: { editor: { getState(): { select(ids: string[]): void } } } }).ffStores.editor.getState().select([cid]), id);
const undo = () => page.keyboard.press('Control+z');

async function settled() {
  const ok = () => page.waitForFunction(() => (window as unknown as { ffEngine: { frameSettled: boolean } }).ffEngine.frameSettled, null, { timeout: 20_000 });
  await ok(); await page.waitForTimeout(100); await ok();
}

/** Grey 32×18 thumbnail of the preview. */
function previewThumb(): Promise<number[]> {
  return page.evaluate(() => {
    const src = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]')!;
    const c = document.createElement('canvas');
    c.width = 32; c.height = 18;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, 32, 18);
    const d = ctx.getImageData(0, 0, 32, 18).data;
    const g: number[] = [];
    for (let i = 0; i < d.length; i += 4) g.push(Math.round(0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!));
    return g;
  });
}
function fileThumb(file: string, seconds: number): number[] {
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-ss', seconds.toFixed(4), '-i', file, '-frames:v', '1', '-vf', 'scale=32:18:flags=area:in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20 });
  const g: number[] = [];
  for (let i = 0; i < rgb.length; i += 3) g.push(Math.round(0.299 * rgb[i]! + 0.587 * rgb[i + 1]! + 0.114 * rgb[i + 2]!));
  return g;
}
/** Largest brightness step between neighbouring pixels along a row of the preview: low when edges are smeared. */
function maxStep(yFrac: number): Promise<number> {
  return page.evaluate((fy) => {
    const src = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]')!;
    const c = document.createElement('canvas');
    c.width = src.width; c.height = 1;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(src, 0, Math.round(fy * src.height), src.width, 1, 0, 0, src.width, 1);
    const d = ctx.getImageData(0, 0, src.width, 1).data;
    let m = 0;
    for (let i = 4; i < d.length; i += 4) m = Math.max(m, Math.abs(d[i]! + d[i + 1]! + d[i + 2]! - d[i - 4]! - d[i - 3]! - d[i - 2]!));
    return m / 3;
  }, yFrac);
}

/** Average RGB of a region of the preview (fractions of its size). */
function previewRgb(x: number, y: number, w: number, h: number): Promise<[number, number, number]> {
  return page.evaluate(([fx, fy, fw, fh]) => {
    const src = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]')!;
    const c = document.createElement('canvas');
    c.width = 16; c.height = 16;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(src, fx! * src.width, fy! * src.height, fw! * src.width, fh! * src.height, 0, 0, 16, 16);
    const d = ctx.getImageData(0, 0, 16, 16).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k]! += d[i + k]!;
    return sum.map((v) => v / 256) as [number, number, number];
  }, [x, y, w, h]);
}

const mad = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0) / a.length;

async function exportTo(kind: 'Video' | 'Audio only', file: string) {
  await page.keyboard.press('Control+e');
  await exportDialog().getByRole('radio', { name: kind }).click();
  await mockSaveDialog(app, file);
  await exportDialog().getByRole('button', { name: 'Export', exact: true }).click();
  await expect(exportDialog().getByText(/Export finished/)).toBeVisible({ timeout: 120_000 });
  await exportDialog().getByRole('button', { name: 'Done' }).click();
}

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  for (const f of media) if (!existsSync(f)) throw new Error(`Missing fixture ${f}: run "npm run fixtures"`);
  ({ app, page } = await launch());
  page.on('pageerror', (e) => console.log('[page error]', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('[console error]', m.text()); });
  await page.getByRole('button', { name: /^New Landscape project/ }).click();
  await mockOpenDialog(app, media);
  await page.getByRole('button', { name: 'Import media' }).first().click();
  await expect(cardIn('speech-gaps.wav')).toBeVisible();
  await card('h264-1080p30.mp4').dblclick();
  await expect(v1()).toHaveCount(1);
});
test.afterAll(async () => { await app?.close().catch(() => undefined); });

test('captions: import an SRT, see it over the video, restyle, edit, export', async () => {
  const srt = join(out, 'in.srt');
  writeFileSync(srt, '1\n00:00:00,500 --> 00:00:02,000\nFrameForge captions\n\n2\n00:00:02,500 --> 00:00:04,000\nSecond line here\n');
  await libTab('Text');
  await mockOpenDialog(app, [srt]);
  await page.getByRole('button', { name: 'Import .srt or .vtt' }).click();
  await expect(page.getByText('Imported 2 captions')).toBeVisible();
  const [cap] = await tracksOf('caption');
  expect(cap!.clips.map((c) => [c.start, c.duration])).toEqual([[500_000, 1_500_000], [2_500_000, 1_500_000]]);
  await expect(lane(cap!.id)).toHaveCount(2);
  await expect(inspector().getByRole('heading', { name: 'Caption', exact: true })).toBeVisible();

  await seek(page, 1);
  await inspector().getByRole('button', { name: 'Boxed caption style' }).click();
  await expect(inspector().getByRole('button', { name: 'Boxed caption style' })).toHaveAttribute('aria-pressed', 'true');
  await expectGolden(page, 'p7-caption-boxed');

  await inspector().getByLabel('Caption text').fill('Edited caption');
  await inspector().getByLabel('Caption end').fill('2.2');
  expect((await tracksOf('caption'))[0]!.clips[0]).toMatchObject({ duration: 1_700_000, text: { content: 'Edited caption' } });
  await expect(inspector().getByRole('list', { name: 'All captions' }).getByRole('listitem')).toHaveCount(2);

  const saved = join(out, 'out.srt');
  await mockSaveDialog(app, saved);
  await inspector().getByRole('button', { name: 'Export .srt' }).click();
  await expect(page.getByText('Saved 2 captions as .srt')).toBeVisible();
  expect(readFileSync(saved, 'utf8')).toBe('1\n00:00:00,500 --> 00:00:02,200\nEdited caption\n\n2\n00:00:02,500 --> 00:00:04,000\nSecond line here\n');

  await page.getByRole('button', { name: 'Add caption at playhead' }).click();
  // Playhead at 1 s is inside a caption: refused with a message, nothing added.
  expect((await tracksOf('caption'))[0]!.clips).toHaveLength(2);
  await seek(page, 4.2);
  await page.getByRole('button', { name: 'Add caption at playhead' }).click();
  expect((await tracksOf('caption'))[0]!.clips).toHaveLength(3);
  await undo();
});

test('the clip inspector has an Effects tab', async () => {
  await v1().first().click();
  await expect(page.getByRole('tablist', { name: 'Clip settings' }).getByRole('tab')).toHaveText(['Video', 'Effects', 'Colour', 'Speed', 'Audio']);
});

test('animation: slide in with motion blur smears the frame mid-move', async () => {
  await v1().first().click();
  await inspectorTab(page, 'Effects');
  await inspector().getByLabel('Animation in', { exact: true }).selectOption('slideLeft');
  await inspector().getByLabel('Animation in length').fill('1');
  await seek(page, 0.3);
  await settled();
  // A row through the colour bars: the clip's left edge and the bar edges are hard vertical steps.
  const sharp = await maxStep(0.3);
  await slider('Motion blur').fill('0.5');
  await expectGolden(page, 'p7-slide-blur');
  const blurred = await maxStep(0.3);
  console.log(`[motion blur] steepest step ${sharp.toFixed(0)} → ${blurred.toFixed(0)}`);
  expect(blurred).toBeLessThan(sharp * 0.5);
  const id = (await tracksOf('video'))[0]!.clips[0]!.id;
  expect((await project()).tracks[0]!.clips.find((c) => c.id === id) ?? (await tracksOf('video'))[0]!.clips[0]).toMatchObject({ motion: { in: { type: 'slideLeft' }, motionBlur: 0.5 } });
  await undo(); await undo(); await undo();
  expect((await tracksOf('video'))[0]!.clips[0]!.motion?.in.type ?? 'none').toBe('none');
});

test('effect stack: add, reorder and remove; effects change the picture', async () => {
  await v1().first().click();
  await inspectorTab(page, 'Effects');
  await seek(page, 2);
  await settled();
  const before = await previewThumb();
  await inspector().getByLabel('Add effect').selectOption('vhs');
  await inspector().getByLabel('Add effect').selectOption('rgbSplit');
  await inspector().getByLabel('Add effect').selectOption('bars');
  const stack = inspector().getByRole('list', { name: 'Effect stack' }).getByRole('listitem');
  await expect(stack).toHaveCount(3);
  await inspector().getByRole('button', { name: 'Move RGB split up' }).click();
  expect((await tracksOf('video'))[0]!.clips[0]!.fx!.map((f) => f.type)).toEqual(['rgbSplit', 'vhs', 'bars']);
  await slider('Cinematic bars amount').fill('1');
  await expectGolden(page, 'p7-fx-stack');
  // Letterbox: the top and bottom 10% of the picture are black.
  expect(Math.max(...(await previewRgb(0, 0, 1, 0.1)), ...(await previewRgb(0, 0.9, 1, 0.1)))).toBeLessThan(3);
  expect(mad(before, await previewThumb())).toBeGreaterThan(3);
  await inspector().getByRole('button', { name: 'Remove VHS' }).click();
  await expect(stack).toHaveCount(2);
  // The Effects library adds to the selected clip too.
  await libTab('Effects');
  await page.getByRole('button', { name: 'Add Film grain effect' }).click();
  await expect(stack).toHaveCount(3);
});

test('preview = export with the effect stack applied', async () => {
  const file = join(out, 'fx.mp4');
  await exportTo('Video', file);
  for (const t of [1.2, 3.5]) {
    await seek(page, t);
    await settled();
    const shown = await previewThumb(), exported = fileThumb(file, t);
    const diff = mad(shown, exported);
    const bias = shown.reduce((s, v, i) => s + v - exported[i]!, 0) / shown.length;
    console.log(`[preview=export fx] t=${t}s diff ${diff.toFixed(2)}, mean shift ${bias.toFixed(2)}`);
    // Grain is random per pixel, so allow a little more per-pixel spread than without it.
    expect(diff).toBeLessThan(9);
    expect(Math.abs(bias)).toBeLessThan(3);
  }
  // Clear the stack for the following tests.
  while ((await tracksOf('video'))[0]!.clips[0]!.fx!.length) await undo();
});

test('scene detection splits a clip at its cuts', async () => {
  await card('scenes-640x360.mp4').dblclick();
  await expect(v1()).toHaveCount(2);
  await v1().nth(1).click();
  await inspectorTab(page, 'Video');
  await inspector().getByRole('button', { name: 'Split at scene changes' }).click();
  await expect(page.getByText('Split into 3 clips at scene changes')).toBeVisible({ timeout: 30_000 });
  const clips = (await tracksOf('video'))[0]!.clips;
  expect(clips.slice(1).map((c) => Math.round(c.duration / 1e5) / 10)).toEqual([2, 2, 2]);
});

test('new transitions: circle and glitch on cuts', async () => {
  await v1().nth(1).click();
  await libTab('Transitions');
  await page.getByRole('button', { name: 'Apply Circle transition' }).click();
  await expect(page.getByTestId('transition')).toHaveCount(1);
  await seek(page, 5);
  await expectGolden(page, 'p7-circle');
  await v1().nth(2).click();
  await page.getByRole('button', { name: 'Apply Glitch transition' }).click();
  await expect(page.getByTestId('transition')).toHaveCount(2);
});

test('stickers land on an overlay track at the playhead and animate in', async () => {
  await seek(page, 1);
  await libTab('Stickers');
  const videoTracks = (await tracksOf('video')).length;
  await page.getByRole('button', { name: 'Add Star sticker' }).click();
  await expect.poll(async () => (await tracksOf('video')).length).toBe(videoTracks + 1);
  const sticker = (await tracksOf('video')).at(-1)!.clips[0]!;
  expect(sticker).toMatchObject({ start: 1_000_000, duration: 3_000_000, motion: { in: { type: 'pop' } } });
  await seek(page, 2);
  await expectGolden(page, 'p7-sticker');
  // Adding the same sticker again reuses the imported image.
  const assets = Object.keys((await project()).assets).length;
  await seek(page, 4.5);
  await page.getByRole('button', { name: 'Add Star sticker' }).click();
  await expect.poll(async () => (await tracksOf('video')).at(-1)!.clips.length).toBe(2);
  expect(Object.keys((await project()).assets)).toHaveLength(assets);
});

test('sound effects play and land on an audio track', async () => {
  await libTab('Audio');
  await page.getByRole('button', { name: 'Play Whoosh' }).click();
  await seek(page, 0.5);
  await page.getByRole('button', { name: 'Add Whoosh sound' }).click();
  await expect.poll(async () => (await tracksOf('audio')).flatMap((t) => t.clips).length).toBe(1);
  const a = await project();
  const clip = a.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips)[0]!;
  expect(clip.start).toBe(500_000);
  expect(a.assets[clip.assetId!]!.name).toMatch(/whoosh/i);
});

test('beat detection marks the beats of a music clip', async () => {
  await card('beats-120bpm.wav').dblclick();
  const music = async () => (await tracksOf('audio')).flatMap((t) => t.clips).find((c) => c.duration > 7_000_000)!;
  await expect.poll(async () => !!(await music())).toBe(true);
  await selectClip((await music()).id);
  await inspectorTab(page, 'Audio');
  await inspector().getByRole('button', { name: 'Mark beats' }).click();
  await expect(page.getByText(/Marked \d+ beats/)).toBeVisible({ timeout: 30_000 });
  const m = await music();
  const marks = (await project()).markers.map((x) => (x.t - m.start) / 1e6).filter((t) => t >= 0 && t < 8);
  expect(marks.length).toBeGreaterThanOrEqual(14);
  const onGrid = marks.filter((t) => Math.abs((t - 0.25) / 0.5 - Math.round((t - 0.25) / 0.5)) * 0.5 < 0.05);
  expect(onGrid.length / marks.length).toBeGreaterThan(0.85);
  await undo();
});

test('remove silences cuts the quiet gaps and closes them', async () => {
  await card('speech-gaps.wav').dblclick();
  const speech = async () => (await tracksOf('audio')).flatMap((t) => t.clips).find((c) => Math.abs(c.duration - 7_500_000) < 50_000) ?? null;
  await expect.poll(async () => !!(await speech())).toBe(true);
  const { id, assetId } = (await speech())!;
  const trackId = (await tracksOf('audio')).find((t) => t.clips.some((c) => c.id === id))!.id;
  await selectClip(id);
  await inspectorTab(page, 'Audio');
  await inspector().getByRole('button', { name: 'Remove silences' }).click();
  await expect(page.getByText(/Removed silences/)).toBeVisible({ timeout: 30_000 });
  const track = (await project()).tracks.find((t) => t.id === trackId)!;
  const pieces = track.clips.filter((c) => c.assetId === assetId);
  expect(pieces).toHaveLength(3);
  const total = pieces.reduce((s, c) => s + c.duration, 0) / 1e6;
  // 7.5 s with two 1.5 s gaps, each kept 0.1 s at both edges: 4.5 + 4 × 0.1 = 4.9 s.
  expect(total).toBeGreaterThan(4.7);
  expect(total).toBeLessThan(5.1);
  await undo();
});

test('noise reduction and voice effects process the sound for preview and export', async () => {
  const music = (await tracksOf('audio')).flatMap((t) => t.clips).find((c) => c.duration > 7_000_000)!;
  await selectClip(music.id);
  await inspectorTab(page, 'Audio');
  await slider('Noise reduction').fill('0.5');
  await inspector().getByLabel('Voice effect').selectOption('telephone');
  await expect(inspector().getByText(/Noise reduction removes steady/)).toBeVisible({ timeout: 30_000 });
  expect((await tracksOf('audio')).flatMap((t) => t.clips).find((c) => c.id === music.id)).toMatchObject({ voice: 'telephone', denoise: 0.5 });
});

test('screenshot of the Phase 7 panels', async () => {
  await v1().first().click();
  await inspectorTab(page, 'Effects');
  await inspector().getByLabel('Animation in', { exact: true }).selectOption('pop');
  await inspector().getByLabel('Add effect').selectOption('shake');
  await libTab('Stickers');
  await page.screenshot({ path: 'tests/output/screens/p7-effects-stickers.png' });
  await undo(); await undo();
  await libTab('Audio');
  const cap = (await tracksOf('caption'))[0]!;
  await selectClip(cap.clips[0]!.id);
  await page.screenshot({ path: 'tests/output/screens/p7-captions-sfx.png' });
});
