/**
 * Engine facade used by the UI: renders the project at the playhead into a canvas and owns the
 * playback clock (driven by the AudioContext so picture and sound cannot drift apart).
 */
import type { Project } from '../core/model';
import { renderPlan, type MediaLayer } from '../core/renderPlan';
import { projectDuration } from '../core/timeline';
import { AudioEngine, audioSignature } from './audioEngine';
import type { TempoResolver } from './audioShared';
import { Compositor, layerBounds, type ImageLayer } from './compositor';
import { buildLayers, hexToRgb, type FrameSource } from './frameBuilder';
import { frameDuration } from '../core/clipTime';
import { isPacked, loadImage, openVideo, variantTime, type Variant, type VariantResolver } from './mediaSource';
import { getLut, lutError } from './luts';
import { areFontsReady, loadFonts, rasterizeText } from './textRenderer';
import { VideoCursor } from './videoCursor';

export interface PreviewHooks {
  /** Called (at most once per animation frame) when the playhead moves. */
  onTime(us: number): void;
  onPlayingChange(playing: boolean): void;
  /** Which variant to decode for an asset (proxy when one is ready; reversed file for reversed clips). */
  variantFor: VariantResolver;
  /** Pitch-preserved audio for clips played at another speed (undefined while preparing). */
  tempoUrl: TempoResolver;
}

/** On-canvas box of a clip, in project pixels relative to the canvas centre. */
export interface ClipBox { x: number; y: number; width: number; height: number; rotation: number }

interface CursorEntry { cursor: VideoCursor | null; assetId: string; variant: Variant; failed: boolean }

export class PreviewEngine {
  private compositor: Compositor;
  readonly audio = new AudioEngine();
  private project: Project | null = null;
  private timeUs = 0;
  private playing = false;
  private clockStart = { ctx: 0, us: 0 };
  /** Shuttle rate (J/K/L). 1 = normal playback with sound; anything else plays silently. */
  private rate = 1;
  private wallStart = { ms: 0, us: 0 };
  private raf = 0;
  private dirty = true;
  private cursors = new Map<string, CursorEntry>();
  private images = new Map<string, ImageBitmap>();
  private audioSig = '';
  /** Whether the last drawn frame had everything it needs (decoded frames, fonts, LUTs). */
  private complete = false;

  constructor(canvas: HTMLCanvasElement, private readonly hooks: PreviewHooks) {
    this.compositor = new Compositor(canvas);
    this.raf = requestAnimationFrame(this.tick);
    void loadFonts().then(() => { this.dirty = true; });
  }

  get currentTime() { return this.timeUs; }
  get isPlaying() { return this.playing; }
  get playbackRate() { return this.playing ? this.rate : 0; }
  get fontsReady() { return areFontsReady(); }
  /** The frame on screen is final for the current time: nothing is still decoding or loading. */
  get frameSettled() { return !this.dirty && this.complete; }

  setProject(project: Project): void {
    this.project = project;
    this.dirty = true;
    const sig = audioSignature(project);
    if (sig !== this.audioSig) {
      this.audioSig = sig;
      if (this.playing) this.restartAudio();
    }
  }

  /** Canvas pixel size (already multiplied by devicePixelRatio). */
  setSize(width: number, height: number): void {
    this.compositor.resize(Math.max(2, width), Math.max(2, height));
    this.dirty = true;
  }

  seek(us: number): void {
    const duration = this.project ? projectDuration(this.project) : 0;
    this.timeUs = Math.max(0, Math.min(us, duration));
    if (this.playing && this.rate === 1) this.restartAudio();
    if (this.playing && this.rate !== 1) this.wallStart = { ms: performance.now(), us: this.timeUs };
    this.dirty = true;
    this.hooks.onTime(this.timeUs);
  }

  async play(): Promise<void> {
    if (!this.project) return;
    if (this.playing && this.rate === 1) return;
    const duration = projectDuration(this.project);
    if (duration <= 0) return;
    if (this.timeUs >= duration) this.timeUs = 0;
    await this.audio.ctx.resume();
    this.rate = 1;
    this.playing = true;
    this.restartAudio();
    this.hooks.onPlayingChange(true);
  }

  /**
   * Shuttle playback (J/K/L): rate > 0 forward, < 0 backward, 0 stops. Only 1× plays sound;
   * other rates are for finding a spot quickly.
   */
  shuttle(rate: number): void {
    if (!this.project || rate === 0) { this.pause(); return; }
    if (rate === 1) { void this.play(); return; }
    if (projectDuration(this.project) <= 0) return;
    this.audio.stop();
    this.rate = rate;
    this.wallStart = { ms: performance.now(), us: this.timeUs };
    if (!this.playing) { this.playing = true; this.hooks.onPlayingChange(true); }
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.rate = 1;
    this.audio.stop();
    this.dirty = true;
    this.hooks.onPlayingChange(false);
  }

  toggle(): void { if (this.playing) this.pause(); else void this.play(); }

  setClipVolume(clipId: string, volume: number) { this.audio.setClipVolume(clipId, volume); }

  /** Prepared audio (e.g. a tempo-stretched file) became available: pick it up if playing. */
  audioSourcesChanged(): void { if (this.playing) this.restartAudio(); }

  /** Draw again on the next frame (e.g. a LUT finished loading). */
  redraw(): void { this.dirty = true; }

  /** Drop decoders for an asset so the next frame reopens it (e.g. a proxy became available). */
  invalidateAsset(assetId: string): void {
    for (const [clipId, entry] of this.cursors) {
      const clip = this.project?.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
      if (!clip || (clip.type === 'media' && clip.assetId === assetId)) { entry.cursor?.dispose(); this.cursors.delete(clipId); }
    }
    this.dirty = true;
  }

  /** Where a visible clip is drawn right now (for the selection box in the preview). */
  clipBox(clipId: string): ClipBox | null {
    if (!this.project) return null;
    const plan = renderPlan(this.project, this.timeUs);
    const l = plan.layers.find((x) => x.kind !== 'solid' && x.clipId === clipId);
    if (!l || l.kind === 'solid') return null;
    const { width: W, height: H } = plan;
    let size: { width: number; height: number };
    if (l.kind === 'media') {
      const a = l.asset.media;
      size = layerBounds({ width: a.width ?? W, height: a.height ?? H, rotation: 0, fit: 'contain', scale: l.transform.scale }, W, H);
    } else {
      const r = rasterizeText(l.text, 1, W * 0.9);
      size = { width: (r?.width ?? 0) * l.transform.scale, height: (r?.height ?? 0) * l.transform.scale };
    }
    return { x: l.transform.x, y: l.transform.y, ...size, rotation: l.transform.rotation };
  }

  private restartAudio() {
    if (!this.project || this.rate !== 1) return;
    const ctxNow = this.audio.ctx.currentTime + 0.05; // small scheduling margin
    this.clockStart = { ctx: ctxNow, us: this.timeUs };
    this.audio.start(this.project, this.timeUs, ctxNow, this.hooks.tempoUrl);
  }

  private tick = () => {
    this.raf = requestAnimationFrame(this.tick);
    if (!this.project) return;
    if (this.playing) {
      const duration = projectDuration(this.project);
      if (this.rate === 1) {
        const elapsed = Math.max(0, this.audio.ctx.currentTime - this.clockStart.ctx);
        this.timeUs = Math.min(duration, this.clockStart.us + Math.round(elapsed * 1e6));
      } else {
        const elapsed = (performance.now() - this.wallStart.ms) / 1000;
        this.timeUs = Math.max(0, Math.min(duration, this.wallStart.us + Math.round(elapsed * this.rate * 1e6)));
      }
      this.hooks.onTime(this.timeUs);
      this.dirty = true;
      if ((this.rate > 0 && this.timeUs >= duration) || (this.rate < 0 && this.timeUs <= 0)) this.pause();
    }
    if (this.dirty) {
      this.dirty = false;
      this.renderFrame();
    }
  };

  private renderFrame() {
    const project = this.project!;
    const plan = renderPlan(project, this.timeUs);
    const active = new Set<string>();
    const frames: VideoFrame[] = [];
    let complete = areFontsReady() || !plan.layers.some((l) => l.kind === 'text');

    const frameFor = (l: MediaLayer): FrameSource | null => {
      active.add(l.clipId);
      if (l.grade.lut && !getLut(l.grade.lut.id) && !lutError(l.grade.lut.id)) complete = false;
      if (l.asset.kind === 'image') {
        const bmp = this.images.get(l.asset.id);
        if (bmp) return { source: bmp, width: bmp.width, height: bmp.height, rotation: 0 };
        complete = false;
        void loadImage(l.asset.id).then((b) => { this.images.set(l.asset.id, b); this.dirty = true; }).catch(() => undefined);
        return null;
      }
      const entry = this.cursorFor(l.clipId, l.asset.id, l.reverse, l.process);
      const cursor = entry?.cursor;
      if (!cursor) { if (!entry?.failed) complete = false; return null; }
      cursor.request(variantTime(entry.variant, l.sourceUs, l.asset.media.durationUs, frameDuration(l.asset)) / 1e6);
      if (!cursor.settled) complete = false;
      const sample = cursor.frame;
      if (!sample) return null;
      const frame = sample.toVideoFrame();
      frames.push(frame);
      if (isPacked(entry.variant) || l.asset.alpha === 'packed') return { source: frame, width: frame.displayWidth / 2, height: frame.displayHeight, rotation: 0, packed: true };
      return { source: frame, width: frame.displayWidth, height: frame.displayHeight, rotation: sample.rotation as ImageLayer['rotation'] };
    };

    const layers = buildLayers(plan, this.compositor.canvas.width, frameFor);
    for (const [clipId, entry] of this.cursors) {
      if (!active.has(clipId)) { entry.cursor?.dispose(); this.cursors.delete(clipId); }
    }
    this.compositor.render(layers, hexToRgb(plan.background));
    for (const f of frames) f.close();
    this.complete = complete;
  }

  private cursorFor(clipId: string, assetId: string, reverse: boolean, process: string): CursorEntry | null {
    const variant = this.hooks.variantFor(assetId, reverse, process);
    let entry = this.cursors.get(clipId);
    // A replaced clip keeps its id but shows other media; a new variant (proxy, reversed) is another file.
    if (entry && (entry.variant !== variant || entry.assetId !== assetId)) { entry.cursor?.dispose(); entry = undefined; this.cursors.delete(clipId); }
    if (!entry) {
      const e: CursorEntry = { cursor: null, assetId, variant, failed: false };
      this.cursors.set(clipId, e);
      void openVideo(assetId, variant).then((v) => {
        if (this.cursors.get(clipId) !== e) return;
        if (!v || !v.canDecode) { e.failed = true; return; }
        e.cursor = new VideoCursor(v, () => { this.dirty = true; });
        this.dirty = true;
      }).catch(() => { e.failed = true; });
      entry = e;
    }
    return entry;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    for (const e of this.cursors.values()) e.cursor?.dispose();
    this.cursors.clear();
    void this.audio.dispose();
    this.compositor.dispose();
  }
}
