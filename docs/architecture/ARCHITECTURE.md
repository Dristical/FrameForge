# FrameForge — Architecture & Development Plan (Phase 1)

_Status: proposal, awaiting approval. Last updated 2026-12-23._

## 1. Technology decision

### Chosen stack

| Layer | Choice | Licence | Why |
|---|---|---|---|
| Desktop shell | **Electron** (pinned Chromium) | MIT | Same Chromium on every user's PC → identical codec/GPU behaviour, which our "preview = export" promise depends on |
| Language | **TypeScript** (strict) everywhere | — | One language across UI, engine and main process; biggest contributor pool |
| Build | **electron-vite** + **Vite** | MIT | Fast HMR for renderer, bundled main/preload |
| UI | **React 19** + CSS Modules with design tokens | MIT | Mature, well-known; no UI kit lock-in so the design system is ours |
| State | **Zustand** + **Immer** patches | MIT | Immer patches give us undo/redo for free and cheap autosave diffs |
| Demux / mux | **Mediabunny** | MPL-2.0 | Pure TS, zero deps, MP4/WebM/MOV read & write; the successor to mp4-muxer |
| Decode / encode | **WebCodecs** (hardware-accelerated) | — | GPU decode of H.264/VP9/AV1 (HEVC where the GPU supports it), hardware encode |
| Compositor | **WebGL2** (own small renderer) | — | Layers, transforms, shaders for effects & transitions; runs in preview and export |
| Audio | **Web Audio** (live) / **OfflineAudioContext** (export) | — | Sample-accurate mix with gain automation |
| Heavy lifting | **FFmpeg / ffprobe** binaries (child process) | LGPL or GPL build | Probe any file, transcode unsupported codecs, build proxies, fallback encoder |
| Speech-to-text (v0.2) | **whisper.cpp** CLI | MIT | Local, private auto-captions |
| Tests | **Vitest** (unit), **Playwright for Electron** (E2E) | MIT / Apache-2.0 | Real workflow tests incl. exporting and probing the output |
| Packaging | **electron-builder** → per-user NSIS installer (a portable zip may follow) | MIT | GitHub Releases friendly, later auto-update |

### Alternatives considered

- **Qt/C++ + MLT** (Shotcut, Kdenlive): proven, but it is exactly what existing editors
  are; slow UI iteration and a small contributor pool. No differentiation.
- **Tauri + Rust**: smaller installer, but it uses the system WebView2 whose version and
  codec behaviour differ per machine. That breaks deterministic export. Rust-native
  decoding (ffmpeg-next + wgpu) would triple engine effort.
- **FFmpeg filter-graph preview** (render preview by asking FFmpeg): high latency, no
  interactive scrubbing, preview/export drift.

**Trade-off accepted:** installer ≈ 240 MB (Electron + an FFmpeg build that includes whisper.cpp,
about 235 MB unpacked). Acceptable for a video editor; documented in the README.

## 2. Architecture overview

```
┌──────────────────────── Electron main process (Node) ────────────────────────┐
│ ProjectService  (open/save .ffproj, atomic writes, autosave journal, recovery) │
│ MediaService    (ffprobe, proxy + thumbnail + waveform jobs, job queue)        │
│ ExportService   (output file streams, FFmpeg fallback encoder, mux finalise)   │
│ AiService       (model store, whisper filter, aiHost utility process)          │
└─────────────────────────▲──────────── typed IPC (preload, contextIsolation) ───┘
                          │
┌──────────────────────── Renderer (Chromium) ─────────────────────────────────┐
│  UI (React)  ──commands──▶  core/ (pure TS, no DOM)                           │
│   panels, timeline,          project model, commands, undo/redo, time math,  │
│   inspector, design system   keyframe interpolation, schema + migrations      │
│        │                              │ read-only snapshot                    │
│        ▼                              ▼                                       │
│  engine/  ── Timeline Evaluator: "what is visible/audible at time t?"         │
│     ├─ DecoderPool (Worker per asset: Mediabunny demux → VideoDecoder, cache) │
│     ├─ Compositor (WebGL2: layers, transforms, effect & transition shaders)   │
│     ├─ TextRenderer (Canvas2D → texture, animated text/captions)              │
│     ├─ AudioMixer (Web Audio graph / OfflineAudioContext)                      │
│     ├─ PlaybackController (AudioContext clock drives frames)                  │
│     └─ Exporter (frame stepper → same Compositor → VideoEncoder → Mediabunny) │
└───────────────────────────────────────────────────────────────────────────────┘
```

### Module rules (enforced by ESLint import boundaries)

- `core/` imports nothing from `engine/`, `ui/` or Electron. 100% unit-testable in Node.
- `engine/` imports `core/` types only; never React.
- `ui/` talks to `core/` through commands and to `engine/` through a small facade.
- `main/` never imports renderer code; all cross-process calls go through one typed IPC
  contract file (`shared/ipc.ts`).

### Repository layout (created in Phase 2)

```
frameforge/
  app/                     # the Electron application
    src/main/              # main process services
    src/preload/           # IPC bridge
    src/shared/            # IPC contract, shared types
    src/core/              # project model, commands, undo, time, keyframes
    src/engine/            # decoding, compositor, audio, export
    src/ui/                # React app, design-system components, panels
    tests/                 # unit (vitest) + e2e (playwright) + fixtures
  brand/                   # logo, icons, colours, social assets (SVG sources + PNG exports)
  docs/                    # research, architecture, user & developer guides
  marketing/               # video scripts, video projects, social, reddit, calendar
  .claude/skills/frameforge-development/SKILL.md
  .github/                 # workflows, issue templates
  CLAUDE.md  README.md  LICENSE  CONTRIBUTING.md  CODE_OF_CONDUCT.md  CHANGELOG.md
```

## 3. Key design decisions

### 3.1 Project model (`core/`)

```ts
Project { id, version, name, settings: { width, height, fps: Rational, sampleRate, background },
          assets: Record<AssetId, Asset>, tracks: Track[], markers: Marker[] }
Asset   { id, kind: 'video'|'audio'|'image', path, hash, probe: {duration, fps, w, h, codecs,
          hasAudio, rotation}, proxyPath?, waveformPath?, thumbsPath? }
Track   { id, kind: 'video'|'audio'|'text', name, muted, locked, hidden, clips: Clip[] }
Clip    { id, assetId?, start, inPoint, duration, speed, transform: AnimatedTransform,
          effects: Effect[], transitionIn?: Transition, audio?: {gain: Animated<number>, fadeIn, fadeOut},
          text?: TextSpec }
Animated<T> { value: T, keyframes?: { t, value, easing }[] }
```

- **Time** is stored as integer **microseconds** and snapped to the project frame grid on
  every edit, avoiding float drift. Display converts to timecode.
- **Every mutation is a Command** (`SplitClip`, `TrimClip`, `MoveClip`, `SetKeyframe`, …)
  applied with Immer; the produced patches/inverse patches are the undo stack. Commands
  are pure and unit-tested; drags coalesce into one undo step.
- **File format** `.ffproj` = versioned JSON validated with **Zod**, with migrations
  between versions. Media is referenced by absolute path plus a content hash so missing
  files can be relinked automatically when moved.

### 3.2 Preview pipeline

1. `PlaybackController` uses `AudioContext.currentTime` as the master clock → audio/video
   stay in sync.
2. `TimelineEvaluator(t)` returns the ordered list of active layers with resolved
   (interpolated) transforms, effects and transition progress — pure function, tested.
3. A `VideoCursor` per visible clip demuxes with Mediabunny (streamed over the range-capable
   `ffmedia://` protocol) and decodes with `VideoDecoder`. Sequential playback reuses one decode
   iterator; jumps restart it at the nearest keyframe; the latest scrub request always wins.
   Frames are always `close()`d. _Implemented on the renderer thread in Phase 3 (WebCodecs already
   decodes off-thread). Moving demuxing into workers is deferred until profiling shows
   main-thread stalls: Phase 5 measured 4K60 export at about real time with demuxing on the main thread._
4. `Compositor` uploads frames as textures and draws layers with shaders into the preview
   canvas. Text layers are rasterised by `TextRenderer` and cached until they change.
5. **Proxies:** on import, files that are heavy (≥ 1440p, HEVC, high-bitrate, long-GOP)
   or that WebCodecs cannot decode get a 720p short-GOP H.264 proxy built by FFmpeg in the
   background. Preview uses proxies; export always uses originals.
6. Variable-frame-rate phone footage is handled by timestamp-based frame lookup, never
   by frame counting.
7. **Per-layer shader (Phase 6):** crop → chroma key (CbCr distance, spill) → grade (exposure,
   brightness/contrast, highlights/shadows, lift/gamma/gain wheels, saturation, temperature/tint,
   HSL ranges, curves from a 256×1 texture, 3D LUT as an RGB16F texture) → vignette → mask (signed
   distance, feather) → opacity → blend mode (the framebuffer so far is copied into a texture and
   blended in the shader). Edges are anti-aliased in the shader, so MSAA is off and every machine
   renders the same.
8. **Reversed clips:** main builds a reversed copy with FFmpeg in 4 s segments (bounded memory); frame
   *k* of it is frame *N−1−k* of the original. Until it exists the preview decodes the original at
   the mirrored time; export waits for it. Reversed and sped-up audio is a prepared WAV.
9. **Speed curves:** clip time maps to source time through the integral of a piecewise-linear speed
   curve (`core/clipTime.ts`), used by preview, export, trimming and splitting alike.
10. **Stylised effects (Phase 7):** a clip's pixel effects (RGB split, glitch, VHS, grain, bars,
   light leak, flare, flash) run first, as full-screen passes that ping-pong between two textures at
   the source size; the per-layer shader then grades the result. Shake and zoom pulse change the
   transform instead (`core/motion.ts`), like the animation presets.
11. **Motion blur:** the plan evaluates a layer at the edges of the shutter; if it moved, it carries
   3–12 sampled poses and the compositor accumulates them additively into an RGBA16F target (when
   the GPU supports float targets), then draws the average.
12. **Caption tracks:** text clips on a track of kind `caption`, styled by the track, drawn above all
   video tracks. Circle transitions use a canvas-space reveal radius in the layer shader.
13. **Processed audio:** noise reduction, voice effects, speed and reverse are one FFmpeg filter chain
   (`shared/audioFilters.ts`) that main renders to a WAV per treatment; preview and export both play it.

### 3.3 Export pipeline

Deterministic, frame-by-frame, using the **same** evaluator and compositor as preview
(`engine/exporter.ts`, orchestrated by `ui/export/exportJob.ts`):

1. Step `t` across the range at the export fps; `renderPlan` → `buildLayers` → `Compositor`
   render each frame into an `OffscreenCanvas`. Video is read frame-exactly with a sequential
   reader per visible clip, from the originals (the proxy only if the original can't be decoded).
2. Encode through Mediabunny's `CanvasSource` (WebCodecs `VideoEncoder`; bitrate from the
   quality preset). Mediabunny applies back-pressure, so memory stays flat.
3. Mix audio with `OfflineAudioContext` in 4 s chunks, interleaved with video. File selection
   (tempo-stretched audio for speed changes) and fade automation come from `engine/audioShared.ts`,
   which live playback also uses.
4. Mux with Mediabunny (`StreamTarget`, 8 MB chunks) and stream the chunks to `<file>.part` in
   the main process, then rename the file on success. Nothing buffers the whole file.
5. **Fallback path:** if WebCodecs can't encode the chosen codec on this machine, render a
   maximum-quality H.264 intermediate the same way, then let FFmpeg re-encode it to the target
   codec (libx265, libvpx-vp9, libsvtav1/libaom-av1; AAC/Opus). The dialog says beforehand which
   path will be used, or that the codec isn't available.
6. Verification: E2E tests ffprobe every export and compare exported frames with the preview.
   Showing an in-app ffprobe summary after each export is not implemented yet.

### 3.3a Local AI (Phase 8)

- **Model store** (`main/modelStore.ts`, registry in `shared/models.ts`): every model is pinned to a
  Hugging Face revision; large files carry a SHA-256 that is checked before a download is accepted.
  Models live in `userData/models` (or `FRAMEFORGE_MODEL_DIR`) and are fetched only from the AI tab.
- **Speech recognition** runs inside FFmpeg's `whisper` filter (whisper.cpp) with word-level output;
  `core/autoCaptions.ts` groups words into caption cues that keep per-word times for the highlight.
- **aiHost** (`main/aiHost.ts`) is an Electron utility process (no renderer access) running
  onnxruntime-node and transformers.js: Kokoro TTS, OPUS-MT translation, MODNet matting, YuNet face
  finding, the point tracker and audio sync. It is started on demand and exits after 2 idle minutes.
- **Processed video variants**: stabilisation and background removal are prepared once per asset and
  setting (`process-<key>.mp4` in the media cache). A matte is stored *packed* (colour left, alpha
  right) in an ordinary H.264 file; the compositor unpacks it in a shader. Preview and export read
  the same variant through `VariantResolver`, so preview = export holds.
- Tracking and reframing only write ordinary transform keyframes through commands, so the result is
  editable and undoable like any other animation.

### 3.3b Library and extensibility (Phase 9)

- **Asset packs** (`shared/packs.ts` schema, `main/packStore.ts`): a `.ffpack` is a zip with a
  `pack.json` manifest. Installing validates everything before writing: safe relative paths only,
  allowed file types, size and count limits, valid Lottie JSON. Files are unpacked with fflate into
  a staging folder, then renamed into `userData/packs/<id>`. Packs hold data only, never code. The
  user's own library is the editable pack `my-library`. The renderer sees pack files only through
  `ffmedia://pack/...`, which is confined to the packs folder. Format guide: `docs/packs/PACK_FORMAT.md`.
- **Pack fonts** are registered with `FontFace` under a family derived from `pack:<pack>/<item>`;
  the text rasteriser used by preview and export reads the same family.
- **Lottie stickers** are drawn once with lottie-web's canvas build without expressions (no `eval`,
  so the CSP stays strict). Each frame is packed colour-left/alpha-right into an H.264 MP4
  (`*.ffalpha.mp4`), which imports as an asset with `alpha: 'packed'` and goes through the same unpack
  shader as Phase 8 mattes.
- **Compound clips**: `Project.compounds` holds groups of tracks; a `compound` clip points at one.
  The render plan and audio mixer expand a compound clip into its inner clips (layer ids
  `<compoundClip>/<inner>`), composing the group's transform exactly, so there is no off-screen pass
  and preview = export still holds. Ungroup bakes position, scale, opacity and volume into the clips.
- **Templates** are projects whose media assets are `placeholder` slots. An empty slot renders as a
  labelled card; `fillSlot` swaps real media in everywhere the slot is used; export refuses while a
  slot is empty.
- **Scopes** (`core/scopes.ts`) compute waveform, parade, vectorscope and histogram from the
  compositor's output canvas, which is the frame export encodes.

### 3.4 Reliability

- **Autosave:** every 30 s and on idle after edits, write to `*.ffproj.autosave` via
  temp-file + atomic rename. Clean shutdown removes it; on next launch an autosave newer
  than the project triggers a "Recover unsaved changes?" dialog.
- **Crash isolation:** decoders run in workers; a decoder crash shows a placeholder frame
  and restarts that worker instead of killing the app.
- **Errors:** every IPC call returns `Result<T, AppError>` with a user-readable message.
- **Logging:** rotating log file in `%APPDATA%/FrameForge/logs`, linked from Help menu for
  bug reports. No telemetry.

### 3.5 Security

`contextIsolation: true`, `nodeIntegration: false`, sandboxed renderer, a minimal
whitelisted preload API, strict CSP, no remote content loaded in the app window.

## 4. Testing strategy

| Level | What | Tool |
|---|---|---|
| Unit | Commands, undo/redo, time snapping, keyframe easing, evaluator, schema migrations | Vitest |
| Engine | Golden-frame tests: render fixture projects, compare against reference PNGs with tolerance | Vitest in Electron / Playwright |
| E2E workflows | Import fixture video → place on timeline → split → trim → add text + transition → export → ffprobe asserts duration/resolution/audio stream; also autosave-recovery test | Playwright for Electron |
| Manual | Release checklist on a clean Windows VM (install, first-run, export 3 presets) | `docs/testing/release-checklist.md` |

Test fixtures are generated by FFmpeg scripts (test patterns, tones, VFR clip) so the repo
carries no large binaries and no copyrighted media.

CI (GitHub Actions, `windows-latest`): lint, typecheck, unit, E2E, then build installer;
on tag `v*` build the installer, install it and run E2E against the installed app, then attach it
to a draft GitHub Release (`.github/workflows/release.yml`, `docs/dev/building-and-releasing.md`).

## 5. Licence recommendation

**GPL-3.0-or-later** for the application.

- Lets us bundle a full FFmpeg build (including libx264, which is GPL) for the software
  encoder fallback — important for PCs without hardware encoders.
- Prevents a closed-source company from repackaging FrameForge as a paid product, which
  matters for a project positioned on trust.
- Matches the norm for OSS editors (Shotcut, Kdenlive, OpenShot), so contributors
  understand it.
- All chosen dependencies (MIT, Apache-2.0, MPL-2.0, LGPL) are GPL-3.0 compatible.

The Claude Code skill and docs can be **MIT / CC-BY-4.0** separately so people can reuse
them freely. Alternative if you prefer maximum adoption: MIT app + LGPL FFmpeg build
(loses libx264 fallback; relies on hardware encoders + OpenH264).

## 6. Development plan

Each phase ends only when its acceptance criteria pass in automated tests or a documented
manual check.

| Phase | Deliverable | Acceptance criteria |
|---|---|---|
| **2. Foundation** | Repo scaffold, CLAUDE.md, design tokens & components, app shell with panels (Media / Preview / Inspector / Timeline), format-picker start screen. **Technical spike first:** decode an H.264 + HEVC file with WebCodecs in Electron, encode 5 s of H.264 + AAC, mux with Mediabunny, ffprobe it | Spike passes on this PC; app launches; CI green |
| **3. Media & core editing** | Import (drag-drop, dialog), ffprobe, thumbnails, waveforms, proxies; project model + commands + undo/redo; preview playback of a single track | Import 4 fixture types; play/scrub in sync; unit tests for all commands |
| **4. Timeline & creative** | Multi-track timeline (move/trim/split/ripple/snap/zoom), transforms + keyframes, text layers + animations, transitions, effects, audio gain/fades | E2E: build a 3-clip edit with text + transition entirely via UI; golden frames match |
| **5. Export & reliability** | Export pipeline + fallback, presets, progress/cancel, autosave + recovery, performance pass (1080p 30 fps preview with 3 layers on mid-range GPU) | E2E export verified by ffprobe; kill-process recovery test; memory stable over 10-min playback |
| **6. Claude Code skill** | `.claude/skills/frameforge-development/` with workflows, checklists, references; tested on real tasks in this repo | Skill used for at least two real feature/debug tasks; install guide written |
| **7. Docs & release** | README, user guide, dev docs, CONTRIBUTING, templates, CI release workflow, v0.1.0 installer | Fresh-VM install + export works; draft release built by CI |
| **8. Brand & videos** | Logo/icon/profile/banner/social preview; three scripts with shot lists; Remotion (or similar) video projects using real screen recordings | Assets render at all sizes; videos assemble once your narration is supplied |
| **9. Launch kit** | Social bios, titles, hashtags, Reddit posts (rules checked), 2-week calendar | Every claim matches shipped v0.1 features |

**Status (December 2026):** Phases 1–7 done. The owner then added a feature-parity goal with CapCut,
including its paid features, and decided **parity first, then launch**: Phase 5 (core complete,
including export), then advanced editing and colour, text/audio/effects, a local AI pack, and
library/extensibility, all *before* the launch track above (skill, docs and release, brand and
videos, launch kit), which becomes Phases 10–13. Phase 10 (the Claude Code skill, guide in
[`docs/dev/claude-code-skill.md`](../dev/claude-code-skill.md)) and Phase 11 (docs, the Windows installer
and the release workflow, see [`docs/dev/building-and-releasing.md`](../dev/building-and-releasing.md)) are done. The authoritative order and per-feature status are in
[`CAPCUT_FEATURE_MATRIX.md`](../../CAPCUT_FEATURE_MATRIX.md).

Auto-captions (whisper.cpp) ship in the local AI phase (8), before launch, so launch content may
show them once they pass their tests.

## 7. Top technical risks

| Risk | Impact | Mitigation |
|---|---|---|
| HEVC footage decode depends on GPU support | Some clips won't preview | Automatic proxy transcode via FFmpeg on import |
| WebCodecs AAC encode availability on some systems | Export audio fails | FFmpeg fallback encoder path, detected at startup |
| VideoFrame memory leaks / GPU memory pressure | Stutter, crashes | Strict frame ownership, bounded caches, leak tests |
| Scrubbing long-GOP footage is slow | Poor feel | Proxies + thumbnail strip + keyframe-first seeking |
| Unsigned installer triggers SmartScreen warning | Install friction | Document clearly; apply for free OSS code signing (e.g. SignPath Foundation) after launch |
| Scope creep | Never ships | MoSCoW list in `docs/research/market-analysis.md` is the contract |
