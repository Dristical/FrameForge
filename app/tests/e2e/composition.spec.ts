/**
 * Phase 4 acceptance: build a three-clip vertical edit with a title, a transition, a look and a
 * keyframed zoom entirely through the UI, then compare rendered frames against golden references.
 */
import { test, expect, type ElectronApplication, type Page, type Locator } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expectGolden, fixtures, launch, mockOpenDialog, seek, shots, inspectorTab } from './helpers';

let app: ElectronApplication;
let page: Page;

const files = ['h264-1080p30.mp4', 'vertical-1080x1920.mp4', 'still-1920x1080.png'].map((f) => join(fixtures, f));
const card = (name: string) => page.getByRole('list', { name: 'Imported media' }).getByRole('listitem').filter({ hasText: name });
const v1 = () => page.getByTestId('lane-track_v1').getByTestId('clip');
const textClip = () => page.locator('[data-clip-type="text"]');
const PPS = 40; // default timeline zoom, px per second

async function drag(from: Locator, dx: number, dy = 0) {
  // hover() waits until the element has stopped moving and is the one hit at its centre, so the
  // press can't land beside a handle that a late layout change has just shifted (seen once under
  // full-suite load: the trim never started).
  await from.hover();
  const b = (await from.boundingBox())!;
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}
const tab = (name: string) => page.getByRole('tablist', { name: 'Library' }).getByRole('tab', { name }).click();

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  for (const f of files) if (!existsSync(f)) throw new Error(`Missing fixture ${f}: run "npm run fixtures"`);
  ({ app, page } = await launch());
  page.on('pageerror', (e) => console.log('[page error]', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('[console error]', m.text()); });
  await page.getByRole('button', { name: /^New Vertical project/ }).click();
  await mockOpenDialog(app, files);
  await page.getByRole('button', { name: 'Import media' }).first().click();
  await expect(card('still-1920x1080.png')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { ffEngine: { fontsReady: boolean } }).ffEngine.fontsReady)).toBe(true);
});
test.afterAll(async () => { await app.close(); });

test('three clips side by side', async () => {
  await card('h264-1080p30.mp4').dblclick();
  await card('vertical-1080x1920.mp4').dblclick();
  await card('still-1920x1080.png').dblclick();
  await expect(v1()).toHaveCount(3);
  await expect(page.getByTestId('timecode')).toContainText('/ 00:14:00');
});

test('a title from the Text library, edited in the Inspector', async () => {
  await seek(page, 0);
  await tab('Text');
  await page.getByRole('button', { name: 'Add Title text' }).click();
  await expect(textClip()).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Inspector' }).getByRole('heading', { name: 'Text', exact: true }).first()).toBeVisible();
  await page.getByLabel('Text content').fill('FrameForge');
  await expect(textClip()).toContainText('FrameForge');
  // Added on a new overlay track above Video 1.
  await expect(page.getByText('Video 2')).toBeVisible();
});

test('dragging a clip edge trims it and snaps to the cut', async () => {
  // Title is 0–3 s; drag its end ~2 s right; snapping lands it exactly on the 5 s cut.
  await drag(textClip().getByTestId('trim-end'), 2 * PPS + 3);
  await expect(textClip()).toHaveAttribute('aria-label', /starts 0\.00 seconds, 5\.00 seconds long/);
});

test('dragging a clip body moves it in one undo step', async () => {
  await drag(textClip(), PPS);
  await expect(textClip()).toHaveAttribute('aria-label', /starts 1\.00 seconds/);
  await page.keyboard.press('Control+z');
  await expect(textClip()).toHaveAttribute('aria-label', /starts 0\.00 seconds/);
});

test('a dissolve on the first cut', async () => {
  await v1().nth(1).click();
  await tab('Transitions');
  await page.getByRole('button', { name: 'Apply Dissolve transition' }).click();
  await expect(page.getByTestId('transition')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Inspector' })).toContainText('Remove transition');
});

test('a look from the Effects library on the first clip', async () => {
  await v1().first().click();
  await tab('Effects');
  await page.getByRole('button', { name: 'Apply Mono look' }).click();
  await inspectorTab(page, 'Colour');
  await expect(page.getByRole('slider', { name: 'Saturation', exact: true })).toHaveValue('-1');
});

test('keyframed zoom on the photo', async () => {
  await v1().nth(2).click();
  await seek(page, 9);
  await inspectorTab(page, 'Video');
  await page.getByRole('button', { name: 'Add Scale keyframe at playhead' }).click();
  await seek(page, 13);
  await page.getByLabel('Scale', { exact: true }).fill('150');
  await expect(page.getByRole('button', { name: 'Remove Scale keyframe at playhead' })).toBeVisible();
  await seek(page, 11);
  await expect(page.getByLabel('Scale', { exact: true })).toHaveValue('125');
});

test('rendered frames match the golden references', async () => {
  await seek(page, 1);       // mono landscape clip, letterboxed, title fully in
  await expectGolden(page, 'p4-title-mono');
  await seek(page, 5);       // halfway through the dissolve
  await expectGolden(page, 'p4-dissolve');
  await seek(page, 7);       // vertical clip, title gone
  await expectGolden(page, 'p4-vertical');
  await seek(page, 11);      // photo halfway through its zoom
  await expectGolden(page, 'p4-zoom');
  await page.screenshot({ path: `${shots}/editor-composition.png` });
});
