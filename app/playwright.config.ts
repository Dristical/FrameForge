import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1, // one Electron instance at a time: GPU decoders and audio devices are shared
  reporter: [['list']],
  outputDir: 'tests/output/playwright',
});
