import { createReadStream, existsSync } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, normalize, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { app, protocol, type WebContents } from 'electron';
import type { Asset } from '../core/model';
import { IPC, MEDIA_SCHEME, processKey, treatmentSlot, type AudioTreatment, type ImportResult, type MediaJobEvent, type MediaJobKind, type MediaJobOptions, type VideoProcess } from '../shared/ipc';
import type { AiService } from './aiService';
import { audioFilterChain } from '../shared/audioFilters';
import { runFfmpeg } from './ffmpeg';
import { probeAsset } from './mediaProbe';

/** Peaks per second stored in waveform files. */
export const PEAKS_PER_SECOND = 100;
const PROXY_HEIGHT = 720;

interface Registered { asset: Asset; proxyPath?: string; reversePath?: string }

/** Reversed video is made in segments this long, so FFmpeg never holds a whole file in memory. */
const REVERSE_SEGMENT_S = 4;

/**
 * Owns everything about media files on disk: importing, the allow-list the renderer may stream,
 * cached thumbnails / waveforms / proxies, and the ffmedia:// protocol.
 */
export class MediaService {
  private assets = new Map<string, Registered>();
  private jobs = new Map<string, Promise<void>>();
  private running = 0;
  private queue: Array<() => void> = [];
  readonly cacheRoot = join(app.getPath('userData'), 'media-cache');

  private ai: AiService | null = null;

  constructor(private readonly sender: () => WebContents | null) {}

  useAi(ai: AiService) { this.ai = ai; }

  /** A registered asset (AI tasks read its file and size). */
  assetInfo(assetId: string, need: 'video' | 'audio'): Asset {
    this.assetPath(assetId, need);
    return this.assets.get(assetId)!.asset;
  }

  // ------------------------------------------------------------------ import

  async importPaths(paths: string[]): Promise<ImportResult> {
    const result: ImportResult = { assets: [], rejected: [] };
    const settled = await Promise.allSettled(paths.map((p) => probeAsset(p)));
    settled.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        result.assets.push(r.value);
        this.register(r.value);
      } else {
        result.rejected.push({ path: paths[i]!, reason: r.reason instanceof Error ? r.reason.message : String(r.reason) });
      }
    });
    return result;
  }

  register(asset: Asset): void {
    const existing = this.assets.get(asset.id);
    const proxy = this.cachePath(asset, 'proxy.mp4');
    const reverse = this.cachePath(asset, 'reverse.mp4');
    this.assets.set(asset.id, {
      asset,
      proxyPath: existing?.proxyPath ?? (existsSync(proxy) ? proxy : undefined),
      reversePath: existing?.reversePath ?? (existsSync(reverse) ? reverse : undefined),
    });
  }

  // ------------------------------------------------------------------ jobs

  private cacheDir(asset: Asset) { return join(this.cacheRoot, asset.hash); }
  private cachePath(asset: Asset, file: string) { return join(this.cacheDir(asset), file); }
  private cacheUrl(asset: Asset, file: string) { return `${MEDIA_SCHEME}://cache/${asset.hash}/${file}`; }

  private emit(e: MediaJobEvent) { this.sender()?.send(IPC.mediaJobEvent, e); }

  /** Run with limited concurrency so imports of many files don't swamp the CPU. */
  private schedule<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolveJob, reject) => {
      const start = () => {
        this.running++;
        fn().then(resolveJob, reject).finally(() => {
          this.running--;
          this.queue.shift()?.();
        });
      };
      if (this.running < 2) start();
      else this.queue.push(start);
    });
  }

  /** The file behind a registered asset (analysis reads it directly). */
  assetPath(assetId: string, need: 'audio' | 'video'): string {
    const reg = this.assets.get(assetId);
    if (!reg) throw new Error(`Unknown media: ${assetId}`);
    if (need === 'audio' ? !reg.asset.media.hasAudio : reg.asset.kind !== 'video') throw new Error(need === 'audio' ? 'This media has no sound' : 'Only video has scenes to detect');
    return reg.asset.path;
  }

  request(assetId: string, job: MediaJobKind, opts: MediaJobOptions = {}): void {
    const reg = this.assets.get(assetId);
    if (!reg) throw new Error(`Unknown media: ${assetId}`);
    if (job === 'tempo' && !opts.treatment) throw new Error('Prepared audio needs a treatment');
    const key = `${assetId}:${job}:${opts.treatment ? treatmentSlot(opts.treatment) : opts.process ? processKey(opts.process) : ''}`;
    if (this.jobs.has(key)) return;
    const work = this.schedule(() => this.runJob(reg, job, opts))
      .catch((err: unknown) => this.emit({ assetId, job, treatment: opts.treatment, process: opts.process, status: 'failed', error: err instanceof Error ? err.message : String(err) }))
      .finally(() => this.jobs.delete(key));
    this.jobs.set(key, work);
  }

  private async runJob(reg: Registered, job: MediaJobKind, opts: MediaJobOptions): Promise<void> {
    const { asset } = reg;
    await mkdir(this.cacheDir(asset), { recursive: true });
    if (job === 'thumbnails') return this.thumbnails(asset);
    if (job === 'waveform') return this.waveform(asset);
    if (job === 'tempo') return this.tempo(asset, opts.treatment!);
    if (job === 'reverse') return this.reverseVideo(reg);
    if (job === 'process') return this.processVideo(asset, opts.process!);
    return this.proxy(reg);
  }

  /**
   * A prepared copy of a video for stabilised and/or background-removed clips: vid.stab in two
   * passes, then (for a cut-out) MODNet in the AI host, which writes colour and matte side by side.
   * Output is at most 1080 px tall; frame timing matches the original.
   */
  private async processVideo(asset: Asset, p: VideoProcess) {
    if (asset.kind !== 'video') throw new Error('Only video can be stabilised or cut out');
    const key = processKey(p);
    const name = `process-${key}.mp4`;
    const file = this.cachePath(asset, name);
    const ev = { assetId: asset.id, job: 'process' as const, process: p };
    const done = () => this.emit({ ...ev, status: 'done', urls: { process: `${MEDIA_SCHEME}://asset/${asset.id}/fx-${key}` } });
    if (existsSync(file)) return done();
    const ai = this.ai;
    if (!ai) throw new Error('AI tools are not available');
    const caps = await ai.capabilities();
    if (p.stabilize > 0 && !caps.vidstab) throw new Error('This FFmpeg build has no vid.stab, so stabilisation is unavailable');
    if (p.removeBg) await ai.require('modnet');
    this.emit({ ...ev, status: 'running', progress: 0 });
    const report = (from: number, span: number) => (q: number) => this.emit({ ...ev, status: 'running', progress: from + q * span });
    const w = asset.media.width ?? 1920, h = asset.media.height ?? 1080;
    const outH = Math.round((h * Math.min(1, 1080 / h)) / 2) * 2, outW = Math.round((w * (outH / h)) / 2) * 2;
    const fps = asset.media.fps && asset.media.fps > 0 ? asset.media.fps : 30;
    const dur = asset.media.durationUs;
    const stabShare = p.removeBg ? 0.35 : 1;
    let source = asset.path;
    if (p.stabilize > 0) {
      const stabName = p.removeBg ? `stab-s${Math.round(p.stabilize * 10)}.mp4` : name;
      const stabFile = this.cachePath(asset, stabName);
      if (!existsSync(stabFile)) {
        // Relative file names (cwd = cache folder) keep Windows paths out of the filter syntax.
        const trf = `stab-${Date.now()}.trf`;
        const cwd = this.cacheDir(asset);
        try {
          await runFfmpeg(['-i', asset.path, '-an', '-vf', `vidstabdetect=shakiness=6:accuracy=12:result=${trf}`, '-f', 'null', '-'],
            { durationUs: dur, onProgress: report(0, stabShare * 0.45), cwd }).done;
          const smoothing = Math.round(6 + p.stabilize * 44);
          await this.atomic(stabFile, (tmp) => runFfmpeg(['-i', asset.path, '-an', '-vf',
            `vidstabtransform=input=${trf}:smoothing=${smoothing}:optzoom=1:interpol=bicubic,unsharp=5:5:0.6:3:3:0.3,scale=${outW}:${outH},format=yuv420p`,
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-g', '15', '-bf', '0', '-movflags', '+faststart', '-y', tmp],
          { durationUs: dur, onProgress: report(stabShare * 0.45, stabShare * 0.55), cwd }).done);
        } finally {
          await rm(join(cwd, trf), { force: true });
        }
      }
      source = stabFile;
      if (!p.removeBg) return done();
    }
    await this.atomic(file, async (tmp) => {
      const from = p.stabilize > 0 ? stabShare : 0;
      await ai.run({ task: 'matte', input: source, output: tmp, width: outW, height: outH, fps, durationUs: dur }, report(from, 1 - from));
    });
    done();
  }

  /**
   * Prepared audio for a clip: played backwards, noise-reduced, voice-changed and/or time-stretched
   * (pitch preserved). Preview and export both play this file, so they sound the same.
   */
  private async tempo(asset: Asset, t: AudioTreatment) {
    if (!asset.media.hasAudio) throw new Error('This media has no audio');
    const speed = t.speed;
    const name = `audio-${treatmentSlot(t)}.wav`;
    const file = this.cachePath(asset, name);
    const ev = { assetId: asset.id, job: 'tempo' as const, treatment: t };
    const done = () => this.emit({ ...ev, status: 'done', urls: { tempo: this.cacheUrl(asset, name) } });
    if (existsSync(file)) return done();
    this.emit({ ...ev, status: 'running', progress: 0 });
    // areverse buffers the decoded audio (about 23 MB per minute of 48 kHz stereo); fine for clips.
    const filters = audioFilterChain(t);
    await this.atomic(file, (tmp) => runFfmpeg([
      '-i', asset.path, '-vn', '-af', filters || 'anull', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', '-y', tmp,
    ], { durationUs: asset.media.durationUs / speed, onProgress: (progress) => this.emit({ ...ev, status: 'running', progress }) }).done);
    done();
  }

  /**
   * The video played backwards, for reversed clips. Made segment by segment (each reversed, then
   * joined last-first), so memory stays bounded however long the video is. Frame k of the result
   * is frame N-1-k of the original. All-keyframe-ish GOPs keep scrubbing responsive.
   */
  private async reverseVideo(reg: Registered) {
    const { asset } = reg;
    if (asset.kind !== 'video') throw new Error('Only video can be reversed');
    const file = this.cachePath(asset, 'reverse.mp4');
    const ev = { assetId: asset.id, job: 'reverse' as const };
    if (!existsSync(file)) {
      this.emit({ ...ev, status: 'running', progress: 0 });
      const total = asset.media.durationUs / 1e6;
      const count = Math.max(1, Math.ceil(total / REVERSE_SEGMENT_S - 1e-6));
      const dir = this.cachePath(asset, 'reverse-parts');
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      const parts: string[] = [];
      try {
        for (let i = 0; i < count; i++) {
          const part = join(dir, `p${i}.mp4`);
          await runFfmpeg([
            '-ss', (i * REVERSE_SEGMENT_S).toFixed(6), '-t', REVERSE_SEGMENT_S.toFixed(6), '-i', asset.path, '-map', '0:v:0', '-an',
            '-vf', 'reverse,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-g', '10', '-bf', '0', '-y', part,
          ]).done;
          parts.unshift(part);
          this.emit({ ...ev, status: 'running', progress: (i + 1) / (count + 1) });
        }
        const list = join(dir, 'list.txt');
        await writeFile(list, parts.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
        await this.atomic(file, (tmp) => runFfmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', '-y', tmp]).done);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
    reg.reversePath = file;
    this.emit({ ...ev, status: 'done', urls: { reverse: `${MEDIA_SCHEME}://asset/${asset.id}/reverse` } });
  }

  /** Extract one exact frame of a video as a PNG and import it as an image asset (freeze frame). */
  async extractFrame(assetId: string, sourceUs: number): Promise<Asset> {
    const reg = this.assets.get(assetId);
    if (!reg || reg.asset.kind !== 'video') throw new Error('Freeze frames need a video clip');
    const dir = join(app.getPath('userData'), 'stills');
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${reg.asset.hash}-${Math.round(sourceUs)}.png`);
    if (!existsSync(file)) {
      // -ss after -i decodes up to the exact timestamp (frame-accurate) instead of the nearest keyframe.
      await this.atomic(file, (tmp) => runFfmpeg(['-i', reg.asset.path, '-ss', (sourceUs / 1e6).toFixed(6), '-frames:v', '1', '-y', tmp]).done);
    }
    const still = await probeAsset(file);
    still.name = `Freeze ${reg.asset.name.replace(/\.[^.]+$/, '')} ${(sourceUs / 1e6).toFixed(2)}s.png`;
    this.register(still);
    return still;
  }

  /** Write to a temp file then rename, so a crash never leaves a half-written cache entry. */
  private async atomic(target: string, produce: (tmp: string) => Promise<void>) {
    const tmp = `${target}.tmp${extOf(target)}`;
    await produce(tmp);
    await rename(tmp, target);
  }

  private async thumbnails(asset: Asset) {
    const poster = this.cachePath(asset, 'poster.jpg');
    const strip = this.cachePath(asset, 'strip.jpg');
    const frames = stripFrameCount(asset);
    const emitDone = () => this.emit({
      assetId: asset.id, job: 'thumbnails', status: 'done',
      urls: { poster: this.cacheUrl(asset, 'poster.jpg'), ...(asset.kind === 'video' ? { strip: this.cacheUrl(asset, 'strip.jpg'), stripFrames: String(frames) } : {}) },
    });
    if (existsSync(poster) && (asset.kind !== 'video' || existsSync(strip))) return emitDone();
    this.emit({ assetId: asset.id, job: 'thumbnails', status: 'running' });

    if (asset.kind === 'audio') throw new Error('Audio has no thumbnails');
    const durSec = asset.media.durationUs / 1e6;
    const seek = asset.kind === 'video' ? ['-ss', String(Math.min(1, durSec * 0.1))] : [];
    // Animated stickers hold colour on the left half and alpha on the right: show only the colour.
    const crop = asset.alpha === 'packed' ? 'crop=iw/2:ih:0:0,' : '';
    await this.atomic(poster, (tmp) => runFfmpeg([...seek, '-i', asset.path, '-frames:v', '1', '-vf', `${crop}scale=320:-2`, '-q:v', '4', '-y', tmp]).done);
    if (asset.kind === 'video') {
      // One frame every (duration / frames) seconds, tiled into a single horizontal strip.
      const vf = `${crop}fps=${frames}/${durSec.toFixed(3)},scale=-2:72,tile=${frames}x1`;
      await this.atomic(strip, (tmp) => runFfmpeg(['-i', asset.path, '-vf', vf, '-frames:v', '1', '-q:v', '5', '-an', '-y', tmp]).done);
    }
    emitDone();
  }

  private async waveform(asset: Asset) {
    const file = this.cachePath(asset, 'peaks.bin');
    const done = () => this.emit({ assetId: asset.id, job: 'waveform', status: 'done', urls: { peaks: this.cacheUrl(asset, 'peaks.bin') } });
    if (!asset.media.hasAudio) throw new Error('This media has no audio');
    if (existsSync(file)) return done();
    this.emit({ assetId: asset.id, job: 'waveform', status: 'running' });

    // Decode to 8 kHz mono float PCM and keep the peak of every 10 ms as one byte.
    const rate = 8000;
    const bucket = rate / PEAKS_PER_SECOND;
    const peaks: number[] = [];
    let carry: Buffer = Buffer.alloc(0);
    let max = 0;
    let n = 0;
    await runFfmpeg(['-i', asset.path, '-vn', '-ac', '1', '-ar', String(rate), '-f', 'f32le', 'pipe:1'], {
      onStdout: (chunk) => {
        const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
        const usable = buf.length - (buf.length % 4);
        for (let i = 0; i < usable; i += 4) {
          max = Math.max(max, Math.abs(buf.readFloatLE(i)));
          if (++n === bucket) { peaks.push(Math.min(255, Math.round(max * 255))); max = 0; n = 0; }
        }
        carry = buf.subarray(usable);
      },
    }).done;
    if (n) peaks.push(Math.min(255, Math.round(max * 255)));
    await this.atomic(file, (tmp) => writeFile(tmp, Uint8Array.from(peaks)));
    done();
  }

  private async proxy(reg: Registered) {
    const { asset } = reg;
    const file = this.cachePath(asset, 'proxy.mp4');
    if (asset.kind !== 'video') throw new Error('Only video needs a proxy');
    if (!existsSync(file)) {
      this.emit({ assetId: asset.id, job: 'proxy', status: 'running', progress: 0 });
      const landscape = (asset.media.width ?? 16) >= (asset.media.height ?? 9);
      const scale = landscape ? `scale=-2:'min(${PROXY_HEIGHT},ih)'` : `scale='min(${PROXY_HEIGHT},iw)':-2`;
      await this.atomic(file, (tmp) => runFfmpeg([
        '-i', asset.path, '-map', '0:v:0', '-map', '0:a:0?', '-vf', `${scale},format=yuv420p`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '15', '-bf', '0',
        '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-y', tmp,
      ], { durationUs: asset.media.durationUs, onProgress: (progress) => this.emit({ assetId: asset.id, job: 'proxy', status: 'running', progress }) }).done);
    }
    reg.proxyPath = file;
    this.emit({ assetId: asset.id, job: 'proxy', status: 'done', urls: { proxy: `${MEDIA_SCHEME}://asset/${asset.id}/proxy` } });
  }

  // ------------------------------------------------------------------ protocol

  /** Map an ffmedia:// URL to a file on disk, or null if it isn't one we're allowed to serve. */
  resolveUrl(url: URL): string | null {
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (url.hostname === 'asset' && parts.length === 2) {
      const reg = this.assets.get(parts[0]!);
      if (!reg) return null;
      if (parts[1] === 'proxy') return reg.proxyPath ?? null;
      if (parts[1] === 'reverse') return reg.reversePath ?? null;
      if (/^fx-s?\d*m?$/.test(parts[1]!) && parts[1] !== 'fx-') return this.cachePath(reg.asset, `process-${parts[1]!.slice(3)}.mp4`);
      return reg.asset.path;
    }
    if (url.hostname === 'pack' && parts.length >= 2 && this.packRoot) {
      // Pack files (sticker previews, sounds): only inside the packs folder.
      const target = normalize(resolve(this.packRoot, ...parts));
      return target.startsWith(this.packRoot + sep) ? target : null;
    }
    if (url.hostname === 'cache' && parts.length === 2) {
      const target = normalize(resolve(this.cacheRoot, parts[0]!, parts[1]!));
      return target.startsWith(this.cacheRoot + sep) ? target : null;
    }
    return null;
  }

  async handle(request: Request): Promise<Response> {
    const path = this.resolveUrl(new URL(request.url));
    if (!path || !existsSync(path)) return new Response('Not found', { status: 404 });
    const { size } = await stat(path);
    const type = contentType(path);
    const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') ?? '');
    const headers: Record<string, string> = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
    if (!range) {
      headers['Content-Length'] = String(size);
      return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, { status: 200, headers });
    }
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(size - 1, end);
    if (start > end) return new Response('Range not satisfiable', { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    headers['Content-Length'] = String(end - start + 1);
    return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, { status: 206, headers });
  }

  installProtocol(): void {
    protocol.handle(MEDIA_SCHEME, (req) => this.handle(req));
  }

  private packRoot: string | null = null;
  /** Serve files from installed asset packs as ffmedia://pack/<packId>/<path>. */
  usePackRoot(root: string) { this.packRoot = normalize(resolve(root)); }

  /** Dev/test helper: wipe the cache. */
  async clearCache() { await rm(this.cacheRoot, { recursive: true, force: true }); }
}

/** Must run before app ready. */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
  ]);
}

/** Thumbnail strip frames: about one per 2 s, between 4 and 40. */
export function stripFrameCount(asset: Asset): number {
  return Math.max(4, Math.min(40, Math.ceil(asset.media.durationUs / 2e6)));
}

function extOf(p: string) {
  const m = /\.[^.\\/]+$/.exec(p);
  return m ? m[0] : '';
}

function contentType(p: string) {
  const ext = extOf(p).toLowerCase();
  return ({ '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.png': 'image/png', '.webp': 'image/webp', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.bin': 'application/octet-stream' } as Record<string, string>)[ext]
    ?? 'application/octet-stream';
}
