import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { existsSync } from 'node:fs';
import { join, basename, resolve, normalize } from 'node:path';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import type { Asset } from '../core/model';
import { encodeWav, SOUND_EFFECTS, synthesize } from '../core/sfx';
import { MAX_SUBTITLE_BYTES } from '../core/subtitles';
import { IPC, MAX_LUT_BYTES, type AnalysisOptions, type AudioRange, type AudioTreatment, type AutosaveMeta, type LutFile, type PackExportMeta, type UserLibraryItem, type MediaJobKind, type MediaJobOptions, type Result, type SubjectTrack, type TrackRequest, type TrackResult, type TranscodeJob, type TranscribeOptions, type VideoProcess, noProcess } from '../shared/ipc';
import { KOKORO_VOICES, modelById } from '../shared/models';
import { AiService } from './aiService';
import { PackStore } from './packStore';
import { PACK_EXTENSION, PACK_FILE_TYPES } from '../shared/packs';
import { parseTemplate } from '../core/templates';
import { analyzeBeats, analyzeSilence, detectScenes } from './analysis';
import { cancelTranscode, exportClose, exportOpen, exportWrite, ffmpegEncoders, tempPath, transcode } from './exportFiles';
import { addRecent, atomicWrite, autosave, clearAutosave, listRecovery, loadRecovery, recoveryPath, readProjectFile, recentProjects } from './projectFiles';
import { probe } from './ffmpeg';
import { MediaService, registerMediaScheme } from './mediaService';

const isSpike = process.argv.includes('--spike');
const appRoot = app.getAppPath();
const fixturesDir = resolve(appRoot, 'tests/fixtures/generated');
const scratchDir = resolve(appRoot, 'tests/output');

// Tests run with an isolated profile so caches and settings never touch the user's.
if (process.env.FRAMEFORGE_USER_DATA) app.setPath('userData', process.env.FRAMEFORGE_USER_DATA);

registerMediaScheme();

let mainWindow: BrowserWindow | null = null;
let dirty = false;
let dirtyProjectId: string | null = null;
let closingAfterSave = false;
/** Paths the user chose in a dialog (or main created); the renderer may only write to these. */
const writable = new Set<string>();
const allow = (p: string) => { writable.add(normalize(p).toLowerCase()); return p; };
const isWritable = (p: unknown): p is string => typeof p === 'string' && writable.has(normalize(p).toLowerCase());
const media = new MediaService(() => mainWindow?.webContents ?? null);
const packs = new PackStore(join(app.getPath('userData'), 'packs'));
const ai = new AiService(() => mainWindow?.webContents ?? null);
media.usePackRoot(packs.root);
  media.useAi(ai);

function ok<T>(value: T): Result<T> { return { ok: true, value }; }
function fail(code: string, err: unknown): Result<never> {
  return { ok: false, error: { code, message: err instanceof Error ? err.message : String(err) } };
}

const MEDIA_FILTERS = [
  { name: 'Media', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'png', 'jpg', 'jpeg', 'webp', 'bmp'] },
  { name: 'All files', extensions: ['*'] },
];

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1600,
    height: 940,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    backgroundColor: '#121318',
    title: 'FrameForge',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#121318', symbolColor: '#A2A7B6', height: 40 },
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => { if (!isSpike) win.show(); });
  // Never navigate away from the app or open new windows from content.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const hash = isSpike ? 'spike' : '';
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'), { hash });
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  win.on('close', (e) => {
    if (!dirty || closingAfterSave || process.env.FRAMEFORGE_NO_CLOSE_PROMPT) return;
    e.preventDefault();
    const choice = askUnsaved(win, 'Save changes to this project before closing?');
    if (choice === 'save') win.webContents.send(IPC.saveBeforeClose);
    else if (choice === 'discard') { closingAfterSave = true; win.close(); }
  });
  return win;
}

/** Save / Don't save / Cancel. "Don't save" also drops the crash-recovery copy: the user chose to lose it. */
function askUnsaved(win: BrowserWindow, message: string): 'save' | 'discard' | 'cancel' {
  if (process.env.FRAMEFORGE_NO_CLOSE_PROMPT) return 'discard';
  const choice = dialog.showMessageBoxSync(win, {
    type: 'question', buttons: ['Save', "Don't save", 'Cancel'], defaultId: 0, cancelId: 2,
    title: 'FrameForge', message, detail: "If you don't save, your latest changes will be lost.",
  });
  if (choice === 1 && dirtyProjectId) void clearAutosave(dirtyProjectId).catch(() => undefined);
  return choice === 0 ? 'save' : choice === 1 ? 'discard' : 'cancel';
}

/** Read a .cube file for the renderer: only that extension, only up to MAX_LUT_BYTES. */
async function readLutFile(path: string): Promise<LutFile> {
  const full = resolve(path);
  if (!/\.cube$/i.test(full)) throw new Error('LUTs must be .cube files');
  const { size } = await stat(full);
  if (size > MAX_LUT_BYTES) throw new Error('That LUT file is too large (over 20 MB)');
  return { path: full, name: basename(full).replace(/\.cube$/i, ''), text: await readFile(full, 'utf8') };
}

const VOICES = ['none', 'deep', 'chipmunk', 'robot', 'echo', 'radio', 'telephone', 'hall'];
function validTreatment(t: unknown): t is AudioTreatment {
  const x = t as AudioTreatment | undefined;
  return !!x && typeof x.speed === 'number' && x.speed >= 0.25 && x.speed <= 4 && typeof x.reverse === 'boolean'
    && typeof x.denoise === 'number' && x.denoise >= 0 && x.denoise <= 1 && VOICES.includes(x.voice) && (x.enhance === undefined || typeof x.enhance === 'boolean');
}
function validProcess(p: unknown): p is VideoProcess {
  const x = p as VideoProcess | undefined;
  return !!x && typeof x.stabilize === 'number' && x.stabilize >= 0 && x.stabilize <= 1 && typeof x.removeBg === 'boolean' && !noProcess(x);
}

const isUs = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const cleanOpts = (o: unknown): AnalysisOptions => {
  const x = (o ?? {}) as AnalysisOptions;
  return {
    thresholdDb: typeof x.thresholdDb === 'number' && Number.isFinite(x.thresholdDb) ? x.thresholdDb : undefined,
    minSilenceUs: isUs(x.minSilenceUs) ? x.minSilenceUs : undefined,
    sensitivity: typeof x.sensitivity === 'number' && Number.isFinite(x.sensitivity) ? x.sensitivity : undefined,
  };
};

/** App-data folder for generated library files (stickers, sound effects). */
const libraryDir = (kind: 'stickers' | 'sfx') => join(app.getPath('userData'), 'library', kind);

function registerIpc(): void {
  // ---- subtitles
  ipcMain.handle(IPC.importSubtitles, async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow!, { title: 'Import subtitles', properties: ['openFile'], filters: [{ name: 'Subtitles (.srt, .vtt)', extensions: ['srt', 'vtt'] }] });
      const path = res.filePaths[0];
      if (res.canceled || !path) return ok(null);
      if (!/\.(srt|vtt)$/i.test(path)) return fail('BAD_INPUT', 'Subtitles must be .srt or .vtt files');
      if ((await stat(path)).size > MAX_SUBTITLE_BYTES) return fail('TOO_LARGE', 'That subtitle file is too large (over 5 MB)');
      return ok({ name: basename(path).replace(/\.(srt|vtt)$/i, ''), text: await readFile(path, 'utf8') });
    } catch (err) { return fail('SUBTITLES_FAILED', err); }
  });
  ipcMain.handle(IPC.saveSubtitles, async (_e, text: unknown, name: unknown, format: unknown) => {
    if (typeof text !== 'string' || typeof name !== 'string' || (format !== 'srt' && format !== 'vtt') || text.length > MAX_SUBTITLE_BYTES) return fail('BAD_INPUT', 'Bad subtitles');
    try {
      const res = await dialog.showSaveDialog(mainWindow!, {
        title: 'Export subtitles', defaultPath: join(app.getPath('videos'), `${name.replace(/[\\/:*?"<>|]/g, '_')}.${format}`),
        filters: [{ name: format === 'srt' ? 'SubRip (.srt)' : 'WebVTT (.vtt)', extensions: [format] }],
      });
      if (res.canceled || !res.filePath) return ok(null);
      await writeFile(res.filePath, text, 'utf8');
      return ok({ path: res.filePath });
    } catch (err) { return fail('SUBTITLES_FAILED', err); }
  });

  // ---- library: stickers and sound effects are generated files kept in app data
  ipcMain.handle(IPC.saveSticker, async (_e, id: unknown, png: unknown) => {
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(id) || !(png instanceof Uint8Array) || png.byteLength > 8 * 1024 * 1024) return fail('BAD_INPUT', 'Bad sticker');
    const sig = [0x89, 0x50, 0x4e, 0x47];
    if (!sig.every((b, i) => png[i] === b)) return fail('BAD_INPUT', 'Stickers must be PNG images');
    try {
      const dir = libraryDir('stickers');
      await mkdir(dir, { recursive: true });
      const file = join(dir, `${id}.png`);
      if (!existsSync(file)) await writeFile(file, png);
      return ok(file);
    } catch (err) { return fail('LIBRARY_FAILED', err); }
  });
  ipcMain.handle(IPC.soundEffect, async (_e, id: unknown) => {
    if (typeof id !== 'string' || !SOUND_EFFECTS.some((s) => s.id === id)) return fail('BAD_INPUT', 'Unknown sound effect');
    try {
      const dir = libraryDir('sfx');
      await mkdir(dir, { recursive: true });
      const file = join(dir, `${id}.wav`);
      if (!existsSync(file)) await writeFile(file, encodeWav(synthesize(id)));
      return ok(file);
    } catch (err) { return fail('LIBRARY_FAILED', err); }
  });

  ipcMain.handle(IPC.saveAnimatedSticker, async (_e, id: unknown, mp4: unknown) => {
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,80}$/.test(id) || !(mp4 instanceof Uint8Array) || mp4.byteLength > 64 * 1024 * 1024) return fail('BAD_INPUT', 'Bad sticker');
    if (String.fromCharCode(...mp4.subarray(4, 8)) !== 'ftyp') return fail('BAD_INPUT', 'Animated stickers must be MP4 files');
    try {
      const dir = libraryDir('stickers');
      await mkdir(dir, { recursive: true });
      // ".ffalpha.mp4" tells the importer the right half of each frame is the alpha.
      const file = join(dir, `${id}.ffalpha.mp4`);
      await writeFile(file, mp4);
      return ok(file);
    } catch (err) { return fail('LIBRARY_FAILED', err); }
  });

  // ---- asset packs
  ipcMain.handle(IPC.packs, async () => {
    try { return ok(await packs.list()); } catch (err) { return fail('PACKS_FAILED', err); }
  });
  ipcMain.handle(IPC.installPack, async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow!, { title: 'Install asset pack', properties: ['openFile'], filters: [{ name: 'FrameForge pack', extensions: [PACK_EXTENSION] }] });
      if (res.canceled || !res.filePaths[0]) return ok(null);
      return ok(await packs.install(res.filePaths[0]));
    } catch (err) { return fail('PACK_INSTALL_FAILED', err); }
  });
  ipcMain.handle(IPC.removePack, async (_e, id: unknown) => {
    if (typeof id !== 'string') return fail('BAD_INPUT', 'Expected a pack id');
    try { await packs.remove(id); return ok(undefined); } catch (err) { return fail('PACKS_FAILED', err); }
  });
  ipcMain.handle(IPC.addToLibrary, async (_e, kind: unknown) => {
    if (kind !== 'sticker' && kind !== 'lut' && kind !== 'font' && kind !== 'sound') return fail('BAD_INPUT', 'Unknown library item kind');
    const names = { sticker: 'Sticker (PNG, WebP or Lottie JSON)', lut: '3D LUT (.cube)', font: 'Font', sound: 'Sound' };
    try {
      const res = await dialog.showOpenDialog(mainWindow!, { title: `Add to my library`, properties: ['openFile'], filters: [{ name: names[kind], extensions: [...PACK_FILE_TYPES[kind]] }] });
      if (res.canceled || !res.filePaths[0]) return ok(null);
      return ok(await packs.addUserFile(kind, res.filePaths[0]));
    } catch (err) { return fail('PACKS_FAILED', err); }
  });
  ipcMain.handle(IPC.saveToLibrary, async (_e, item: unknown) => {
    const it = item as { type?: unknown; name?: unknown; content?: unknown };
    if (!it || typeof it !== 'object' || typeof it.name !== 'string') return fail('BAD_INPUT', 'Bad library item');
    if (it.type === 'template') {
      if (typeof it.content !== 'string') return fail('BAD_INPUT', 'Bad template');
      try { parseTemplate(it.content); } catch (err) { return fail('BAD_INPUT', err); }
    } else if (it.type !== 'textStyle' && it.type !== 'look') return fail('BAD_INPUT', 'Bad library item');
    try { return ok(await packs.addUserItem(item as UserLibraryItem)); } catch (err) { return fail('PACKS_FAILED', err); }
  });
  ipcMain.handle(IPC.removeFromLibrary, async (_e, itemId: unknown) => {
    if (typeof itemId !== 'string') return fail('BAD_INPUT', 'Expected an item id');
    try { return ok(await packs.removeUserItem(itemId)); } catch (err) { return fail('PACKS_FAILED', err); }
  });
  ipcMain.handle(IPC.readPackItem, async (_e, packId: unknown, itemId: unknown) => {
    if (typeof packId !== 'string' || typeof itemId !== 'string') return fail('BAD_INPUT', 'Expected a pack and item id');
    try { return ok(await packs.readItem(packId, itemId)); } catch (err) { return fail('PACKS_FAILED', err); }
  });
  ipcMain.handle(IPC.exportPack, async (_e, id: unknown, meta: unknown) => {
    if (typeof id !== 'string' || !meta || typeof meta !== 'object') return fail('BAD_INPUT', 'Expected a pack id');
    try {
      const m = meta as PackExportMeta;
      const res = await dialog.showSaveDialog(mainWindow!, { title: 'Share pack', defaultPath: `${String(m.id || id)}.${PACK_EXTENSION}`, filters: [{ name: 'FrameForge pack', extensions: [PACK_EXTENSION] }] });
      if (res.canceled || !res.filePath) return ok(null);
      await packs.exportPack(id, res.filePath, { id: m.id, name: m.name, author: m.author, licence: m.licence, version: m.version, ...(m.description ? { description: m.description } : {}) });
      return ok(res.filePath);
    } catch (err) { return fail('PACK_EXPORT_FAILED', err); }
  });

  // ---- analysis
  ipcMain.handle(IPC.analyzeAudio, async (_e, assetId: unknown, kind: unknown, fromUs: unknown, toUs: unknown, opts: unknown) => {
    if (typeof assetId !== 'string' || (kind !== 'beats' && kind !== 'silence') || !isUs(fromUs) || !isUs(toUs) || toUs <= fromUs) return fail('BAD_INPUT', 'Bad analysis request');
    try {
      const path = media.assetPath(assetId, 'audio');
      return ok(kind === 'beats' ? await analyzeBeats(path, fromUs, toUs) : await analyzeSilence(path, fromUs, toUs, cleanOpts(opts)));
    } catch (err) { return fail('ANALYSIS_FAILED', err); }
  });
  ipcMain.handle(IPC.detectScenes, async (_e, assetId: unknown, fromUs: unknown, toUs: unknown, opts: unknown) => {
    if (typeof assetId !== 'string' || !isUs(fromUs) || !isUs(toUs) || toUs <= fromUs) return fail('BAD_INPUT', 'Bad scene request');
    try { return ok(await detectScenes(media.assetPath(assetId, 'video'), fromUs, toUs, cleanOpts(opts))); } catch (err) { return fail('ANALYSIS_FAILED', err); }
  });

  // ---------------------------------------------------------------- local AI
  const knownModel = (id: unknown): id is string => typeof id === 'string' && !!modelById(id);
  ipcMain.handle(IPC.models, async () => { try { return ok(await ai.list()); } catch (err) { return fail('MODELS_FAILED', err); } });
  ipcMain.handle(IPC.downloadModel, async (_e, id: unknown) => {
    if (!knownModel(id)) return fail('BAD_INPUT', 'Unknown model');
    try { await ai.download(id); return ok(undefined); } catch (err) { return fail('DOWNLOAD_FAILED', err); }
  });
  ipcMain.handle(IPC.cancelModel, (_e, id: unknown) => { if (knownModel(id)) ai.store.cancel(id); return ok(undefined); });
  ipcMain.handle(IPC.removeModel, async (_e, id: unknown) => {
    if (!knownModel(id)) return fail('BAD_INPUT', 'Unknown model');
    try { await ai.store.remove(id); return ok(undefined); } catch (err) { return fail('REMOVE_FAILED', err); }
  });
  ipcMain.handle(IPC.aiCapabilities, async () => ok(await ai.capabilities()));
  ipcMain.handle(IPC.transcribe, async (_e, assetId: unknown, fromUs: unknown, toUs: unknown, opts: unknown) => {
    const o = opts as Partial<TranscribeOptions> | null;
    if (typeof assetId !== 'string' || !isUs(fromUs) || !isUs(toUs) || toUs <= fromUs || !o || (o.model !== 'whisper-base' && o.model !== 'whisper-tiny') || typeof o.language !== 'string') return fail('BAD_INPUT', 'Bad transcription request');
    try {
      return ok(await ai.transcribe(media.assetPath(assetId, 'audio'), fromUs, toUs, { model: o.model, language: o.language.slice(0, 8), toEnglish: o.toEnglish === true }, `transcribe:${assetId}`));
    } catch (err) { return fail('TRANSCRIBE_FAILED', err); }
  });
  ipcMain.handle(IPC.translate, async (_e, texts: unknown, modelId: unknown) => {
    if (!Array.isArray(texts) || texts.length > 5000 || !texts.every((t) => typeof t === 'string' && t.length <= 2000) || !knownModel(modelId) || modelById(modelId)!.feature !== 'translate') return fail('BAD_INPUT', 'Bad translation request');
    try {
      await ai.require(modelId);
      return ok(await ai.run<string[]>({ task: 'translate', texts: texts as string[], repo: modelById(modelId)!.repo }, (p) => ai.progress(`translate:${modelId}`, p)));
    } catch (err) { return fail('TRANSLATE_FAILED', err); }
  });
  ipcMain.handle(IPC.speak, async (_e, text: unknown, voice: unknown, speed: unknown) => {
    if (typeof text !== 'string' || !text.trim() || text.length > 5000 || typeof voice !== 'string' || !KOKORO_VOICES.some((v) => v.id === voice) || typeof speed !== 'number' || !(speed >= 0.5 && speed <= 2)) return fail('BAD_INPUT', 'Bad speech request');
    try {
      await ai.require('kokoro');
      const dir = join(app.getPath('userData'), 'library', 'speech');
      await mkdir(dir, { recursive: true });
      const out = join(dir, `voiceover-${new Date().toISOString().replace(/[:.]/g, '-')}.wav`);
      const r = await ai.run<{ path: string }>({ task: 'tts', text, voice, speed, out });
      return ok(r.path);
    } catch (err) { return fail('SPEAK_FAILED', err); }
  });
  ipcMain.handle(IPC.findSubject, async (_e, assetId: unknown, fromUs: unknown, toUs: unknown) => {
    if (typeof assetId !== 'string' || !isUs(fromUs) || !isUs(toUs) || toUs <= fromUs) return fail('BAD_INPUT', 'Bad reframe request');
    try {
      const a = media.assetInfo(assetId, 'video');
      const faces = await ai.store.installed('yunet');
      return ok(await ai.run<SubjectTrack>({ task: 'subject', input: a.path, fromUs, toUs, width: a.media.width ?? 1920, height: a.media.height ?? 1080, faces }, (p) => ai.progress(`subject:${assetId}`, p)));
    } catch (err) { return fail('REFRAME_FAILED', err); }
  });
  ipcMain.handle(IPC.trackPoint, async (_e, req: unknown) => {
    const r = req as Partial<TrackRequest> | null;
    const frac = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;
    if (!r || typeof r.assetId !== 'string' || !isUs(r.fromUs) || !isUs(r.toUs) || r.toUs <= r.fromUs || !frac(r.x) || !frac(r.y) || !frac(r.box)) return fail('BAD_INPUT', 'Bad tracking request');
    try {
      const a = media.assetInfo(r.assetId, 'video');
      return ok(await ai.run<TrackResult>({ task: 'track', input: a.path, fromUs: r.fromUs, toUs: Math.min(r.toUs, r.fromUs + 120_000_000), width: a.media.width ?? 1920, height: a.media.height ?? 1080, fps: a.media.fps ?? 30, x: r.x, y: r.y, box: Math.max(0.03, r.box) },
        (p) => ai.progress(`track:${r.assetId}`, p)));
    } catch (err) { return fail('TRACK_FAILED', err); }
  });
  ipcMain.handle(IPC.syncAudio, async (_e, refRange: unknown, otherRange: unknown) => {
    const valid = (x: unknown): x is AudioRange => { const v = x as Partial<AudioRange> | null; return !!v && typeof v.assetId === 'string' && isUs(v.fromUs) && isUs(v.toUs) && v.toUs > v.fromUs; };
    if (!valid(refRange) || !valid(otherRange)) return fail('BAD_INPUT', 'Bad sync request');
    try {
      const cap = (r: AudioRange) => ({ path: media.assetPath(r.assetId, 'audio'), fromUs: r.fromUs, toUs: Math.min(r.toUs, r.fromUs + 600_000_000) });
      return ok(await ai.run<{ offsetUs: number; confidence: number }>({ task: 'sync', a: cap(refRange), b: cap(otherRange) }));
    } catch (err) { return fail('SYNC_FAILED', err); }
  });

  ipcMain.handle(IPC.importLut, async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow!, { title: 'Import LUT', properties: ['openFile'], filters: [{ name: '3D LUT (.cube)', extensions: ['cube'] }] });
      if (res.canceled || !res.filePaths[0]) return ok(null);
      return ok(await readLutFile(res.filePaths[0]));
    } catch (err) { return fail('LUT_FAILED', err); }
  });
  ipcMain.handle(IPC.readLut, async (_e, path: unknown) => {
    if (typeof path !== 'string' || !path) return fail('BAD_INPUT', 'Expected a LUT path');
    try { return ok(await readLutFile(path)); } catch (err) { return fail('LUT_FAILED', err); }
  });
  ipcMain.handle(IPC.askUnsaved, () => (mainWindow ? askUnsaved(mainWindow, 'Save changes to this project?') : 'cancel'));
  ipcMain.handle(IPC.importDialog, async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow!, { title: 'Import media', properties: ['openFile', 'multiSelections'], filters: MEDIA_FILTERS });
      if (res.canceled) return ok({ assets: [], rejected: [] });
      return ok(await media.importPaths(res.filePaths));
    } catch (err) { return fail('IMPORT_FAILED', err); }
  });
  ipcMain.handle(IPC.importPaths, async (_e, paths: unknown) => {
    if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string')) return fail('BAD_INPUT', 'Expected a list of file paths');
    try { return ok(await media.importPaths(paths)); } catch (err) { return fail('IMPORT_FAILED', err); }
  });
  ipcMain.handle(IPC.registerAssets, (_e, assets: Asset[]) => {
    try { assets.forEach((a) => media.register(a)); return ok(undefined); } catch (err) { return fail('REGISTER_FAILED', err); }
  });
  ipcMain.handle(IPC.requestMediaJob, (_e, assetId: string, job: MediaJobKind, opts?: MediaJobOptions) => {
    if (!['thumbnails', 'waveform', 'proxy', 'tempo', 'reverse', 'process'].includes(job)) return fail('BAD_INPUT', `Unknown job ${job}`);
    const t = opts?.treatment, pr = opts?.process;
    if (job === 'tempo' && !validTreatment(t)) return fail('BAD_INPUT', 'Bad audio treatment');
    if (job === 'process' && !validProcess(pr)) return fail('BAD_INPUT', 'Bad video processing request');
    try { media.request(assetId, job, job === 'tempo' ? { treatment: t } : job === 'process' ? { process: pr } : {}); return ok(undefined); } catch (err) { return fail('JOB_FAILED', err); }
  });
  ipcMain.handle(IPC.extractFrame, async (_e, assetId: unknown, sourceUs: unknown) => {
    if (typeof assetId !== 'string' || typeof sourceUs !== 'number' || !Number.isFinite(sourceUs) || sourceUs < 0) return fail('BAD_INPUT', 'Bad frame request');
    try { return ok(await media.extractFrame(assetId, sourceUs)); } catch (err) { return fail('FRAME_FAILED', err); }
  });
  ipcMain.handle(IPC.checkPaths, (_e, paths: unknown) => {
    if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string')) return fail('BAD_INPUT', 'Expected a list of paths');
    return ok(paths.map((p) => existsSync(p)));
  });

  // ---- export
  ipcMain.handle(IPC.chooseExportPath, async (_e, name: unknown, ext: unknown) => {
    if (typeof name !== 'string' || typeof ext !== 'string' || !/^(mp4|webm|mov|wav|mp3|png)$/.test(ext)) return fail('BAD_INPUT', 'Bad export name');
    try {
      const res = await dialog.showSaveDialog(mainWindow!, {
        title: 'Export video', defaultPath: join(app.getPath('videos'), `${name.replace(/[\\/:*?"<>|]/g, '_')}.${ext}`),
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      });
      return ok(res.canceled || !res.filePath ? null : allow(res.filePath));
    } catch (err) { return fail('DIALOG_FAILED', err); }
  });
  ipcMain.handle(IPC.tempPath, (_e, ext: unknown) => typeof ext === 'string' ? ok(allow(tempPath(ext))) : fail('BAD_INPUT', 'Bad extension'));
  ipcMain.handle(IPC.exportOpen, async (_e, path: unknown) => {
    if (!isWritable(path)) return fail('NOT_ALLOWED', 'Choose where to save the export first');
    try { return ok(await exportOpen(path)); } catch (err) { return fail('WRITE_FAILED', err); }
  });
  ipcMain.handle(IPC.exportWrite, async (_e, handle: unknown, position: unknown, data: unknown) => {
    if (typeof handle !== 'number' || typeof position !== 'number' || !(data instanceof Uint8Array)) return fail('BAD_INPUT', 'Bad write');
    try { await exportWrite(handle, position, data); return ok(undefined); } catch (err) { return fail('WRITE_FAILED', err); }
  });
  ipcMain.handle(IPC.exportClose, async (_e, handle: unknown, keep: unknown) => {
    if (typeof handle !== 'number') return fail('BAD_INPUT', 'Bad handle');
    try { return ok(await exportClose(handle, keep === true)); } catch (err) { return fail('WRITE_FAILED', err); }
  });
  ipcMain.handle(IPC.ffmpegEncoders, async () => { try { return ok(await ffmpegEncoders()); } catch (err) { return fail('FFMPEG_MISSING', err); } });
  ipcMain.handle(IPC.transcode, async (e, job: TranscodeJob) => {
    if (!job || !isWritable(job.input) || !isWritable(job.output) || ![job.audioBitrate, job.durationUs, ...(job.videoEncoder === 'none' ? [] : [job.videoBitrate])].every((n) => typeof n === 'number' && n > 0)) {
      return fail('BAD_INPUT', 'Bad transcode job');
    }
    try { await transcode(job, (p) => e.sender.send(IPC.transcodeProgress, p)); return ok(undefined); } catch (err) { return fail('TRANSCODE_FAILED', err); }
  });
  ipcMain.handle(IPC.cancelTranscode, () => { cancelTranscode(); return ok(undefined); });
  ipcMain.on(IPC.showInFolder, (_e, path: unknown) => { if (isWritable(path) && existsSync(path)) shell.showItemInFolder(path); });

  // ---- projects
  ipcMain.handle(IPC.saveProject, async (_e, text: unknown, path: unknown) => {
    if (typeof text !== 'string') return fail('BAD_INPUT', 'Bad project');
    try {
      let target = isWritable(path) ? path : null;
      if (!target) {
        const name = (() => { try { return (JSON.parse(text) as { project: { name: string } }).project.name; } catch { return 'Untitled project'; } })();
        const res = await dialog.showSaveDialog(mainWindow!, {
          title: 'Save project', defaultPath: join(app.getPath('documents'), `${name.replace(/[\\/:*?"<>|]/g, '_')}.ffproj`),
          filters: [{ name: 'FrameForge project', extensions: ['ffproj'] }],
        });
        if (res.canceled || !res.filePath) return ok(null);
        target = allow(res.filePath);
      }
      await atomicWrite(target, text);
      await addRecent(target, (JSON.parse(text) as { project: { name: string } }).project.name);
      return ok({ path: target });
    } catch (err) { return fail('SAVE_FAILED', err); }
  });
  const openPath = async (path: string) => {
    const text = await readProjectFile(path);
    allow(path);
    try { await addRecent(path, (JSON.parse(text) as { project: { name: string } }).project.name); } catch { /* validated in the renderer */ }
    return { path, text };
  };
  ipcMain.handle(IPC.openProjectDialog, async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow!, { title: 'Open project', properties: ['openFile'], filters: [{ name: 'FrameForge project', extensions: ['ffproj'] }] });
      if (res.canceled || !res.filePaths[0]) return ok(null);
      return ok(await openPath(res.filePaths[0]));
    } catch (err) { return fail('OPEN_FAILED', err); }
  });
  ipcMain.handle(IPC.openProjectPath, async (_e, path: unknown) => {
    if (typeof path !== 'string') return fail('BAD_INPUT', 'Bad path');
    try { return ok(await openPath(path)); } catch (err) { return fail('OPEN_FAILED', err); }
  });
  ipcMain.handle(IPC.recentProjects, async () => ok(await recentProjects()));
  ipcMain.handle(IPC.autosave, async (_e, id: unknown, text: unknown, meta: AutosaveMeta) => {
    if (typeof id !== 'string' || typeof text !== 'string') return fail('BAD_INPUT', 'Bad autosave');
    try { await autosave(id, text, { name: String(meta?.name ?? ''), path: typeof meta?.path === 'string' ? meta.path : null }); return ok(undefined); } catch (err) { return fail('AUTOSAVE_FAILED', err); }
  });
  ipcMain.handle(IPC.clearAutosave, async (_e, id: unknown) => {
    if (typeof id !== 'string') return fail('BAD_INPUT', 'Bad id');
    try { await clearAutosave(id); return ok(undefined); } catch (err) { return fail('AUTOSAVE_FAILED', err); }
  });
  ipcMain.handle(IPC.listRecovery, async () => { try { return ok(await listRecovery()); } catch (err) { return fail('RECOVERY_FAILED', err); } });
  ipcMain.handle(IPC.loadRecovery, async (_e, id: unknown) => {
    if (typeof id !== 'string') return fail('BAD_INPUT', 'Bad id');
    try {
      const text = await loadRecovery(id);
      // Saving a recovered project goes back to the file it came from, without asking again.
      const path = await recoveryPath(id);
      if (path) allow(path);
      return ok(text);
    } catch (err) { return fail('RECOVERY_FAILED', err); }
  });
  ipcMain.on(IPC.setDirty, (_e, value: unknown, projectId: unknown) => {
    dirty = value === true;
    dirtyProjectId = typeof projectId === 'string' ? projectId : null;
  });
  ipcMain.on(IPC.closeWindow, () => { closingAfterSave = true; mainWindow?.close(); });

  // Dev/spike channels: only file names (no paths) are accepted, scoped to fixed folders.
  ipcMain.handle(IPC.readFixture, async (_e, name: string): Promise<Result<ArrayBuffer>> => {
    try {
      const buf = await readFile(join(fixturesDir, basename(name)));
      return ok(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    } catch (err) { return fail('READ_FAILED', err); }
  });
  ipcMain.handle(IPC.writeAndProbe, async (_e, name: string, data: ArrayBuffer) => {
    try {
      await mkdir(scratchDir, { recursive: true });
      const path = join(scratchDir, basename(name));
      await writeFile(path, Buffer.from(data));
      return ok({ path, ...(await probe(path)) });
    } catch (err) { return fail('PROBE_FAILED', err); }
  });
  ipcMain.on(IPC.spikeDone, (_e, report: unknown) => {
    process.stdout.write(`\nSPIKE_REPORT ${JSON.stringify(report, null, 2)}\n`);
    app.exit(0);
  });
}

app.whenReady().then(() => {
  media.installProtocol();
  registerIpc();
  mainWindow = createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow(); });
});
app.on('will-quit', () => ai.dispose());
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
