/**
 * Playback memory soak (opt-in: `npm run test:soak`, SOAK_MINUTES to change the length; default 10).
 * Plays a graded, keyframed 60 s timeline in a loop and samples memory every 30 s. Fails if memory
 * keeps growing after warm-up or the page reports errors. Results go to tests/output/soak.json.
 */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fixtures, inspectorTab, launch, mockOpenDialog } from '../e2e/helpers';

const MINUTES = Number(process.env.SOAK_MINUTES ?? 10);
test.setTimeout((MINUTES + 3) * 60_000);

test(`playback for ${MINUTES} minutes does not leak memory`, async () => {
  const { app, page } = await launch();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: /^New Landscape project/ }).click();
  await mockOpenDialog(app, [join(fixtures, 'h264-1080p30.mp4')]);
  await page.getByRole('button', { name: 'Import media' }).first().click();
  await page.getByRole('list', { name: 'Imported media' }).getByRole('listitem').first().dblclick();
  const clips = page.getByTestId('lane-track_v1').getByTestId('clip');
  await clips.first().click();
  // A look that exercises the heavier shader paths: grade, curves, HSL, vignette, mask.
  await inspectorTab(page, 'Colour');
  const inspector = page.getByRole('region', { name: 'Inspector' });
  await inspector.getByRole('slider', { name: 'Exposure', exact: true }).fill('0.2');
  await inspector.getByRole('slider', { name: 'Reds saturation', exact: true }).fill('0.5');
  await inspectorTab(page, 'Video');
  await inspector.getByRole('slider', { name: 'Vignette', exact: true }).fill('0.4');
  await inspector.getByRole('group', { name: 'Mask shape' }).getByRole('button', { name: 'Circle' }).click();
  for (let i = 0; i < 11; i++) await page.keyboard.press('Control+d');
  await expect(clips).toHaveCount(12);

  const engine = () => page.evaluate(() => {
    const e = (window as unknown as { ffEngine: { isPlaying: boolean; seek(us: number): void; toggle(): void } }).ffEngine;
    if (!e.isPlaying) { e.seek(0); e.toggle(); }
  });
  const sample = async (minute: number) => {
    const total = await app.evaluate(({ app: a }) => a.getAppMetrics().reduce((s, m) => s + m.memory.workingSetSize, 0) / 1024);
    const heap = await page.evaluate(() => (performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / 1048576);
    return { minute: Math.round(minute * 10) / 10, totalMB: Math.round(total), rendererHeapMB: Math.round(heap) };
  };

  const samples: Array<{ minute: number; totalMB: number; rendererHeapMB: number }> = [];
  const start = Date.now();
  let nextSample = 0;
  while (Date.now() - start < MINUTES * 60_000) {
    await engine();
    const minute = (Date.now() - start) / 60_000;
    if (minute >= nextSample) { samples.push(await sample(minute)); console.log('[soak]', JSON.stringify(samples.at(-1))); nextSample += 0.5; }
    await page.waitForTimeout(1000);
  }
  samples.push(await sample((Date.now() - start) / 60_000));
  await app.close();

  const dir = resolve(import.meta.dirname, '../output');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'soak.json'), JSON.stringify({ minutes: MINUTES, samples, errors }, null, 2));

  expect(errors).toEqual([]);
  // After a two-minute warm-up, memory must not keep climbing: the last third may be at most 15%
  // above the warm-up level (decoder pools and caches fill early, then stay flat).
  const warm = samples.filter((s) => s.minute >= Math.min(2, MINUTES / 3));
  const base = Math.max(...warm.slice(0, 3).map((s) => s.totalMB));
  const tail = warm.slice(-Math.max(1, Math.floor(warm.length / 3)));
  const end = Math.max(...tail.map((s) => s.totalMB));
  console.log(`[soak] warm-up ${base} MB, end ${end} MB (${(((end - base) / base) * 100).toFixed(1)}%)`);
  expect(end).toBeLessThan(base * 1.15);
});
