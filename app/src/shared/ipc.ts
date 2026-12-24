/**
 * The single typed contract between the renderer and the main process.
 * Every IPC channel must be declared here; main/preload/renderer all import these types.
 */
import type { InstalledPack, PackItem, UserFileKind } from './packs';
import { clipProcessKey, type Asset, type VoiceEffect } from '../core/model';

export type Result<T> = { ok: true; value: T } | { ok: false; error: AppError };

export interface AppError {
  code: string;
  message: string;
}

export interface ProbeResult {
  durationSec: number;
  streams: Array<{ type: 'video' | 'audio' | 'other'; codec: string; width?: number; height?: number; fps?: number }>;
}

/** A 3D LUT file's text (parsed in the renderer; main only checks type and size). */
export interface LutFile { path: string; name: string; text: string }

/** LUT files larger than this are refused (a 65³ .cube is about 7 MB). */
export const MAX_LUT_BYTES = 20 * 1024 * 1024;

export interface ImportResult {
  assets: Asset[];
  /** Files that could not be imported, with a user-readable reason. */
  rejected: Array<{ path: string; reason: string }>;
}

export type MediaJobKind = 'thumbnails' | 'waveform' | 'proxy' | 'tempo' | 'reverse' | 'process';

/** How a clip's sound is processed into prepared audio (speed, direction, noise reduction, voice). */
export interface AudioTreatment {
  speed: number;
  reverse: boolean;
  /** 0 (off) .. 1, in steps of 0.1. */
  denoise: number;
  voice: VoiceEffect;
  /** Voice clean-up preset (EQ, gentle noise reduction, compression). Optional in old callers. */
  enhance?: boolean;
}

export const plainAudio = (t: AudioTreatment) => t.speed === 1 && !t.reverse && t.denoise === 0 && t.voice === 'none' && !t.enhance;

/** Stable short name for a treatment (cache keys and file names). */
export const treatmentSlot = (t: AudioTreatment) =>
  `${Math.round(t.speed * 100)}${t.reverse ? 'r' : ''}${t.denoise > 0 ? `n${Math.round(t.denoise * 10)}` : ''}${t.enhance ? 'e' : ''}${t.voice !== 'none' ? `-${t.voice}` : ''}`;

export interface MediaJobOptions {
  /** For 'tempo' (prepared audio): how to process the sound. */
  treatment?: AudioTreatment;
  /** For 'process' (prepared video): stabilisation and/or background removal. */
  process?: VideoProcess;
}

/** Video processing done ahead of time into a prepared file (stabilise, remove background). */
export interface VideoProcess {
  /** 0 = off, 0.1–1 = smoothing strength. */
  stabilize: number;
  /** Cut the subject out (colour and matte packed side by side in the prepared file). */
  removeBg: boolean;
}
export const noProcess = (p: VideoProcess) => p.stabilize === 0 && !p.removeBg;
/** Stable key naming a prepared file, e.g. "s5m" (stabilise 0.5 + matte). Empty for none. */
export const processKey = (p: VideoProcess) => clipProcessKey(p);

// ---------------------------------------------------------------- local AI (Phase 8)

export interface ModelStatus { id: string; installed: boolean; downloading: boolean; received: number; total: number; error?: string }

/** A recognised word, in source microseconds. */
export interface RecognisedWord { text: string; start: number; end: number }

export interface TranscribeOptions {
  model: 'whisper-base' | 'whisper-tiny';
  /** Whisper language code, or 'auto'. */
  language: string;
  /** Translate the speech to English while transcribing. */
  toEnglish?: boolean;
}

export interface SubjectSampleIpc { t: number; x: number | null; y: number | null }

export interface SubjectTrack {
  /** How the subject was found. */
  method: 'faces' | 'motion';
  samples: SubjectSampleIpc[];
  /** Source picture size the fractions refer to (upright). */
  width: number;
  height: number;
}

export interface TrackRequest {
  assetId: string;
  fromUs: number;
  toUs: number;
  /** Start point as fractions of the upright source picture. */
  x: number;
  y: number;
  /** Box size as a fraction of the picture's shorter side. */
  box: number;
}

/** Tracked positions (fractions of the source picture) at source times (µs). */
export interface TrackResult { points: Array<{ t: number; x: number; y: number }>; lostAt: number | null }

export interface AudioRange { assetId: string; fromUs: number; toUs: number }

/** Progress of a long AI task, keyed by what it's working on. */
export interface AiProgress { task: string; progress: number }

/** Subtitle text read from a file the user picked. */
export interface SubtitleFile { name: string; text: string }

/** What audio analysis finds, in source microseconds. */
export interface AudioAnalysis {
  /** 'beats': onset times. */
  beats?: number[];
  /** 'silence': silent ranges. */
  silences?: Array<{ start: number; end: number }>;
}

export interface AnalysisOptions {
  /** Silence: level below which audio counts as silent, in dB (e.g. -35). */
  thresholdDb?: number;
  /** Silence: shortest gap counted, in µs. */
  minSilenceUs?: number;
  /** Scenes: 0..1 sensitivity. */
  sensitivity?: number;
}

export interface MediaJobEvent {
  assetId: string;
  job: MediaJobKind;
  status: 'running' | 'done' | 'failed';
  /** For 'tempo' jobs. */
  treatment?: AudioTreatment;
  /** For 'process' jobs. */
  process?: VideoProcess;
  /** 0..1 while running. */
  progress?: number;
  /** URLs (ffmedia://) of produced files when done. */
  urls?: Record<string, string>;
  error?: string;
}

/** Something the user saves into their own library from the editor. */
export type UserLibraryItem =
  | Extract<PackItem, { type: 'textStyle' | 'look' }>
  | { type: 'template'; name: string; description?: string; content: string };

/** Name, id and licence given to a pack when it is shared as a file. */
export interface PackExportMeta { id: string; name: string; author: string; licence: string; version: string; description?: string }

export interface FrameForgeApi {
  platform: string;
  /** Open the system file picker and import the chosen files. */
  importDialog(): Promise<Result<ImportResult>>;
  /** Import files by absolute path (drag-and-drop, tests). */
  importPaths(paths: string[]): Promise<Result<ImportResult>>;
  /** Absolute path of a dropped File (Electron removed File.path). */
  pathForFile(file: File): string;
  /** Register already-known assets so the media protocol may serve them (project open). */
  registerAssets(assets: Asset[]): Promise<Result<void>>;
  /** Start (or reuse cached) background jobs for an asset. Results arrive via onMediaJob. */
  requestMediaJob(assetId: string, job: MediaJobKind, opts?: MediaJobOptions): Promise<Result<void>>;
  onMediaJob(cb: (e: MediaJobEvent) => void): () => void;
  /** Extract the exact frame at `sourceUs` of a video asset as a new image asset (freeze frame). */
  extractFrame(assetId: string, sourceUs: number): Promise<Result<Asset>>;
  /** Which of these files still exist (media that went missing since the project was saved). */
  checkPaths(paths: string[]): Promise<Result<boolean[]>>;
  /** Pick a .cube LUT file; null if cancelled. */
  importLut(): Promise<Result<LutFile | null>>;
  /** Read a project's LUT file again (when a project is opened). */
  readLut(path: string): Promise<Result<LutFile>>;
  /** Pick an .srt or .vtt file; null if cancelled. */
  importSubtitles(): Promise<Result<SubtitleFile | null>>;
  /** Save subtitle text where the user chooses; null if cancelled. */
  saveSubtitles(text: string, defaultName: string, format: 'srt' | 'vtt'): Promise<Result<{ path: string } | null>>;
  /** Write a sticker image (rendered in the renderer) to app data; returns its path. */
  saveSticker(id: string, png: Uint8Array): Promise<Result<string>>;
  /** Path of a built-in sound effect, synthesised into app data on first use. */
  soundEffect(id: string): Promise<Result<string>>;
  /** Write an animated sticker (MP4 with colour left, alpha right, made in the renderer); returns its path. */
  saveAnimatedSticker(id: string, mp4: Uint8Array): Promise<Result<string>>;

  /** Installed asset packs, the user's own library first. */
  packs(): Promise<Result<InstalledPack[]>>;
  /** Choose a .ffpack file and install it; null if cancelled. */
  installPack(): Promise<Result<InstalledPack | null>>;
  removePack(id: string): Promise<Result<void>>;
  /** Choose a file and add it to the user's library; null if cancelled. */
  addToLibrary(kind: UserFileKind): Promise<Result<InstalledPack | null>>;
  /** Save a text style, look or template into the user's library. */
  saveToLibrary(item: UserLibraryItem): Promise<Result<InstalledPack>>;
  removeFromLibrary(itemId: string): Promise<Result<InstalledPack>>;
  /** Bytes of a pack item's file (fonts, Lottie animations, templates). */
  readPackItem(packId: string, itemId: string): Promise<Result<Uint8Array>>;
  /** Save a pack as a .ffpack file where the user chooses; null if cancelled. */
  exportPack(id: string, meta: PackExportMeta): Promise<Result<string | null>>;
  /** Find beats or silences in an asset's audio between two source times (µs). */
  analyzeAudio(assetId: string, kind: 'beats' | 'silence', fromUs: number, toUs: number, opts?: AnalysisOptions): Promise<Result<AudioAnalysis>>;
  /** Find scene cuts in an asset's video between two source times; returns source times (µs). */
  detectScenes(assetId: string, fromUs: number, toUs: number, opts?: AnalysisOptions): Promise<Result<number[]>>;

  // Local AI
  models(): Promise<Result<ModelStatus[]>>;
  /** Download a model; resolves when it's installed (or fails / is cancelled). */
  downloadModel(id: string): Promise<Result<void>>;
  cancelModel(id: string): Promise<Result<void>>;
  removeModel(id: string): Promise<Result<void>>;
  onModelStatus(cb: (s: ModelStatus) => void): () => void;
  onAiProgress(cb: (p: AiProgress) => void): () => void;
  /** Speech to words with timings, between two source times. */
  transcribe(assetId: string, fromUs: number, toUs: number, opts: TranscribeOptions): Promise<Result<RecognisedWord[]>>;
  /** Translate lines of text with a translation model. */
  translate(texts: string[], modelId: string): Promise<Result<string[]>>;
  /** Text to speech; returns the path of a WAV file in app data. */
  speak(text: string, voice: string, speed: number): Promise<Result<string>>;
  /** Where the subject is over time (faces when a face model is installed, otherwise motion). */
  findSubject(assetId: string, fromUs: number, toUs: number): Promise<Result<SubjectTrack>>;
  /** Follow a point through a video. */
  trackPoint(req: TrackRequest): Promise<Result<TrackResult>>;
  /** Seconds to add to `other`'s timeline position so its audio lines up with `ref`'s. */
  syncAudio(ref: AudioRange, other: AudioRange): Promise<Result<{ offsetUs: number; confidence: number }>>;
  /** Is FFmpeg able to run whisper / vid.stab (depends on how it was built)? */
  aiCapabilities(): Promise<Result<{ whisper: boolean; vidstab: boolean }>>;

  // Export
  chooseExportPath(defaultName: string, extension: string): Promise<Result<string | null>>;
  /** Open `path`.part for writing; returns a handle. */
  exportOpen(path: string): Promise<Result<number>>;
  exportWrite(handle: number, position: number, data: Uint8Array): Promise<Result<void>>;
  /** Close; with keep=true the .part file is renamed into place, otherwise deleted. */
  exportClose(handle: number, keep: boolean): Promise<Result<{ path: string; size: number }>>;
  /** FFmpeg encoders available for the fallback path. */
  ffmpegEncoders(): Promise<Result<string[]>>;
  /** Re-encode `input` into `output` with FFmpeg (fallback for codecs the GPU encoder can't do). */
  transcode(job: TranscodeJob): Promise<Result<void>>;
  cancelTranscode(): Promise<Result<void>>;
  onTranscodeProgress(cb: (progress: number) => void): () => void;
  /** Make a temporary file path for an intermediate render. */
  tempPath(extension: string): Promise<Result<string>>;
  showInFolder(path: string): void;

  // Projects
  saveProject(text: string, path: string | null): Promise<Result<{ path: string } | null>>;
  openProjectDialog(): Promise<Result<{ path: string; text: string } | null>>;
  openProjectPath(path: string): Promise<Result<{ path: string; text: string }>>;
  recentProjects(): Promise<Result<RecentProject[]>>;
  autosave(projectId: string, text: string, meta: AutosaveMeta): Promise<Result<void>>;
  clearAutosave(projectId: string): Promise<Result<void>>;
  listRecovery(): Promise<Result<RecoveryEntry[]>>;
  loadRecovery(projectId: string): Promise<Result<string>>;
  /** Tell main whether there are unsaved changes (for the close prompt). */
  setDirty(dirty: boolean, projectId: string | null): void;
  /** Ask what to do with unsaved changes before leaving the project. */
  askUnsaved(): Promise<'save' | 'discard' | 'cancel'>;
  /** Main asks the renderer to save before the window closes. */
  onSaveBeforeClose(cb: () => void): () => void;
  /** Close the window after a save-before-close (or a discard). */
  closeWindow(): void;

  /** Spike/dev only. */
  readFixture(name: string): Promise<Result<ArrayBuffer>>;
  writeAndProbe(name: string, data: ArrayBuffer): Promise<Result<ProbeResult & { path: string }>>;
  spikeDone(report: unknown): void;
}

export interface TranscodeJob {
  input: string;
  output: string;
  /** FFmpeg encoder names, e.g. libx265, libsvtav1, aac, libopus; videoEncoder 'none' makes an audio-only file (MP3). */
  videoEncoder: string;
  audioEncoder: string;
  videoBitrate: number;
  audioBitrate: number;
  durationUs: number;
}

export interface RecentProject { path: string; name: string; openedAt: string }
export interface AutosaveMeta { name: string; path: string | null }
export interface RecoveryEntry extends AutosaveMeta { projectId: string; savedAt: string }

export const IPC = {
  importDialog: 'media:import-dialog',
  importPaths: 'media:import-paths',
  registerAssets: 'media:register',
  requestMediaJob: 'media:request-job',
  mediaJobEvent: 'media:job-event',
  extractFrame: 'media:extract-frame',
  checkPaths: 'media:check-paths',
  importLut: 'lut:import',
  readLut: 'lut:read',
  importSubtitles: 'subtitles:import',
  saveSubtitles: 'subtitles:save',
  saveSticker: 'library:save-sticker',
  saveAnimatedSticker: 'library:save-animated-sticker',
  packs: 'packs:list',
  installPack: 'packs:install',
  removePack: 'packs:remove',
  addToLibrary: 'packs:add-file',
  saveToLibrary: 'packs:add-item',
  removeFromLibrary: 'packs:remove-item',
  readPackItem: 'packs:read-item',
  exportPack: 'packs:export',
  soundEffect: 'library:sound-effect',
  analyzeAudio: 'analysis:audio',
  detectScenes: 'analysis:scenes',
  models: 'ai:models',
  downloadModel: 'ai:download-model',
  cancelModel: 'ai:cancel-model',
  removeModel: 'ai:remove-model',
  modelStatus: 'ai:model-status',
  aiProgress: 'ai:progress',
  transcribe: 'ai:transcribe',
  translate: 'ai:translate',
  speak: 'ai:speak',
  findSubject: 'ai:find-subject',
  trackPoint: 'ai:track-point',
  syncAudio: 'ai:sync-audio',
  aiCapabilities: 'ai:capabilities',
  chooseExportPath: 'export:choose-path',
  exportOpen: 'export:open',
  exportWrite: 'export:write',
  exportClose: 'export:close',
  ffmpegEncoders: 'export:encoders',
  transcode: 'export:transcode',
  cancelTranscode: 'export:cancel-transcode',
  transcodeProgress: 'export:transcode-progress',
  tempPath: 'export:temp-path',
  showInFolder: 'shell:show-in-folder',
  saveProject: 'project:save',
  openProjectDialog: 'project:open-dialog',
  openProjectPath: 'project:open-path',
  recentProjects: 'project:recent',
  autosave: 'project:autosave',
  clearAutosave: 'project:clear-autosave',
  listRecovery: 'project:list-recovery',
  loadRecovery: 'project:load-recovery',
  setDirty: 'app:set-dirty',
  saveBeforeClose: 'app:save-before-close',
  closeWindow: 'app:close-window',
  askUnsaved: 'app:ask-unsaved',
  readFixture: 'dev:read-fixture',
  writeAndProbe: 'dev:write-and-probe',
  spikeDone: 'dev:spike-done',
} as const;

/** Custom scheme used to stream local media into the renderer with HTTP range support. */
export const MEDIA_SCHEME = 'ffmedia';
/** ffmedia://asset/<assetId>/original | /proxy  —  ffmedia://cache/<hash>/<file> */
/** Variants: original, proxy, reverse, or `fx-<processKey>` for a prepared (stabilised / matted) file. */
export const assetUrl = (assetId: string, variant: string = 'original') => `${MEDIA_SCHEME}://asset/${assetId}/${variant}`;
