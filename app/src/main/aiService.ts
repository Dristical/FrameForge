/**
 * Local AI in the main process: the model store (download / verify / remove), speech recognition
 * (FFmpeg's whisper.cpp filter — the heavy lifting happens in the FFmpeg child), and a lazily
 * started utility process (aiHost) for everything else. The host is stopped when idle to give its
 * memory back.
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { app, utilityProcess, type UtilityProcess, type WebContents } from 'electron';
import { IPC, type AiProgress, type ModelStatus, type RecognisedWord, type TranscribeOptions } from '../shared/ipc';
import { MODELS, modelById, modelSize } from '../shared/models';
import type { AiRequestBody, AiResponse } from './aiProtocol';
import { ffmpegPath, runFfmpeg } from './ffmpeg';
import { ModelStore } from './modelStore';
import { filterPath, parseWhisperJson } from './whisper';

const HOST_IDLE_MS = 120_000;

export class AiService {
  readonly store: ModelStore;
  private host: UtilityProcess | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; onProgress?(p: number): void }>();
  private idleTimer: NodeJS.Timeout | null = null;
  private progressState = new Map<string, { received: number; total: number; error?: string }>();
  private caps: Promise<{ whisper: boolean; vidstab: boolean }> | null = null;

  constructor(private readonly sender: () => WebContents | null) {
    this.store = new ModelStore(process.env.FRAMEFORGE_MODEL_DIR || join(app.getPath('userData'), 'models'));
  }

  // ------------------------------------------------------------------ capabilities and models

  capabilities() {
    this.caps ??= promisify(execFile)(ffmpegPath(), ['-hide_banner', '-filters'], { windowsHide: true, maxBuffer: 4 << 20 })
      .then(({ stdout }) => ({ whisper: /\swhisper\s/.test(stdout), vidstab: /\svidstabdetect\s/.test(stdout) }))
      .catch(() => ({ whisper: false, vidstab: false }));
    return this.caps;
  }

  async status(id: string): Promise<ModelStatus> {
    const m = modelById(id)!;
    const p = this.progressState.get(id);
    return { id, installed: await this.store.installed(id), downloading: this.store.isDownloading(id), received: p?.received ?? 0, total: p?.total ?? modelSize(m), error: p?.error };
  }

  async list(): Promise<ModelStatus[]> { return Promise.all(MODELS.map((m) => this.status(m.id))); }

  private async pushStatus(id: string) { this.sender()?.send(IPC.modelStatus, await this.status(id)); }

  async download(id: string) {
    let last = 0;
    this.progressState.set(id, { received: 0, total: modelSize(modelById(id)!) });
    void this.pushStatus(id);
    try {
      await this.store.download(id, (p) => {
        this.progressState.set(id, { received: p.received, total: p.total });
        if (Date.now() - last > 150) { last = Date.now(); void this.pushStatus(id); }
      });
      this.progressState.delete(id);
    } catch (err) {
      this.progressState.set(id, { received: 0, total: modelSize(modelById(id)!), error: err instanceof Error ? err.message : String(err) });
      throw err;
    } finally {
      void this.pushStatus(id);
    }
  }

  async require(id: string) {
    if (!(await this.store.installed(id))) throw new Error(`${modelById(id)?.label ?? id} isn't downloaded yet. Get it in the AI tab, under Models.`);
  }

  progress(task: string, progress: number) { this.sender()?.send(IPC.aiProgress, { task, progress } satisfies AiProgress); }

  // ------------------------------------------------------------------ speech recognition

  async transcribe(path: string, fromUs: number, toUs: number, opts: TranscribeOptions, task: string): Promise<RecognisedWord[]> {
    if (!(await this.capabilities()).whisper) throw new Error('This FFmpeg build has no whisper filter, so auto captions are unavailable');
    await this.require(opts.model);
    const model = modelById(opts.model)!;
    const vad = modelById('whisper-vad')!;
    const useVad = await this.store.installed(vad.id);
    const dir = join(tmpdir(), 'frameforge-whisper');
    await mkdir(dir, { recursive: true });
    const out = join(dir, `${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    const opt = [
      `model=${filterPath(this.store.filePath(model, model.files[0]!.path))}`,
      `language=${/^[a-z]{2,3}$|^auto$/.test(opts.language) ? opts.language : 'auto'}`,
      `translate=${opts.toEnglish ? 1 : 0}`,
      // One word per segment gives word timings; a longer queue gives the model more context.
      'max_len=1', 'queue=20', 'use_gpu=false', 'format=json', `destination=${filterPath(out)}`,
      ...(useVad ? [`vad_model=${filterPath(this.store.filePath(vad, vad.files[0]!.path))}`] : []),
    ].join(':');
    try {
      await runFfmpeg(['-ss', (fromUs / 1e6).toFixed(6), '-t', ((toUs - fromUs) / 1e6).toFixed(6), '-i', path, '-vn', '-af', `aresample=16000,whisper=${opt}`, '-f', 'null', '-'],
        { durationUs: toUs - fromUs, onProgress: (p) => this.progress(task, p) }).done;
      return parseWhisperJson(await readFile(out, 'utf8').catch(() => ''), fromUs);
    } finally {
      await rm(out, { force: true });
    }
  }

  // ------------------------------------------------------------------ the AI host

  private ensureHost(): UtilityProcess {
    if (this.host) return this.host;
    const host = utilityProcess.fork(join(import.meta.dirname, 'aiHost.js'), [], {
      serviceName: 'FrameForge AI',
      env: { ...process.env, FRAMEFORGE_MODEL_DIR: this.store.dir, FRAMEFORGE_FFMPEG: ffmpegPath() },
      stdio: 'pipe',
    });
    host.stderr?.on('data', (d: Buffer) => console.error('[ai host]', d.toString().trim()));
    host.on('message', (m: AiResponse) => {
      const p = this.pending.get(m.id);
      if (!p) return;
      if (m.type === 'progress') { p.onProgress?.(m.progress); return; }
      this.pending.delete(m.id);
      if (m.type === 'done') p.resolve(m.result); else p.reject(new Error(m.message));
      this.armIdle();
    });
    host.on('exit', () => {
      for (const p of this.pending.values()) p.reject(new Error('The AI process stopped unexpectedly'));
      this.pending.clear();
      this.host = null;
    });
    this.host = host;
    return host;
  }

  private armIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { if (!this.pending.size) { this.host?.kill(); this.host = null; } }, HOST_IDLE_MS);
  }

  run<T>(body: AiRequestBody, onProgress?: (p: number) => void): Promise<T> {
    const id = this.nextId++;
    const host = this.ensureHost();
    if (this.idleTimer) clearTimeout(this.idleTimer);
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
      host.postMessage({ ...body, id });
    });
  }

  dispose() { this.host?.kill(); }

}
