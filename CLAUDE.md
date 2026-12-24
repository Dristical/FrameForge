# FrameForge — Project Rules

FrameForge is a GPL-3.0 Windows video editor for short-form creators (Electron + TypeScript + React,
WebCodecs/WebGL2 engine, FFmpeg fallback). Architecture: `docs/architecture/ARCHITECTURE.md`.
Scope contract: `docs/research/market-analysis.md` §6. Design system: `docs/design/design-system.md`.

## Non-negotiables
- **No fake functionality.** A control that does not work yet is either absent or `disabled` with a
  title saying when it becomes available. Marketing/docs only describe features that pass tests.
- **Preview = export.** Anything visual must render through the shared engine path used by export.
  Never add a preview-only rendering shortcut.
- **Every document mutation is a command** in `app/src/core` (undoable, unit-tested). UI never
  mutates project state directly.
- **Time is integer microseconds** (`core/time.ts`). Snap to frames with the helpers; never use
  float seconds in the model.
- Don't rewrite working code without a reason stated in the change. Don't publish, push, or create
  accounts without the owner's approval.

## Module boundaries (enforced by `app/.oxlintrc.json`)
- `src/core` — pure TS. No React, Electron, DOM-only APIs, or engine/ui imports.
- `src/engine` — decoding, compositing, audio, export. May import `core`; never React or Electron.
- `src/ui` — React. Talks to core via commands, to engine via its facade, to main via `window.frameforge`.
- `src/main` — Electron main process. All IPC channels are declared in `src/shared/ipc.ts` only;
  handlers validate inputs and return `Result<T>`.
- Security: `contextIsolation`, `sandbox`, no `nodeIntegration`, strict CSP. Never loosen these.

## Styling
- Use tokens from `src/ui/styles/tokens.css`; no raw hex/px values for colour, spacing, radius or
  motion in components. CSS Modules per component.
- Gold (`--ff-heat`) means "active / primary / now". Don't use it decoratively.
- Every interactive element needs an accessible name and visible keyboard focus; respect reduced motion.

## Commands (run from `app/`)
| Task | Command |
|---|---|
| Dev app with HMR | `npm run dev` |
| Typecheck / lint / unit | `npm run typecheck` · `npm run lint` · `npm test` |
| E2E (builds first; needs `npm run fixtures` once; screenshots in `tests/output/screens`) | `npm run test:e2e` |
| Generate test media (needs FFmpeg on PATH) | `npm run fixtures` |
| Engine capability spike | `npm run spike` |
| Download AI models for dev/tests (outside the repo) | `FRAMEFORGE_MODEL_DIR=D:/frameforge-cache/models node scripts/fetch-models.ts` |
| Build an asset pack from a folder (format: `docs/packs/PACK_FORMAT.md`) | `node scripts/build-pack.ts <folder> [out.ffpack]` |
| Build the Windows installer (downloads the pinned FFmpeg once) | `npm run dist` |
| Install it silently, run E2E against the installed app, uninstall | `node scripts/test-installer.ts` |

AI E2E tests run only when `FRAMEFORGE_MODEL_DIR` points at downloaded models; the rest always run.

Before calling work done: typecheck, lint, unit and E2E all pass, and UI changes have been looked at
in a screenshot.

## Workflow
- Read the relevant skill first: `.claude/skills/frameforge-development/SKILL.md` (install and
  upkeep: `docs/dev/claude-code-skill.md`).
- Work phase by phase (plan in ARCHITECTURE.md §6). Keep progress reports short.
- Test fixtures are generated synthetically; never commit copyrighted media or large binaries.
- Update `CHANGELOG.md` (Unreleased) for user-visible changes. Releases: `docs/dev/building-and-releasing.md`.
