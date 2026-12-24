# FrameForge code map

All paths are under `app/`. Use this to jump to the right file instead of searching.

## `src/core` — pure model and logic (unit-tested, no DOM/React/Electron)

| File | What's in it |
|---|---|
| `model.ts` | Every type of the project: `Project`, `Track`, `Clip` (= `MediaClip` \| `TextClip` \| `CompoundClip`), `Asset`, `Transform`, effects, grade, masks, motion, markers. `isMedia`, `isCompound`. |
| `time.ts` | `Micros`, `Rational` fps, `frameToMicros`, `snapToFrame`, `formatTimecode`. |
| `history.ts` | `Command` interface, `execute`, `undo`, `redo`, `CommandError`, merge window for slider drags. |
| `commands.ts` | All edits (insert, move, trim, split, ripple, transitions, text, effects, grade, speed, keyframes, group/ungroup, LUTs…). `locate()` finds a clip on the main tracks. |
| `project.ts` | `createProject`, `PROJECT_SCHEMA_VERSION`. |
| `projectFile.ts` | `.ffproj` zod schema, `parseProject` / `serializeProject`, `migrate()` for old versions, integrity checks. |
| `renderPlan.ts` | `renderPlan(project, t)`: what is drawn at time t (media, text and solid layers with resolved transforms). The single source of truth for visuals. |
| `timeline.ts` | `projectDuration`, `findClip`, `audibleClips` (what is heard, with gain, fades, tempo). |
| `clipTime.ts` | Timeline time → source time (speed, curves, reverse, freeze). |
| `compound.ts` | Compound clips: `allClips`, `allMediaClips` (reach inside groups — use these when scanning "every clip"), `nestTransform`, `compoundAudio`. |
| `templates.ts` | Templates, placeholder slots, `fillSlot`, `BUILTIN_TEMPLATES`, `unfilledSlots`. |
| `text.ts` | Bundled fonts, pack fonts (`fontInfo`, `fontFamilyCss`), text presets, looks, transitions list. |
| `motion.ts` | Clip animation presets and stackable effects (shake, glitch…). |
| `color.ts` | Tone curves, wheels, LUT parsing (shared by preview and export). |
| `exportPresets.ts` | Export presets, codecs, bitrates, output sizes. |
| `scopes.ts` | Waveform, parade, vectorscope, histogram maths. |
| `subtitles.ts`, `autoCaptions.ts` | SRT/VTT, caption cue building from recognised words. |
| `beats.ts`, `scenes.ts`, `sync.ts`, `track.ts`, `reframe.ts` | Analysis maths for beat markers, scene cuts, audio sync, tracking, smart reframe. |
| `stickers.ts`, `sfx.ts` | Built-in original stickers and synthesised sound effects. |

## `src/engine` — decoding, compositing, audio, export (no React/Electron)

| File | What's in it |
|---|---|
| `previewEngine.ts` | The facade the UI uses (`getEngine()`): playback clock, seek, shuttle, frame cursors, `frameSettled`, `clipBox`. |
| `frameBuilder.ts` | `buildLayers(plan, …)`: render plan → compositor layers. Shared by preview and export. |
| `compositor.ts` | WebGL2 compositor and shaders (blend modes, masks, chroma, grade, LUT, packed-alpha unpack). |
| `exporter.ts` | `exportProject`, `renderStill`, `canEncodeDirectly`. Uses the same plan, layers and compositor. |
| `mediaSource.ts` | `ffmedia://` URLs, variants (`original`, `proxy`, `reverse`, `fx-<key>`), `isPacked`, image cache. |
| `videoCursor.ts` | Decoded-frame supplier per clip. |
| `audioEngine.ts`, `audioShared.ts` | Live audio playback, and the gain, fade and tempo rules shared with export. |
| `textRenderer.ts` | Canvas2D text rasteriser (cached). Call `fontsChanged()` after registering fonts. |
| `luts.ts` | Parsed LUT registry. |

## `src/main` — Electron main process

| File | What's in it |
|---|---|
| `index.ts` | Window, CSP, every `ipcMain.handle` (validates input, returns `ok()`/`fail()`). |
| `mediaService.ts` | Asset registry, `ffmedia://` protocol (`asset`, `cache`, `pack` hosts), thumbnails, waveforms, proxies, reversed and processed variants. |
| `mediaProbe.ts`, `probeInterpret.ts` | ffprobe → `Asset` (also detects `.ffalpha.mp4` packed stickers). |
| `ffmpeg.ts` | `runFfmpeg` with progress and cancel. |
| `exportFiles.ts` | Streaming export writes, FFmpeg transcode fallback (also MP3). |
| `projectFiles.ts` | Save/open, recent list, autosave and recovery. |
| `packStore.ts` | Asset-pack install, validate, remove, export; the user's `my-library` pack. |
| `aiService.ts`, `aiHost.ts`, `modelStore.ts`, `whisper.ts`, `analysis.ts` | Local AI and media analysis. |

## `src/shared` — types and pure code used by main and renderer

`ipc.ts` (every channel and the `FrameForgeApi` type), `packs.ts` (pack manifest schema),
`models.ts` (AI model registry), `audioFilters.ts`.

`src/preload/index.ts` exposes `window.frameforge`, and `api.d.ts` types it for the renderer.

## `src/ui` — React

| Path | What's in it |
|---|---|
| `App.tsx`, `main.tsx` | Root. `main.tsx` exposes `window.ffStores` for E2E tests (`Preview.tsx` sets `window.ffEngine`). |
| `screens/StartScreen.tsx` | Formats, frame rate, templates, recent projects, recovery. |
| `editor/Editor.tsx` | Layout and global keyboard shortcuts (`handleShortcut`). |
| `editor/Timeline.tsx`, `timelineActions.ts` | Timeline view, drag/trim and actions (split, delete, paste, group…). |
| `editor/Preview.tsx`, `Scopes.tsx` | Preview canvas and controls, scopes overlay. |
| `editor/Inspector.tsx`, `editor/inspector/*` | Clip, text, caption, compound, transition and marker settings. |
| `editor/Library.tsx`, `LibraryPanels.tsx`, `MediaLibrary.tsx`, `PacksPanel.tsx`, `AiPanel.tsx` | Library tabs. |
| `editor/libraryItems.ts`, `lottieSticker.ts`, `captions.ts`, `ai.ts` | Library actions, Lottie rendering, caption and AI flows. |
| `state/editorStore.ts` | `useEditor`: doc, history, `dispatch`, selection, playhead, range. |
| `state/mediaStore.ts`, `packStore.ts`, `aiStore.ts`, `toastStore.ts`, `engineRef.ts` | Runtime media state, packs and fonts, AI jobs, toasts, engine handle. |
| `media/importer.ts`, `media/luts.ts` | Import, preparing variants, `variantFor`, LUT loading. |
| `export/ExportDialog.tsx`, `export/exportJob.ts` | Export UI and pipeline choice (direct WebCodecs or FFmpeg fallback). |
| `project/projectIO.ts` | Save, open, recover. |
| `components/*` | `Button`/`IconButton`, `Panel`, `NameForm`, `Splitter`, `Toasts`, `EmptyState`. |
| `styles/tokens.css` | Design tokens: colour, spacing, radius, type, motion. |

## Tests and scripts

- `tests/unit/*.test.ts`: vitest. `helpers.ts` provides `doc()`, `asset(id, kind, seconds)` and `S` (1 s in µs).
- `tests/e2e/*.spec.ts`: Playwright + Electron. `helpers.ts` provides `launch`, `mockOpenDialog`,
  `mockSaveDialog`, `inspectorTab`, `seek`, `previewBrightness`, `expectGolden`.
- `tests/fixtures/generated/`: synthetic media from `npm run fixtures`.
- `scripts/make-fixtures.mjs`, `scripts/fetch-models.ts`, `scripts/build-pack.ts`.
- Release: `electron-builder.yml`, `scripts/fetch-ffmpeg.ts` (+ `ffmpeg-build.json` pin), `make-icon.ts`,
  `collect-licenses.ts`, `test-installer.ts`, `release-notes.ts`; `.github/workflows/release.yml`.
  How they fit together: `docs/dev/building-and-releasing.md`. Set `FRAMEFORGE_APP_EXE` to run E2E
  specs against an installed build (`launch()` in `tests/e2e/helpers.ts`).
