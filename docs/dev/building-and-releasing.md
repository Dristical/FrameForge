# Building and releasing

How the Windows installer is built and tested, and how a release goes out. Commands run from
`app/` unless noted.

## Build the installer locally

```powershell
npm run dist
```

This runs, in order:

1. `electron-vite build`: compiles main, preload and renderer into `out/`.
2. `node scripts/fetch-ffmpeg.ts`: downloads the pinned FFmpeg build, checks its SHA-256 and the
   filters and encoders FrameForge needs, and stages it in `build/ffmpeg/`. The zip is cached in
   `build-cache/` (or `FRAMEFORGE_CACHE`).
3. `node scripts/make-icon.ts`: draws `build/icon.ico` from the logo geometry.
4. `node scripts/collect-licenses.ts`: writes `build/THIRD_PARTY_LICENSES.txt`.
5. `electron-builder --win`: packs everything into `dist/FrameForge-Setup-<version>.exe`, per
   `electron-builder.yml`.

`build/`, `build-cache/` and `dist/` are generated and ignored by git.

### What's in the installer

- `FrameForge.exe` and the Electron runtime (English locale only).
- `resources/app.asar`: the compiled app plus the npm packages the main process loads at runtime.
  Renderer packages are bundled by Vite and left out.
- `resources/app.asar.unpacked/`: native modules (onnxruntime for the AI tools, sharp).
- `resources/ffmpeg/`: `ffmpeg.exe`, `ffprobe.exe` and their DLLs, with `LICENSE.txt`,
  `SOURCE.txt` and `BUILD-INFO.txt`. The app uses these in packaged builds
  (`src/main/ffmpeg.ts`).
- `resources/LICENSE.txt`, `THIRD_PARTY_NOTICES.md` and `THIRD_PARTY_LICENSES.txt`.

It installs per user (no administrator rights), lets the user choose the folder, and adds Start
menu and desktop shortcuts. It is **not code-signed** (decided for v0.1), so SmartScreen warns on
first run.

## Test the installer

```powershell
node scripts/test-installer.ts
```

This installs the built installer silently into a temporary folder, checks the files are there,
and runs the `launch`, `export`, `phase8` and `phase9` E2E specs against the installed
`FrameForge.exe`. Then it uninstalls. The installed app runs with every folder containing
`ffmpeg.exe` removed from its PATH, so it can only work if the bundled FFmpeg does. Pass spec
names to run others, e.g. `node scripts/test-installer.ts export`.

With `FRAMEFORGE_MODEL_DIR` set, the AI tests run too (voice-over, captions, translation,
background removal). They exercise the bundled whisper filter and the unpacked onnxruntime.

While it runs, the test briefly adds a Start menu entry and desktop shortcut for the current user.
Don't minimise its window: Chromium stops drawing minimised windows, and screenshots then time
out.

## Update the bundled FFmpeg

The build is pinned in `scripts/ffmpeg-build.json` (release, file and SHA-256 from
[GyanD/codexffmpeg](https://github.com/GyanD/codexffmpeg)). It's a GPL "full" build because that
includes the whisper filter used for auto captions. BtbN's builds currently have whisper turned
off.

```powershell
node scripts/fetch-ffmpeg.ts --latest
```

This prints the newest versioned release with its checksum. Paste it into
`scripts/ffmpeg-build.json`, run `npm run dist` and `node scripts/test-installer.ts`, and update
the FFmpeg row in `THIRD_PARTY_NOTICES.md`. The fetch script refuses a build that's missing a
filter or encoder FrameForge uses.

## Release checklist

1. Make sure `main` is green in CI.
2. Set the version in `app/package.json` (e.g. `0.1.0`).
3. In `CHANGELOG.md`, move the Unreleased notes under `## [0.1.0] - YYYY-MM-DD`. The release
   notes are generated from that section (`scripts/release-notes.ts`).
4. Commit, then tag and push the tag:

   ```powershell
   git tag v0.1.0
   ```

   ```powershell
   git push origin v0.1.0
   ```

5. The **Release** workflow (`.github/workflows/release.yml`) then does the following:
   - checks the tag matches `package.json`;
   - runs typecheck, lint, unit and E2E tests;
   - builds the installer;
   - runs `test-installer.ts` on it;
   - creates a **draft** GitHub release with the installer, a `.sha256` file and the notes.
6. Download the installer from the draft, install it on a clean Windows PC if you can, and check
   it starts and exports.
7. Publish the draft.

To build and test the installer in CI without making a release, run the Release workflow by hand
(Actions → Release → Run workflow). The installer is kept as a workflow artifact.

## Code signing later

Signing removes the SmartScreen warning once the certificate builds reputation. Options include
an OV/EV certificate or a free open-source programme such as SignPath Foundation. electron-builder
signs automatically when `CSC_LINK` and `CSC_KEY_PASSWORD` (or Azure Trusted Signing settings) are
provided as secrets. The workflow would pass them as environment variables to `npm run dist`.
