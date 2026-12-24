import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  // CI runners have no GPU, so rendering and encoding run in software and take far longer.
  timeout: process.env.CI ? 300_000 : 90_000,
  expect: { timeout: 15_000 },
  workers: 1, // one Electron instance at a time: GPU decoders and audio devices are shared
  reporter: [['list']],
  outputDir: 'tests/output/playwright',
});
