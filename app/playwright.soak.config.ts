import { defineConfig } from '@playwright/test';

/** Long-running checks kept out of the normal E2E run (`npm run test:soak`). */
export default defineConfig({
  testDir: 'tests/soak',
  testMatch: '*.soak.ts',
  workers: 1,
  reporter: [['line']],
  expect: { timeout: 15_000 },
  outputDir: 'tests/output/playwright-soak',
});
