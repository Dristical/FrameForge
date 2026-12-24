---
name: frameforge-development
description: How to build, fix and verify features in the FrameForge video editor repo (Electron + React + TypeScript, WebCodecs/WebGL2 engine, FFmpeg). Use this whenever you work in this repository — adding or changing an editing feature, a clip property, a command, an IPC channel, a library item or asset-pack type, an export option, an AI tool, a UI panel; debugging preview/export mismatches, failing unit or Playwright E2E tests, flaky timeline drags; or preparing a phase for sign-off. Use it even for "small" changes here, because the repo has strict rules (commands for every mutation, preview = export, integer microseconds, module boundaries, design tokens) that are easy to break silently.
---

# FrameForge development

FrameForge is a GPL-3.0 Windows video editor for short-form creators. The rules in `CLAUDE.md` are
the contract. This skill is the working knowledge behind them: where things live, the order to
build in, and the traps that have already cost time.

Read `CLAUDE.md` first if it isn't already in context. Then pick the section below that matches
the task.

## The four rules that shape every change

1. **Every document change is a command** (`app/src/core/commands.ts`, `Command` in
   `core/history.ts`). Undo, redo, autosave and crash recovery all hang off the command history. A
   React component that edits `doc.project` directly would work once and then corrupt undo. UI
   calls `useEditor.getState().dispatch(cmd)`. A command validates by throwing `CommandError`
   with a sentence the user will read as a toast.
2. **Preview = export.** Both run `renderPlan()` (core) → `buildLayers()` (engine/frameBuilder)
   → `Compositor`. Audio uses `audibleClips()` (core/timeline) in both the live `AudioEngine` and
   the exporter. If you add something visual or audible, add it to that shared path. Never draw it
   only in a preview overlay, or the export will silently lack it. A processed variant (reversed,
   stabilised, cut-out) is prepared once as a file and read by both sides.
3. **Time is integer microseconds** (`Micros`, `core/time.ts`). Snap with `snapToFrame` and
   `frameToMicros`. Floats in seconds belong only at the edges: WebCodecs timestamps, FFmpeg
   arguments and display strings.
4. **Module boundaries are enforced by oxlint** (`app/.oxlintrc.json`): `core` is pure TS (no
   React, DOM, Electron or engine); `engine` never imports React or Electron; `main` owns the file
   system and FFmpeg; every IPC channel is declared in `src/shared/ipc.ts`, exposed in
   `src/preload/index.ts`, and handled in `src/main/index.ts` with input validation and a
   `Result<T>` return. Don't loosen Electron security (sandbox, contextIsolation, CSP) to make
   something work. Find a design that fits inside it. The Lottie renderer, for example, uses the
   no-`eval` build.

## Building a feature: the order that works

Work from the model outward. Each layer is testable before the next exists.

1. **Model** — add fields in `core/model.ts`. If saved projects change shape, bump
   `PROJECT_SCHEMA_VERSION` (`core/project.ts`), extend the zod schema in `core/projectFile.ts`,
   and add a step to its `migrate()` so old files still open.
2. **Command(s)** in `core/commands.ts`, plus unit tests in `app/tests/unit/` using the helpers
   in `tests/unit/helpers.ts` (`doc()`, `asset()`, `S`). Test the refusal paths too.
3. **Render / audio path** — `core/renderPlan.ts` (layers), `core/timeline.ts` (audio), then the
   engine if a new layer kind or shader is needed. Unit-test the plan; it's pure.
4. **Main-process work** (files, FFmpeg, models): a function in `src/main/…`, a channel in
   `shared/ipc.ts`, preload, handler. Validate every argument in the handler.
5. **UI** — React under `src/ui`, CSS Modules with tokens from `src/ui/styles/tokens.css`. Every
   control gets an accessible name, visible focus and keyboard reachability. Gold (`--ff-heat`)
   means active, primary or now, never decoration.
6. **E2E** — a Playwright spec in `app/tests/e2e/` that drives the real UI and checks the result
   in the project state *and* in the output (ffprobe the export, sample preview pixels).
7. **Look at the screenshots** the spec saves in `tests/output/screens`. Several real bugs (black
   Lottie fills, packed-alpha filmstrips, hidden headings) were caught only by looking.
8. **Docs** — `CHANGELOG.md` (Unreleased), `CAPCUT_FEATURE_MATRIX.md` status and notes, and
   `docs/architecture/ARCHITECTURE.md` if the design changed. Describe only what passed tests.

For concrete step-by-step recipes (new command, new clip property, new IPC channel, new library
or pack item type, new E2E spec, schema migration), read `references/recipes.md`.

For where things live, read `references/code-map.md` before searching blindly.

## Debugging

Start from the symptom's layer:

- **Wrong pixels in preview *and* export** → the render plan or compositor. Reproduce with a unit
  test on `renderPlan()` first.
- **Preview right, export wrong (or the reverse)** → something skipped the shared path: a variant
  chosen differently (`variantFor` vs `exportVariant`), a LUT or font not loaded before export
  (`ensureLuts`, `packsReady`), or a preview-only shortcut. Fix the path, don't patch one side.
- **Edit does nothing or undo is broken** → the UI changed state outside a command, or the
  command's `apply` threw. Check the toast and the console.
- **E2E failure** → read the error context file Playwright prints, then the screenshot. Before
  calling something flaky, rerun the spec alone a few times. Serial specs (`describe.configure
  ({ mode: 'serial' })`) can't be run with `-g` alone, because earlier tests build their state.

`references/pitfalls.md` lists traps already hit in this repo, with fixes. Check it when something
behaves impossibly.

## Definition of done (from CLAUDE.md, with the commands)

Run from `app/`:

```
npm run typecheck
npm run lint            # exit code 0 means clean; oxlint prints little
npm test                # vitest
npm run test:e2e        # builds first; AI tests need FRAMEFORGE_MODEL_DIR
```

With AI models: `FRAMEFORGE_MODEL_DIR="D:/frameforge-cache/models" npm run test:e2e`.
To iterate on one spec: `npm run build && npx playwright test tests/e2e/<spec>.ts --reporter=line`.

Then look at the new screenshots, update the docs above, and report honestly. Say which tests
ran, what failed and why. Report what wasn't covered as not verified. A control that doesn't work
yet is absent or `disabled` with a title saying when it will work.

## Working with the owner

- The owner starts each phase ("Start Phase N"). The plan and per-feature status are in
  `CAPCUT_FEATURE_MATRIX.md` (roadmap at the end) and `ARCHITECTURE.md` §6.
- Don't commit, push, publish or create accounts unless asked. Ask only when a decision is
  genuinely theirs, such as adding a dependency or downloading large files.
- New dependencies must be reliable open source with a licence compatible with GPL-3.0. Record
  them in `THIRD_PARTY_NOTICES.md`.
- FrameForge is Windows desktop only. No CapCut code, branding or assets. Bundled content
  (stickers, LUTs, sounds, templates) is made from scratch, and fonts are OFL. Test media is
  generated (`npm run fixtures`), never copied in.
- Keep progress reports short.
