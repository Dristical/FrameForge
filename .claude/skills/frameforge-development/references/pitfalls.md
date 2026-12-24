# Pitfalls already hit in this repo

Each entry has the symptom, the cause and the fix. Add to this list when something costs more
than a few minutes.

## Engine and rendering

- **Shader fails to compile with a cryptic error.** GLSL ES reserves some names that look free,
  e.g. `half`. Rename the variable (the packed-alpha unpack shader uses `seam`).
- **Lottie sticker renders but every shape is black.** `anim.resize()` resets the 2D canvas state
  while lottie keeps its cached fill style, so it never sets the colour again. Don't call
  `resize()`. Size the canvas before `loadAnimation`.
- **Lottie draws nothing into the given context.** Passing a `container` makes lottie create its
  own canvas and ignore `rendererSettings.context`. Pass only the context.
- **Animated sticker's filmstrip shows two copies (colour + white).** Packed-alpha assets
  (`alpha: 'packed'`) need `crop=iw/2:ih:0:0` in thumbnail jobs; the engine halves the width.
- **Clip box or handles missing for a clip inside a group.** Compound clips have no layer of their
  own; their layers are `<compoundClipId>/<innerId>`. Code that looks up layers or cursors by clip
  id must expect that prefix.
- **Export uses the wrong font or no LUT.** Export must wait for loaders: `ensureLuts`,
  `packsReady()`, `ensureProcessedVideo`, `ensureReversedVideo`, `ensureTempoAudio`. Add yours to
  `runExport` and `exportFrame` in `ui/export/exportJob.ts`.

## Model and commands

- **Duplicate clip ids after ungrouping a copied compound clip.** Groups can be used more than
  once; `ungroupClip` renames clashing inner ids (it takes ids from `splitIds`). Any command that
  moves clips out of a shared structure needs the same care.
- **A "remove asset/LUT" leaves dangling references.** It forgot clips inside compound clips. Use
  `allClips` / `allMediaClips`.
- **Template slot breaks reopening.** Placeholder assets have an empty `path`. Skip them when
  registering assets or checking paths (`projectIO.load`), and never send them to FFmpeg jobs.

## UI

- **Keyboard shortcut does nothing in a test.** Focus is still in a text field (shortcuts are
  ignored there on purpose). Blur first:
  `page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())`.
- **Electron has no `prompt()`.** Use the inline `NameForm` component for "Save as…" names.
- **Lint error `no-shadow`** on a helper named like an import (`text`). Rename the helper.

## Tests

- **`-g` on a serial spec fails at the first step.** Serial specs build state test by test; run
  the whole file.
- **Pixel check sees nothing.** The playhead was left elsewhere by an earlier test. Seek to the
  clip's own `start` (read it from the project) and wait until the frame settles.
- **A "lit pixels" check passes on an empty scope.** Grid lines and labels count too. Filter by
  alpha or colour so only data traces count.
- **A mouse drag does nothing, only sometimes.** Reading `boundingBox()` and pressing straight
  away can hit beside a small target (a trim handle) if the layout shifts in between: the trim
  never starts. Call `locator.hover()` first. It waits until the element is stable and is the one
  hit at its centre (the `drag` helper in `composition.spec.ts` does this).
- **"`<div class="_backdrop…">` intercepts pointer events".** An earlier test in the serial spec
  left a dialog open (often the Export dialog after "Export finished"). End such tests by closing
  it (`Done`) and asserting it's gone.
- **Old selectors break after a label change.** Search `tests/e2e` for the old text
  (e.g. the export dialog's "Audio only (WAV)" became "Audio only" plus a WAV/MP3 choice).

## Shell (Windows, Git Bash)

- Paths with spaces: `cd "/d/frame forge/app" && …`.
- FFmpeg arguments that start with `/` get rewritten by MSYS. `export MSYS_NO_PATHCONV=1` first.
- `cat > file` with no heredoc waits on stdin forever and hangs the command. Use a heredoc or the
  Write tool.
- A Python heredoc edit that asserts the old text exists before replacing it is a reliable way to
  make several exact edits in one go.
- `npm run lint` prints almost nothing when clean; trust the exit code.
