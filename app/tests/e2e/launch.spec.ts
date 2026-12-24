import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { launch, shots } from './helpers';

let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => { ({ app, page } = await launch()); });
test.afterAll(async () => { await app.close(); });

test('start screen offers all formats', async () => {
  await expect(page.getByRole('heading', { name: 'What are you making?' })).toBeVisible();
  for (const name of ['Vertical', 'Landscape', 'Square', 'Portrait']) {
    await expect(page.getByRole('button', { name: new RegExp(`^New ${name} project`) })).toBeVisible();
  }
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${shots}/start.png` });
});

test('choosing a format opens the editor with that canvas', async () => {
  await page.getByRole('radio', { name: '60' }).click();
  await page.getByRole('button', { name: /^New Vertical project/ }).click();
  await expect(page.getByLabel('Preview frame 1080 by 1920')).toBeVisible();
  await expect(page.getByText('1080×1920 · 60 fps')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible();
});

test('renaming the project updates the title bar and is undoable', async () => {
  const name = page.getByRole('textbox', { name: 'Name' });
  await name.fill('Launch teaser');
  await expect(page.locator('header').getByText('Launch teaser')).toBeVisible();
  await page.locator('body').click({ position: { x: 800, y: 300 } });
  await page.keyboard.press('Control+z');
  await expect(page.locator('header').getByText('Untitled project')).toBeVisible();
});

test('library tabs switch content', async () => {
  await page.getByRole('tab', { name: 'Transitions' }).click();
  await expect(page.getByRole('tabpanel')).toContainText('Dip to black');
  await page.getByRole('tab', { name: 'Media' }).click();
});

test('back to start returns to the format picker', async () => {
  await page.getByRole('button', { name: 'Back to start' }).click();
  await page.getByRole('button', { name: /^New Landscape project/ }).click();
  await expect(page.getByLabel('Preview frame 1920 by 1080')).toBeVisible();
});
