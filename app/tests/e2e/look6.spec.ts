/**
 * Phase 6 through the UI: colour grading (adjust, wheels, HSL, curves, LUT import), crop, masks,
 * chroma key, blend modes, speed curves, reverse, volume keyframes, the keyframe graph, markers and
 * replace clip — plus preview = export with all of it applied.
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expectGolden, fixtures, inspectorTab, launch, mockOpenDialog, mockSaveDialog, previewBrightness, seek, shots } from './helpers';

let app: ElectronApplication;
let page: Page;
const out = mkdtempSync(join(tmpdir(), 'frameforge-look6-'));
const files = ['h264-1080p30.mp4', 'greenscreen-720p.mp4', 'still-1920x1080.png', 'motion-640x360.mp4'].map((f) => join(fixtures, f));
const card = (name: string) => page.getByRole('list', { name: 'Imported media' }).getByRole('listitem').filter({ hasText: name });
const v1 = () => page.getByTestId('lane-track_v1').getByTestId('clip');
const inspector = () => page.getByRole('region', { name: 'Inspector' });
const exportDialog = () => page.getByRole('dialog', { name: 'Export' });
const slider = (name: string) => inspector().getByRole('slider', { name, exact: true });

type Stores = { editor: { getState(): { doc: { project: { tracks: Array<{ id: string; kind: string; clips: Array<Record<string, unknown>> }> } } } }; media: { getState(): { byAsset: Record<string, { reverse?: { status: string } }> } } };
const clipState = (id: string) => page.evaluate((cid) => {
  const s = (window as unknown as { ffStores: Stores }).ffStores.editor.getState();
  return s.doc.project.tracks.flatMap((t) => t.clips).find((c) => c.id === cid) ?? null;
}, id);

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

/** Same thumbnail of a frame of a file, decoded by FFmpeg. */
function fileThumb(file: string, seconds: number): number[] {
  // Full-range RGB, then the same luma formula as previewThumb (format=gray would keep limited-range Y).
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-ss', seconds.toFixed(4), '-i', file, '-frames:v', '1', '-vf', 'scale=32:18:flags=area:in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20 });
  const g: number[] = [];
  for (let i = 0; i < rgb.length; i += 3) g.push(Math.round(0.299 * rgb[i]! + 0.587 * rgb[i + 1]! + 0.114 * rgb[i + 2]!));
  return g;
}

const mad = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0) / a.length;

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

async function settled() {
  await page.waitForFunction(() => (window as unknown as { ffEngine: { frameSettled: boolean } }).ffEngine.frameSettled, null, { timeout: 20_000 });
  await page.waitForTimeout(100);
  await page.waitForFunction(() => (window as unknown as { ffEngine: { frameSettled: boolean } }).ffEngine.frameSettled, null, { timeout: 20_000 });
}

async function selectedClipId() {
  return page.evaluate(() => (window as unknown as { ffStores: { editor: { getState(): { selection: string[] } } } }).ffStores.editor.getState().selection[0]!);
}

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  for (const f of files) if (!existsSync(f)) throw new Error(`Missing fixture ${f}: run "npm run fixtures"`);
  ({ app, page } = await launch());
  page.on('pageerror', (e) => console.log('[page error]', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('[console error]', m.text()); });
  await page.getByRole('button', { name: /^New Landscape project/ }).click();
  await mockOpenDialog(app, files);
  await page.getByRole('button', { name: 'Import media' }).first().click();
  await expect(card('still-1920x1080.png')).toBeVisible();
  await card('h264-1080p30.mp4').dblclick();
  await expect(v1()).toHaveCount(1);
});
test.afterAll(async () => { await app?.close().catch(() => undefined); });

test('a clip has Video, Effects, Colour, Speed and Audio tabs', async () => {
  await v1().first().click();
  const tabs = page.getByRole('tablist', { name: 'Clip settings' }).getByRole('tab');
  await expect(tabs).toHaveText(['Video', 'Effects', 'Colour', 'Speed', 'Audio']);
  await inspectorTab(page, 'Colour');
  await expect(inspector().getByRole('heading', { name: 'Colour wheels' })).toBeVisible();
  await page.keyboard.press('ArrowRight'); // tabs are keyboard-navigable
  await expect(inspector().getByRole('heading', { name: 'Speed', exact: true })).toBeVisible();
});

test('colour grade: exposure, wheels, HSL and curves change the picture and reset', async () => {
  await seek(page, 1);
  await v1().first().click();
  await inspectorTab(page, 'Colour');
  await settled();
  const before = await previewBrightness(page);
  await slider('Exposure').fill('0.5');
  await settled();
  // +1 EV on bright, saturated test footage clips a lot, so the gain is modest; -1 EV is not.
  expect(await previewBrightness(page)).toBeGreaterThan(before + 8);
  await slider('Exposure').fill('-0.5');
  await settled();
  expect(await previewBrightness(page)).toBeLessThan(before - 40);
  await slider('Exposure').fill('0');

  // Shadows wheel pushed toward blue (240°, lower-left of the wheel) by keyboard.
  const wheel = inspector().getByRole('slider', { name: 'Shadows colour' });
  await wheel.focus();
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Shift+ArrowLeft'); await page.keyboard.press('Shift+ArrowDown'); }
  await expect(wheel).toHaveAttribute('aria-valuetext', /Hue 225°/);
  await settled();
  const [r, , b] = await previewRgb(0, 0, 1, 1);
  expect(b).toBeGreaterThan(r);

  // HSL: drain the blues; curves: lift the black point.
  await inspector().getByRole('radio', { name: 'Blues' }).click();
  await slider('Blues saturation').fill('-1');
  const black = inspector().getByRole('slider', { name: 'Luma curve point 1' });
  await black.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowUp');
  await expect(black).toHaveAttribute('aria-valuenow', '38');
  await expectGolden(page, 'p6-grade');
  await page.screenshot({ path: join(shots, 'p6-colour.png') });

  for (const name of ['Reset colour wheels', 'Reset HSL', 'Reset curves']) await inspector().getByRole('button', { name }).click();
  await expect(black).toHaveAttribute('aria-valuenow', '0');
});

test('a .cube LUT imports, applies with intensity, and is refused when invalid', async () => {
  // An inverting 2×2×2 LUT.
  const lines = ['TITLE "Invert"', 'LUT_3D_SIZE 2'];
  for (let bb = 0; bb < 2; bb++) for (let g = 0; g < 2; g++) for (let rr = 0; rr < 2; rr++) lines.push(`${1 - rr} ${1 - g} ${1 - bb}`);
  const lut = join(out, 'invert.cube');
  writeFileSync(lut, lines.join('\n'));
  const bad = join(out, 'broken.cube');
  writeFileSync(bad, 'LUT_3D_SIZE 4\n0 0 0\n');

  await v1().first().click();
  await inspectorTab(page, 'Colour');
  await settled();
  const before = await previewThumb();
  await mockOpenDialog(app, [bad]);
  await inspector().getByRole('button', { name: 'Import a .cube LUT' }).click();
  await expect(page.getByText(/That LUT can't be used/)).toBeVisible();

  await mockOpenDialog(app, [lut]);
  await inspector().getByRole('button', { name: 'Import a .cube LUT' }).click();
  await expect(inspector().getByRole('combobox', { name: 'LUT' })).toHaveValue(/^lut-/);
  await settled();
  const inverted = await previewThumb();
  // Inverted: each pixel ≈ 255 - original.
  expect(mad(inverted, before.map((v) => 255 - v))).toBeLessThan(12);
  await slider('LUT intensity').fill('0.5');
  await settled();
  const half = await previewThumb();
  expect(Math.max(...half) - Math.min(...half)).toBeLessThan(80); // halfway to inverted is flat grey-ish
  await inspector().getByRole('combobox', { name: 'LUT' }).selectOption('');
});

test('crop, ellipse mask and blur render, and show in the golden frame', async () => {
  await v1().first().click();
  await inspectorTab(page, 'Video');
  await slider('Crop left').fill('0.2');
  await slider('Crop right').fill('0.2');
  await inspector().getByRole('group', { name: 'Mask shape' }).getByRole('button', { name: 'Circle' }).click();
  await slider('Mask feather').fill('0.3');
  await settled();
  // Corners are outside the crop/mask: black background.
  const corner = await previewRgb(0, 0, 0.1, 0.1);
  expect(Math.max(...corner)).toBeLessThan(10);
  const centre = await previewRgb(0.45, 0.45, 0.1, 0.1);
  expect(Math.max(...centre)).toBeGreaterThan(40);
  await expectGolden(page, 'p6-crop-mask');
  await page.screenshot({ path: join(shots, 'p6-video-tab.png') });
  await inspector().getByRole('button', { name: 'Remove mask' }).click();
  await inspector().getByRole('button', { name: 'Reset crop' }).click();
});

test('chroma key removes the green screen over the clip below; blend modes apply', async () => {
  await page.getByRole('button', { name: 'Add video track' }).click();
  const lanes = page.locator('[data-testid^="lane-track_"]');
  const v2 = lanes.filter({ hasNot: page.locator('[data-testid="lane-track_v1"]') }).first();
  const v2Id = (await v2.getAttribute('data-testid'))!;
  expect(v2Id).not.toBe('lane-track_a1');
  const green = page.getByTestId(v2Id).getByTestId('clip');
  // Synthetic HTML5 drag-and-drop occasionally loses the drop in Playwright; retry the real gesture.
  await expect(async () => {
    if (await green.count() === 0) await card('greenscreen-720p.mp4').dragTo(page.getByTestId(v2Id), { targetPosition: { x: 4, y: 20 } });
    await expect(green).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await seek(page, 1);
  await green.click();
  await settled();
  // Before keying the corner is pure green.
  let [r, g, b] = await previewRgb(0.02, 0.02, 0.08, 0.08);
  expect(g).toBeGreaterThan(200);
  expect(r + b).toBeLessThan(60);

  await inspectorTab(page, 'Video');
  await inspector().getByLabel('Chroma key', { exact: true }).check();
  await settled();
  [r, g, b] = await previewRgb(0.02, 0.02, 0.08, 0.08);
  expect(g - (r + b) / 2).toBeLessThan(40); // the video below shows through
  const square = await previewRgb(0.45, 0.4, 0.08, 0.15);
  expect(square[0]).toBeGreaterThan(150); // the red subject stays
  await expectGolden(page, 'p6-chroma');

  await inspector().getByRole('combobox', { name: 'Blend mode' }).selectOption('multiply');
  await settled();
  const multiplied = await previewRgb(0.45, 0.4, 0.08, 0.15);
  expect(multiplied[1]).toBeLessThan(square[1] - 5); // multiply darkens the red square by what's below
  await page.screenshot({ path: join(shots, 'p6-chroma.png') });
  await page.keyboard.press('Delete');
  await expect(green).toHaveCount(0);
});

test('speed curve: presets change the length, the editor edits it, undo restores', async () => {
  await v1().first().click();
  const id = await selectedClipId();
  await inspectorTab(page, 'Speed');
  await inspector().getByRole('group', { name: 'Speed mode' }).getByRole('button', { name: 'Curve' }).click();
  await inspector().getByRole('group', { name: 'Speed curve presets' }).getByRole('button', { name: 'Hero moment' }).click();
  await expect(v1().first()).toContainText('Curve');
  const c = (await clipState(id))! as { duration: number; ramp: unknown[] };
  expect(c.ramp).toHaveLength(5);
  expect(c.duration).toBeGreaterThan(2_800_000);
  expect(c.duration).toBeLessThan(2_950_000); // 5 s of source at an average of 1.745×
  const point = inspector().getByRole('slider', { name: 'Speed point 1' });
  await point.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown'); // 2× → about 1.24× at the start
  const slower = (await clipState(id))! as { duration: number };
  expect(slower.duration).toBeGreaterThan(c.duration);
  await page.screenshot({ path: join(shots, 'p6-speed-curve.png') });
  await expect(inspector()).toContainText('Sound is silent while a speed curve is on');
  // Consecutive curve edits merge into one undo step: undo the edits, the preset, and Curve mode.
  for (let i = 0; i < 3 && ((await clipState(id))! as { ramp: unknown }).ramp; i++) await page.keyboard.press('Control+z');
  expect(((await clipState(id))! as { ramp: unknown }).ramp).toBeNull();
  await expect(v1().first()).toHaveAttribute('aria-label', /5\.00 seconds long/);
});

test('reverse plays the clip backwards, before and after the reversed file is ready', async () => {
  // Use the sweeping-bar clip: every frame differs, so forward and backward are easy to tell apart.
  await v1().first().click();
  await inspectorTab(page, 'Video');
  await inspector().getByRole('combobox', { name: 'Replace clip media' }).selectOption({ label: 'motion-640x360.mp4' });
  await inspectorTab(page, 'Speed');
  await inspector().getByLabel('Play clip in reverse').check();
  await expect(v1().first()).toContainText('Reverse');
  const original = join(fixtures, 'motion-640x360.mp4');
  const check = async (label: string) => {
    for (const t of [0.5, 3.2]) {
      await seek(page, t);
      await settled();
      const shown = await previewThumb();
      const diff = mad(shown, fileThumb(original, 5 - 1 / 30 - t));
      const forward = mad(shown, fileThumb(original, t)); // what an un-reversed clip would show
      console.log(`[reverse ${label}] t=${t}s diff ${diff.toFixed(2)} (forward frame would be ${forward.toFixed(2)})`);
      expect(diff).toBeLessThan(6);
      expect(forward).toBeGreaterThan(diff + 3);
    }
  };
  await check('fallback');
  await page.waitForFunction(() => {
    const m = (window as unknown as { ffStores: Stores }).ffStores.media.getState().byAsset;
    return Object.values(m).some((a) => a.reverse?.status === 'done');
  }, null, { timeout: 60_000 });
  await check('reversed file');
  await inspector().getByLabel('Play clip in reverse').uncheck();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z'); // un-reverse, reverse, replace
  await expect(v1().first()).toContainText('h264-1080p30.mp4');
  await expect(v1().first()).not.toContainText('Reverse');
});

test('volume keyframes: diamond, graph, line on the clip, exported loudness follows', async () => {
  await v1().first().click();
  await inspectorTab(page, 'Audio');
  await seek(page, 0);
  await inspector().getByRole('button', { name: 'Add Volume keyframe at playhead' }).click();
  await slider('Clip volume').fill('0');
  await seek(page, 3);
  await inspector().getByRole('button', { name: 'Add Volume keyframe at playhead' }).click();
  await slider('Clip volume').fill('1');
  await expect(inspector().getByRole('group', { name: 'Volume animation graph' })).toBeVisible();
  await expect(v1().first().locator('svg polyline')).toHaveCount(1);
  await page.screenshot({ path: join(shots, 'p6-volume-keys.png') });

  const wav = join(out, 'volume.wav');
  await page.keyboard.press('Control+e');
  await exportDialog().getByRole('radio', { name: 'Audio only' }).click();
  await mockSaveDialog(app, wav);
  await exportDialog().getByRole('button', { name: 'Export', exact: true }).click();
  await expect(exportDialog().getByText(/Export finished/)).toBeVisible({ timeout: 60_000 });
  await exportDialog().getByRole('button', { name: 'Done' }).click();
  const db = (from: number) => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(from), '-t', '0.4', '-i', wav, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
    return Number(/mean_volume: (-?[\d.]+) dB/.exec(r.stderr)?.[1] ?? -Infinity);
  };
  const early = db(0.2), late = db(3.5);
  console.log(`[volume keys] 0.2s ${early} dB, 3.5s ${late} dB`);
  expect(late).toBeGreaterThan(early + 12);
});

test('keyframe graph: drag a transform key and change its easing', async () => {
  await v1().first().click();
  const id = await selectedClipId();
  await inspectorTab(page, 'Video');
  await seek(page, 0.5);
  await inspector().getByRole('button', { name: 'Add Scale keyframe at playhead' }).click();
  await seek(page, 2.5);
  await page.getByLabel('Scale', { exact: true }).fill('140');
  const graph = inspector().getByRole('group', { name: 'Scale animation graph' });
  await expect(graph).toBeVisible();
  const key = graph.getByRole('button', { name: /Scale keyframe at 2\.50 s/ });
  const box = (await key.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 - 10, { steps: 5 });
  await page.mouse.up();
  const keys = ((await clipState(id))! as { transform: { scale: { keyframes: Array<{ t: number; value: number; easing: string }> } } }).transform.scale.keyframes;
  expect(keys[1]!.t).toBeGreaterThan(2_500_000);
  expect(keys[1]!.value).toBeGreaterThan(1.4);
  await graph.getByRole('button', { name: /Scale keyframe at 0\.50 s/ }).click();
  await inspector().getByRole('combobox', { name: 'Easing after the selected keyframe' }).selectOption('linear');
  const eased = ((await clipState(id))! as { transform: { scale: { keyframes: Array<{ easing: string }> } } }).transform.scale.keyframes;
  expect(eased[0]!.easing).toBe('linear');
  await page.screenshot({ path: join(shots, 'p6-keyframe-graph.png') });
  // Leave the clip unanimated for later tests.
  await inspector().getByRole('button', { name: /Scale keyframe at playhead/ }).click({ button: 'right' });
});

test('markers: M adds one at the playhead, it can be named, and M removes it', async () => {
  await seek(page, 2);
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('m');
  const marker = page.getByTestId('marker');
  await expect(marker).toHaveCount(1);
  await expect(inspector().getByRole('heading', { name: 'Marker' }).or(page.getByText('Marker', { exact: true })).first()).toBeVisible();
  // Typed key by key, like a person: the marker must stay selected while it's being named.
  await inspector().getByLabel('Marker name').pressSequentially('Beat drop');
  await expect(marker).toHaveAttribute('aria-label', /Marker Beat drop at 2\.00 seconds/);
  await page.screenshot({ path: join(shots, 'p6-markers.png') });
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('m');
  await expect(marker).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(marker).toHaveCount(1);
});

test('replace clip swaps the media and keeps its place', async () => {
  await v1().first().click();
  await inspectorTab(page, 'Video');
  await inspector().getByRole('combobox', { name: 'Replace clip media' }).selectOption({ label: 'still-1920x1080.png' });
  await expect(v1().first()).toContainText('still-1920x1080.png');
  await expect(v1().first()).toHaveAttribute('aria-label', /starts 0\.00 seconds, 5\.00 seconds long/);
  await page.keyboard.press('Control+z');
  await expect(v1().first()).toContainText('h264-1080p30.mp4');
});

test('preview = export with a full look (grade, crop, vignette, blend) applied', async () => {
  // Measured: with no look at all this comparison gives the same ~5 diff / ~1.5 shift (colour
  // conversion of the saturated test card at thumbnail size), so these limits catch real mismatches.
  await v1().first().click();
  await inspectorTab(page, 'Colour');
  await slider('Exposure').fill('0.2');
  await slider('Tint').fill('0.4');
  await inspector().getByRole('radio', { name: 'Reds' }).click();
  await slider('Reds hue').fill('0.6');
  await inspectorTab(page, 'Video');
  await slider('Crop top').fill('0.1');
  await slider('Vignette').fill('0.6');
  const file = join(out, 'look.mp4');
  await page.keyboard.press('Control+e');
  await exportDialog().getByRole('radio', { name: 'Video' }).click();
  await mockSaveDialog(app, file);
  await exportDialog().getByRole('button', { name: 'Export', exact: true }).click();
  await expect(exportDialog().getByText(/Export finished/)).toBeVisible({ timeout: 120_000 });
  await exportDialog().getByRole('button', { name: 'Done' }).click();
  for (const t of [1, 3.5]) {
    await seek(page, t);
    await settled();
    const shown = await previewThumb(), exported = fileThumb(file, t);
    const diff = mad(shown, exported);
    // Per-pixel differences at this size come from resampling crop/vignette edges; a real mismatch
    // in the look would also shift the mean.
    const bias = shown.reduce((sum, v, i) => sum + v - exported[i]!, 0) / shown.length;
    console.log(`[preview=export look] t=${t}s diff ${diff.toFixed(2)}, mean shift ${bias.toFixed(2)}`);
    expect(diff).toBeLessThan(6);
    expect(Math.abs(bias)).toBeLessThan(2.5);
  }
});
