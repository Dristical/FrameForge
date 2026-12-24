# Contributing to FrameForge

Thanks for helping. FrameForge is a GPL-3.0 video editor for Windows. Bug reports, fixes,
features, asset packs and documentation are all welcome.

By contributing, you agree that your contribution is licensed under the
[GNU GPL v3 or later](LICENSE), the same as the rest of the project.

## Ways to help

- **Report a bug** with the bug report form on the Issues page. Steps to reproduce and your
  Windows version and GPU help most.
- **Suggest a feature** with the feature request form. Check the
  [feature matrix](CAPCUT_FEATURE_MATRIX.md) first: it says what's planned and what's out of
  scope, and why.
- **Make an asset pack**: stickers, fonts, LUTs, sounds, text styles, looks or templates. See
  [docs/packs/PACK_FORMAT.md](docs/packs/PACK_FORMAT.md). Only share work you made or have the
  right to share, under a licence that allows redistribution.
- **Send a pull request** for a bug fix or a feature (read on).

## Build from source

You need Windows 10 or 11 (64-bit), [Node.js 24](https://nodejs.org/) and FFmpeg on your PATH
(for tests and development; the installer bundles its own). For example, from PowerShell:

```powershell
winget install Gyan.FFmpeg
```

Then, from the `app` folder:

```powershell
npm ci
npm run fixtures
npm run dev
```

`npm run fixtures` generates the synthetic test media once. `npm run dev` starts the app with hot
reload.

## Tests and checks

Run these from `app/` before sending a pull request:

| Check | Command |
|---|---|
| Type check | `npm run typecheck` |
| Lint (also enforces module boundaries) | `npm run lint` |
| Unit tests | `npm test` |
| End-to-end tests (builds the app first) | `npm run test:e2e` |

The end-to-end tests drive the real app with Playwright and save screenshots to
`tests/output/screens`. Look at the screenshots for any UI change. Tests for the AI tools run only
when `FRAMEFORGE_MODEL_DIR` points at downloaded models
(`node scripts/fetch-models.ts`, see `CLAUDE.md`). The rest always run. CI runs all of this on
Windows for every pull request.

## How the code is organised

Read [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md) first. The rules
that matter most:

- **Every change to a project is a command** in `app/src/core/commands.ts`, so that undo, redo,
  autosave and recovery keep working. UI code never edits project state directly.
- **Preview and export use the same rendering path.** Anything visual or audible goes through it.
  Never add a preview-only shortcut.
- **Time is stored in integer microseconds.** Use the helpers in `app/src/core/time.ts`.
- **Module boundaries:** `core` is pure TypeScript, `engine` has no React or Electron, and every
  IPC channel is declared in `src/shared/ipc.ts`. The linter enforces these.
- **Security settings stay strict:** context isolation, sandbox, no Node integration in the
  renderer, and a strict Content Security Policy.
- **UI:** use the design tokens in `src/ui/styles/tokens.css` (see
  [docs/design/design-system.md](docs/design/design-system.md)). Every control needs an
  accessible name and visible keyboard focus.

If you use Claude Code, the repository includes a skill with this knowledge plus recipes and known
pitfalls: [docs/dev/claude-code-skill.md](docs/dev/claude-code-skill.md).

## Pull requests

- Keep each pull request to one change, and explain what it does and why.
- Add or update tests: unit tests for commands and core logic, end-to-end tests for anything a
  user does.
- Update [CHANGELOG.md](CHANGELOG.md) (under Unreleased) for changes users will notice, and the
  feature matrix if a feature's status changes.
- **No unfinished controls.** A control that doesn't work yet is left out, or disabled with a
  tooltip saying when it will work.
- **Dependencies** must be maintained open source with a licence compatible with GPL-3.0. Add them
  to [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **No copyrighted media.** Test media is generated (`npm run fixtures`), and bundled content is
  made from scratch or properly licensed (fonts are OFL).

## Releases

Maintainers build releases with the workflow described in
[docs/dev/building-and-releasing.md](docs/dev/building-and-releasing.md).
