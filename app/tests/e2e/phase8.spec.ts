/**
 * Phase 8 through the UI: the AI tab and model manager, stabilisation, audio sync, smart reframe,
 * motion tracking and voice enhance (no model needed), and — when FRAMEFORGE_MODEL_DIR points at
 * downloaded models — voice-over, auto captions with word highlight, translation and background removal.
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fixtures, inspectorTab, launch, mockOpenDialog, seek, shots } from './helpers';

let app: ElectronApplication;
let page: Page;
let userData: string;
const MODEL_DIR = process.env.FRAMEFORGE_MODEL_DIR;
const installed = (repo: string, id: string) => !!MODEL_DIR && existsSync(join(MODEL_DIR, repo, `.frameforge-${id}`));
const withSpeech = installed('ggerganov/whisper.cpp', 'whisper-base') && installed('onnx-community/Kokoro-82M-v1.0-ONNX', 'kokoro');

const media = ['shaky-640x360.mp4', 'subject-1280x720.mp4', 'sync-a.wav', 'sync-b.wav'].map((f) => join(fixtures, f));
const cardIn = (name: string) => page.getByRole('list', { name: 'Imported media' }).getByRole('listitem').filter({ hasText: name });
const inspector = () => page.getByRole('region', { name: 'Inspector' });
const library = () => page.getByRole('region', { name: 'AI library' });
const libTab = (name: string) => page.getByRole('tablist', { name: 'Library' }).getByRole('tab', { name }).click();
const card = async (name: string) => { await libTab('Media'); await cardIn(name).dblclick(); };

interface Kf { t: number; value: number }
interface ClipLite {
  id: string; type: string; start: number; duration: number; assetId?: string; enhance?: boolean; stabilize?: number; removeBg?: boolean;
  transform: { x: { value: number; keyframes?: Kf[] }; y: { value: number; keyframes?: Kf[] }; scale: { value: number } };
  text?: { content: string; words?: Array<{ start: number; end: number }> };
}
interface TrackLite { id: string; kind: string; name: string; clips: ClipLite[]; caption?: { highlight?: string | null } }
interface ProjectLite { tracks: TrackLite[]; assets: Record<string, { name: string; path: string; hash: string }> }
type W = { ffStores: { editor: { getState(): { doc: { project: ProjectLite }; select(ids: string[]): void } }; media: { getState(): { byAsset: Record<string, { process?: Record<string, { status: string }>; tempo?: Record<string, string> }> } } } };
const project = () => page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as W).ffStores.editor.getState().doc.project)) as ProjectLite);
const allClips = async () => (await project()).tracks.flatMap((t) => t.clips);
const clipOf = async (assetName: string) => {
  const p = await project();
  const id = Object.entries(p.assets).find(([, a]) => a.name === assetName)![0];
  return p.tracks.flatMap((t) => t.clips).find((c) => c.assetId === id)!;
};
const select = (ids: string[]) => page.evaluate((x) => (window as unknown as W).ffStores.editor.getState().select(x), ids);
const processState = (assetId: string, key: string) => page.evaluate(([a, k]) => (window as unknown as W).ffStores.media.getState().byAsset[a!]?.process?.[k!]?.status, [assetId, key]);

async function settled() {
  const ok = () => page.waitForFunction(() => (window as unknown as { ffEngine: { frameSettled: boolean } }).ffEngine.frameSettled, null, { timeout: 20_000 });
  await ok(); await page.waitForTimeout(100); await ok();
}

/** Mean frame-to-frame change of a video (grey 160×90 at 10 fps): high for shaky footage. */
function jitter(file: string): number {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'fps=10,scale=160:90,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 24 });
  const n = 160 * 90, frames = Math.floor(raw.length / n);
  let sum = 0;
  for (let f = 1; f < frames; f++) for (let i = 0; i < n; i++) sum += Math.abs(raw[f * n + i]! - raw[(f - 1) * n + i]!);
  return sum / ((frames - 1) * n);
}

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  for (const f of media) if (!existsSync(f)) throw new Error(`Missing fixture ${f}: run "npm run fixtures"`);
  ({ app, page, userData } = await launch());
  page.on('pageerror', (e) => console.log('[page error]', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('[console error]', m.text()); });
  await page.getByRole('button', { name: /^New Vertical project/ }).click();
  await mockOpenDialog(app, media);
  await page.getByRole('button', { name: 'Import media' }).first().click();
  await expect(cardIn('sync-b.wav')).toBeVisible();
});
test.afterAll(async () => { await app?.close().catch(() => undefined); });

test('AI tab lists the optional models with size, licence and credit', async () => {
  await libTab('AI');
  await expect(library().getByRole('heading', { name: 'Models' })).toBeVisible();
  await expect(library().getByText('Speech recognition (standard)', { exact: true })).toBeVisible();
  await expect(library().getByText(/148 MB · MIT · OpenAI Whisper/)).toBeVisible();
  if (withSpeech) await expect(library().getByRole('button', { name: 'Remove Speech recognition (standard)' })).toBeVisible();
  else await expect(library().getByRole('button', { name: /^Get speech recognition/ })).toBeVisible();
  await page.screenshot({ path: join(shots, 'p8-ai-panel.png') });
});

test('stabilise: prepares a steadier copy that preview and export use', async () => {
  await card('shaky-640x360.mp4');
  const clip = await clipOf('shaky-640x360.mp4');
  await select([clip.id]);
  await inspectorTab(page, 'Video');
  await inspector().getByRole('slider', { name: 'Stabilise', exact: true }).fill('0.5');
  expect((await clipOf('shaky-640x360.mp4')).stabilize).toBe(0.5);
  await expect.poll(() => processState(clip.assetId!, 's5'), { timeout: 120_000 }).toBe('done');
  const p = await project();
  const asset = p.assets[clip.assetId!]!;
  const prepared = join(userData, 'media-cache', asset.hash, 'process-s5.mp4');
  expect(existsSync(prepared)).toBe(true);
  const before = jitter(asset.path), after = jitter(prepared);
  console.log(`jitter ${before.toFixed(2)} → ${after.toFixed(2)}`);
  expect(after).toBeLessThan(before * 0.7);
  await seek(page, 1);
  await settled();
  await page.screenshot({ path: join(shots, 'p8-stabilise.png') });
});

test('sync by sound: the second recording moves into line, onto its own track', async () => {
  await card('sync-a.wav');
  await card('sync-b.wav');
  const a = await clipOf('sync-a.wav'), b = await clipOf('sync-b.wav');
  await select([b.id, a.id]);
  await libTab('AI');
  await library().getByRole('button', { name: 'Sync selected clips' }).click();
  // B (selected first) stays; A's clicks come 1.5 s later in its file, so A must start 1.5 s before B.
  await expect.poll(async () => ((await clipOf('sync-b.wav')).start - (await clipOf('sync-a.wav')).start) / 1e6, { timeout: 30_000 }).toBeCloseTo(1.5, 1);
  expect((await clipOf('sync-b.wav')).start).toBe(b.start);
  await page.screenshot({ path: join(shots, 'p8-sync.png') });
});

test('enhance voice prepares processed audio', async () => {
  const b = await clipOf('sync-b.wav');
  await select([b.id]);
  await inspector().getByRole('checkbox', { name: 'Enhance voice' }).check();
  expect((await clipOf('sync-b.wav')).enhance).toBe(true);
  await expect.poll(() => page.evaluate((id) => Object.keys((window as unknown as W).ffStores.media.getState().byAsset[id]?.tempo ?? {}), b.assetId!), { timeout: 60_000 })
    .toContain('100e');
});

test('smart reframe keeps the moving subject in a vertical frame', async () => {
  await card('subject-1280x720.mp4');
  const clip = await clipOf('subject-1280x720.mp4');
  await select([clip.id]);
  await seek(page, clip.start / 1e6 + 0.5);
  await inspectorTab(page, 'Video');
  await inspector().getByRole('button', { name: 'Smart reframe' }).click();
  await expect.poll(async () => (await clipOf('subject-1280x720.mp4')).transform.x.keyframes?.length ?? 0, { timeout: 60_000 }).toBeGreaterThan(2);
  const c = await clipOf('subject-1280x720.mp4');
  // Fills the 9:16 frame and pans right as the subject moves right (offset decreases).
  expect(c.transform.scale.value).toBeGreaterThan(3);
  const xs = c.transform.x.keyframes!.map((k) => k.value);
  expect(xs[0]!).toBeGreaterThan(xs.at(-1)! + 300);
  await seek(page, clip.start / 1e6 + 3);
  await settled();
  await page.screenshot({ path: join(shots, 'p8-reframe.png') });
  await page.keyboard.press('Control+z');
  expect((await clipOf('subject-1280x720.mp4')).transform.x.keyframes).toBeUndefined();
});

test('track motion: a title follows the subject', async () => {
  const subject = await clipOf('subject-1280x720.mp4');
  await seek(page, subject.start / 1e6);
  await libTab('Text');
  await page.getByRole('button', { name: 'Add Title text' }).click();
  const title = (await allClips()).find((c) => c.type === 'text' && c.start === subject.start)!;
  // Over the subject's centre at source 0 s: (200, 360) in 1280×720, contained in 1080 wide.
  const k = 1080 / 1280;
  await inspector().locator('#tf-x').fill(String(Math.round((200 - 640) * k)));
  await inspector().locator('#tf-y').fill('0');
  await inspector().getByRole('button', { name: 'Track from playhead' }).click();
  await expect.poll(async () => (await allClips()).find((c) => c.id === title.id)!.transform.x.keyframes?.length ?? 0, { timeout: 60_000 }).toBeGreaterThan(5);
  const t = (await allClips()).find((c) => c.id === title.id)!;
  const keys = t.transform.x.keyframes!;
  const last = keys.at(-1)!;
  const expected = (200 + 240 * (last.t / 1e6) - 640) * k;
  expect(Math.abs(last.value - expected)).toBeLessThan(30);
  await seek(page, (subject.start + last.t) / 1e6);
  await settled();
  await page.screenshot({ path: join(shots, 'p8-track.png') });
});

test.describe('with downloaded models', () => {
  test.skip(!withSpeech, 'Set FRAMEFORGE_MODEL_DIR to a folder with the speech models (node scripts/fetch-models.ts)');

  test('voice-over → auto captions with the spoken word highlighted → translation', async () => {
    test.setTimeout(240_000);
    // Only the voice-over should be heard.
    for (const n of ['sync-a.wav', 'sync-b.wav']) await select([(await clipOf(n)).id]).then(() => page.keyboard.press('Delete'));
    await seek(page, 0);
    await libTab('AI');
    await library().getByLabel('Voice-over text').fill('Welcome to FrameForge. This editor runs on your own computer.');
    await library().getByRole('button', { name: 'Add voice-over' }).click();
    await expect.poll(async () => Object.values((await project()).assets).some((a) => /voiceover-/.test(a.name)), { timeout: 90_000 }).toBe(true);
    await expect.poll(async () => (await project()).tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips).length).toBeGreaterThan(0);

    await library().getByRole('button', { name: 'Generate captions' }).click();
    await expect.poll(async () => (await project()).tracks.filter((t) => t.kind === 'caption').length, { timeout: 120_000 }).toBe(1);
    const cap = (await project()).tracks.find((t) => t.kind === 'caption')!;
    const text = cap.clips.map((c) => c.text!.content).join(' ').toLowerCase();
    console.log('captions:', text);
    expect(text).toContain('welcome');
    expect(text).toMatch(/computer/);
    expect(cap.clips.every((c) => c.text!.words?.length === c.text!.content.split(/\s+/).filter(Boolean).length)).toBe(true);
    expect(cap.caption?.highlight).toBeTruthy();

    // Mid-way through the second word of the first caption: that word is drawn in the highlight colour.
    const first = cap.clips[0]!;
    const w = first.text!.words![1]!;
    await seek(page, (first.start + (w.start + w.end) / 2) / 1e6);
    await settled();
    const yellow = await page.evaluate(() => {
      const src = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]')!;
      const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
      const ctx = c.getContext('2d')!; ctx.drawImage(src, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! > 200 && d[i + 1]! > 170 && d[i + 2]! < 120) n++;
      return n;
    });
    expect(yellow).toBeGreaterThan(200);
    await page.screenshot({ path: join(shots, 'p8-captions-highlight.png') });

    if (installed('Xenova/opus-mt-en-es', 'opus-mt-en-es')) {
      await select([first.id]);
      await inspector().getByRole('button', { name: 'Add translated track' }).click();
      await expect.poll(async () => (await project()).tracks.find((t) => t.name === 'Captions (Spanish)')?.clips.length ?? 0, { timeout: 60_000 }).toBe(cap.clips.length);
      const es = (await project()).tracks.find((t) => t.name === 'Captions (Spanish)')!;
      console.log('spanish:', es.clips.map((c) => c.text!.content).join(' | '));
      expect(es.clips.map((c) => c.text!.content).join(' ')).not.toBe(cap.clips.map((c) => c.text!.content).join(' '));
      await page.screenshot({ path: join(shots, 'p8-translated.png') });
    }
  });

  test('remove background prepares a colour + matte file', async () => {
    test.skip(!installed('Xenova/modnet', 'modnet'), 'Background removal model not downloaded');
    test.setTimeout(300_000);
    const clip = await clipOf('subject-1280x720.mp4');
    await select([clip.id]);
    await inspectorTab(page, 'Video');
    await inspector().getByRole('checkbox', { name: 'Remove background' }).check();
    await expect.poll(() => processState(clip.assetId!, 'm'), { timeout: 280_000 }).toBe('done');
    const asset = (await project()).assets[clip.assetId!]!;
    const file = join(userData, 'media-cache', asset.hash, 'process-m.mp4');
    const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_frames', '-of', 'json', file], { encoding: 'utf8' })) as { streams: Array<{ width: number; height: number; nb_frames: string }> };
    expect(info.streams[0]!.width).toBe(2560);
    expect(info.streams[0]!.height).toBe(720);
    await seek(page, clip.start / 1e6 + 1);
    await settled();
    await page.screenshot({ path: join(shots, 'p8-remove-bg.png') });
  });
});
