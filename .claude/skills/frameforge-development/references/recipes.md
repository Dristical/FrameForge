# Recipes

Step-by-step patterns that match how the existing code is written. Paths are under `app/`.

## Contents
1. A new command
2. A new clip property that renders (preview = export)
3. A saved-project shape change (schema migration)
4. A new IPC channel
5. A new library item, or a new asset-pack item type
6. A prepared media variant (FFmpeg once, read by preview and export)
7. A keyboard shortcut
8. A new E2E spec
9. A new dependency

---

## 1. A new command

```ts
// src/core/commands.ts
export const setThing = (clipId: string, value: number): Command => ({
  label: 'Change thing',                 // shown in undo tooltips
  mergeKey: `thing:${clipId}`,           // optional: slider drags merge into one undo step
  apply(p) {
    const { clip } = locate(p, clipId);  // throws CommandError if the clip isn't on a main track
    if (!isMedia(clip)) throw new CommandError('Select a video or image clip');
    clip.thing = Math.min(1, Math.max(0, value));
  },
});
```

- `apply` mutates an Immer draft. Throw `CommandError` with a user-readable sentence to refuse.
  Nothing changes and the UI shows it as a toast.
- Snap any time you store: `snap(p, us)` or `snapToFrame(us, p.settings.fps)`.
- If the command scans "every clip", decide whether clips inside compound clips count. Use
  `allClips` / `allMediaClips` from `core/compound.ts` (as `removeAsset` and `removeLut` do).
- Unit test it (`tests/unit/phaseN.test.ts` or a new file):

```ts
const s = run(doc(), addAssets([asset('a', 'video', 4)]), insertClip('a', { clipId: 'A' }), setThing('A', 0.5));
expect(clip(s, 'A').thing).toBe(0.5);
expect(() => run(s, setThing('missing', 1))).toThrow(/…/);
```

- Ids for new things are passed in (`{ clipId }`, `{ trackIds }`) so the command is deterministic
  on redo. The UI generates them (`newClipIds` in `timelineActions.ts`).

## 2. A new clip property that renders

1. Add the field to `MediaClip` (or `ClipBase`) in `core/model.ts` with a neutral default, and set
   that default wherever clips are created (`insertClip`, paste, freeze frame…). Search for an
   existing field with the same reach, e.g. `grep -n "chroma:" src/core`.
2. Saved projects: schema plus migration (recipe 3).
3. `core/renderPlan.ts`: put the value on the layer (`MediaLayer`) so the plan fully describes
   the frame. Unit-test `renderPlan(p, t)` output.
4. `engine/frameBuilder.ts` → `engine/compositor.ts`: pass it through to the draw call and shader
   uniform. Preview and export both call these, so nothing else is needed for export.
5. UI control in the right inspector panel (`ui/editor/inspector/*Panel.tsx`) using the shared
   `Slider`, `Row` and `Section` from `inspector/controls.tsx`, dispatching the command.
6. E2E: set it through the UI, then check pixels with `previewBrightness`/`expectGolden` and,
   for export, ffprobe or decode a frame of the exported file.

## 3. A saved-project shape change

- Bump `PROJECT_SCHEMA_VERSION` in `core/project.ts`.
- Extend the zod schema in `core/projectFile.ts`. Use `.optional()` for new optional fields.
  For new required data, add a step in `migrate()` that fills a default
  (e.g. `compounds ??= {}`).
- Add any new cross-reference to the integrity check (a clip pointing at a missing asset, group
  or LUT must fail to open with a clear message, not crash later).
- Unit test: serialise → parse round trip, plus an old-version document that migrates.

## 4. A new IPC channel

1. `src/shared/ipc.ts`: add the method to `FrameForgeApi` (returns `Promise<Result<T>>`) and the
   channel name to `IPC` (`'area:verb'`).
2. `src/preload/index.ts`: `doThing: (a, b) => ipcRenderer.invoke(IPC.doThing, a, b),`
3. `src/main/index.ts`: validate every argument, since the renderer is untrusted:

```ts
ipcMain.handle(IPC.removePack, async (_e, id: unknown) => {
  if (typeof id !== 'string') return fail('BAD_INPUT', 'Expected a pack id');
  try { await packs.remove(id); return ok(undefined); } catch (err) { return fail('PACKS_FAILED', err); }
});
```

- File paths from the renderer: accept only paths that main handed out (see `allow()` and
  `isWritable()` in `main/index.ts`), or ones chosen in a dialog in the handler itself.
- Binary payloads: check size and magic bytes (`saveSticker` checks the PNG signature,
  `saveAnimatedSticker` checks `ftyp`).
- Long jobs: send progress events on a separate channel (see `transcodeProgress`) and support
  cancel.

## 5. A library item, or a new asset-pack item type

Built-in items (stickers, sounds, looks, text presets) are data in `core/stickers.ts`,
`core/sfx.ts` and `core/text.ts`. They must be original and made from scratch.

A new **pack item type** touches:
1. `shared/packs.ts`: add to `packItemSchema` (and to `PACK_FILE_TYPES` if it has a file).
2. `main/packStore.ts`: any extra validation at install (as Lottie JSON is validated).
3. `ui/state/packStore.ts`: `usePackItems('<type>')` already gives typed items with absolute
   `path`, `packId` and `packName`.
4. The UI where it appears (a `LibraryPanels.tsx` tab, the start screen, an inspector list) and
   the action it performs, as a command.
5. `ui/editor/PacksPanel.tsx`: the `TYPE_WORDS` labels.
6. `docs/packs/PACK_FORMAT.md` and, ideally, an item in `docs/packs/example-pack`.
7. Unit tests in the pack-store section of `tests/unit/phase9.test.ts`, and an E2E step that
   installs the example pack (`scripts/build-pack.ts` builds it in `beforeAll`).

Pack files reach the renderer only as `ffmedia://pack/<packId>/<path>` (see `packFileUrl`) or
through `readPackItem`. Never widen the protocol to arbitrary paths.

## 6. A prepared media variant

When something is too heavy to compute per frame (reverse, stabilise, background removal,
animated sticker), prepare it once as a file and let both preview and export read that file:

- Main: a job in `mediaService.ts` that writes `<cache>/<hash>/<name>.mp4` atomically
  (`this.atomic`), emitting progress through the media-job events.
- Variant name: `fx-<key>` read through `variantFor` (preview, `media/importer.ts`) and
  `exportVariant` (`export/exportJob.ts`). Keep the two choosers in step.
- Export must wait for the variant (`ensureProcessedVideo` / `ensureReversedVideo`) and fail
  clearly if it can't be made. Don't fall back silently to the unprocessed source.
- Transparency: store colour on the left half and alpha on the right (`isPacked` variants, or an
  asset with `alpha: 'packed'`). The compositor unpacks it.

## 7. A keyboard shortcut

`ui/editor/Editor.tsx` → `handleShortcut`. Shortcuts are ignored while focus is in an input.
Put the action in `timelineActions.ts` (or similar) so a button can call it too. Mention the
shortcut in the control's `aria-label` or `title`, e.g. `Split at playhead (S)`.

## 8. A new E2E spec

```ts
import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { join } from 'node:path';
import { fixtures, launch, mockOpenDialog, seek, shots } from './helpers';

let app: ElectronApplication; let page: Page;
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  ({ app, page } = await launch());               // fresh throwaway profile
  await page.getByRole('button', { name: /^New Vertical project/ }).click();
  await mockOpenDialog(app, [join(fixtures, 'motion-640x360.mp4')]);
  await page.getByRole('button', { name: 'Import media' }).first().click();
});
test.afterAll(async () => { await app?.close().catch(() => undefined); });
```

- Read project state through `window.ffStores.editor.getState().doc.project` (JSON round-trip it
  in `page.evaluate`). Drive the engine with `window.ffEngine` (`seek`, `frameSettled`).
- Wait for a frame to settle before sampling pixels or screenshotting (the `settled()` helper
  pattern in `phase8.spec.ts` and `phase9.spec.ts`).
- Use roles and accessible names for locators. If a control has no good name, fix the control.
- Leave the UI as you found it: close dialogs and menus at the end of a test, because the next
  serial test starts from that state.
- Media for a test that must not be committed (PNG, WAV, a font copy) can be generated in
  `beforeAll` with FFmpeg and packed with `scripts/build-pack.ts` (see `buildMediaPack` in
  `phase9.spec.ts`).
- Check outputs for real: `execFileSync('ffprobe', …)` on exported files, pixel samples from
  `[data-testid="preview-canvas"]`.
- Save screenshots to `join(shots, 'pN-what.png')` and look at them.
- Fixtures come from `scripts/make-fixtures.mjs`. Add new synthetic media there; never commit real
  footage.

## 9. A new dependency

Ask the owner first. Prefer small, maintained, permissively licensed packages compatible with
GPL-3.0. Add a row to `THIRD_PARTY_NOTICES.md` (component, version, licence, what it's used for).
Anything that runs `eval` or needs a looser CSP is out. Find a build or design that doesn't.
