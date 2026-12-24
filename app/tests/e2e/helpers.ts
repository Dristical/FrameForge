import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const appDir = resolve(import.meta.dirname, '../..');
export const fixtures = resolve(appDir, 'tests/fixtures/generated');
export const shots = resolve(appDir, 'tests/output/screens');

/**
 * The installed FrameForge.exe to test instead of the dev build (set by scripts/test-installer.ts).
 * It runs with every folder holding ffmpeg.exe removed from its PATH, so only the bundled FFmpeg
 * can work; the test process keeps PATH for its own ffprobe checks.
 */
export const installedExe = process.env.FRAMEFORGE_APP_EXE;
const pathWithoutFfmpeg = () => (process.env.PATH ?? '').split(';').filter((d) => d && !existsSync(join(d, 'ffmpeg.exe'))).join(';');

/** Launch the built app (or the installed one) with an isolated, throwaway profile. */
export async function launch(existingUserData?: string): Promise<{ app: ElectronApplication; page: Page; userData: string }> {
  const userData = existingUserData ?? mkdtempSync(join(tmpdir(), 'frameforge-e2e-'));
  // FFmpeg path overrides would bypass the bundled copy, so they're dropped.
  const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined && !/^FRAMEFORGE_FF(MPEG|PROBE)$/.test(e[0])));
  const env = { ...inherited, FRAMEFORGE_USER_DATA: userData, FRAMEFORGE_NO_CLOSE_PROMPT: '1' };
  const app = installedExe
    ? await electron.launch({ executablePath: installedExe, args: [], env: { ...env, PATH: pathWithoutFfmpeg() } })
    : await electron.launch({ args: [appDir], env });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1600, height: 940 });
  return { app, page, userData };
}

/** Make the next "Import media" file dialog return these files. */
export async function mockOpenDialog(app: ElectronApplication, files: string[]) {
  await app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: paths })) as typeof dialog.showOpenDialog;
  }, files);
}

/** Make the next save dialog (export, save project) return this path. */
export async function mockSaveDialog(app: ElectronApplication, file: string) {
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as typeof dialog.showSaveDialog;
  }, file);
}

/** Switch the inspector to one of a clip's tabs (Video, Colour, Speed, Audio). */
export async function inspectorTab(page: Page, name: 'Video' | 'Effects' | 'Colour' | 'Speed' | 'Audio') {
  const tab = page.getByRole('tablist', { name: 'Clip settings' }).getByRole('tab', { name, exact: true });
  await tab.click();
  await tab.and(page.locator('[aria-selected="true"]')).waitFor();
}

/** Average brightness (0-255) of the preview canvas. */
export function previewBrightness(page: Page): Promise<number> {
  return page.evaluate(() => {
    const src = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]')!;
    const c = document.createElement('canvas');
    c.width = 32; c.height = 32;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(src, 0, 0, 32, 32);
    const d = ctx.getImageData(0, 0, 32, 32).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i]! + d[i + 1]! + d[i + 2]!;
    return sum / (32 * 32 * 3);
  });
}

/** Current playhead time in seconds, read from the engine. */
export function engineTime(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { ffEngine: { currentTime: number } }).ffEngine.currentTime / 1e6);
}

export function seek(page: Page, seconds: number) {
  return page.evaluate((s) => (window as unknown as { ffEngine: { seek(us: number): void } }).ffEngine.seek(s * 1e6), seconds);
}

const GOLDEN_W = 108;

/**
 * Compare the preview canvas with a reference PNG in tests/golden (downscaled, so tiny GPU and
 * font-hinting differences don't matter). With UPDATE_GOLDEN=1 the reference is (re)written.
 * Waits for the frame to stop changing first, because decoding is asynchronous.
 */
export async function expectGolden(page: Page, name: string, tolerance = 6) {
  const { mkdirSync, readFileSync, writeFileSync, existsSync } = await import('node:fs');
  const dir = resolve(appDir, 'tests/golden');
  const file = join(dir, `${name}.png`);
  const capture = () => page.evaluate((w) => {
    const src = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]')!;
    const c = document.createElement('canvas');
    c.width = w; c.height = Math.round((w * src.height) / src.width);
    c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }, GOLDEN_W);
  // Wait until the engine says the frame is final (decoded, fonts and LUTs loaded), then until two
  // captures agree. Comparing captures alone could accept a stale frame that hadn't started updating.
  await page.waitForFunction(() => (window as unknown as { ffEngine: { frameSettled: boolean } }).ffEngine.frameSettled, null, { timeout: 15_000 });
  let last = '';
  let shot = await capture();
  for (let i = 0; i < 40 && shot !== last; i++) { last = shot; await page.waitForTimeout(150); shot = await capture(); }
  if (process.env.UPDATE_GOLDEN || !existsSync(file)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, Buffer.from(shot.split(',')[1]!, 'base64'));
    if (!process.env.UPDATE_GOLDEN) throw new Error(`Golden ${name}.png did not exist and was created; review it and re-run`);
    return;
  }
  const golden = `data:image/png;base64,${readFileSync(file).toString('base64')}`;
  const diff = await page.evaluate(async ([a, b]) => {
    const load = async (url: string) => {
      const img = new Image(); img.src = url; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d')!; ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, c.width, c.height);
    };
    const [x, y] = await Promise.all([load(a!), load(b!)]);
    if (x.width !== y.width || x.height !== y.height) return 255;
    let sum = 0;
    for (let i = 0; i < x.data.length; i += 4) for (let k = 0; k < 3; k++) sum += Math.abs(x.data[i + k]! - y.data[i + k]!);
    return sum / ((x.data.length / 4) * 3);
  }, [shot, golden]);
  if (diff > tolerance) {
    writeFileSync(join(shots, `golden-${name}-actual.png`), Buffer.from(shot.split(',')[1]!, 'base64'));
  }
  if (diff > tolerance) throw new Error(`Preview differs from golden ${name}.png by ${diff.toFixed(2)} (tolerance ${tolerance}); actual saved to tests/output/screens`);
}
