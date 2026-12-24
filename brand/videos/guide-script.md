# Guide video: download FrameForge and make your first edit

1920 × 1080, 92 seconds. Every shot is a real capture: GitHub pages loaded live, the real
installer's windows, and the installed app recorded while a script edits sample clips. Cursor,
highlights and step captions are drawn on top. The only shot that isn't a capture is the
SmartScreen card (step 4): that warning appears only for files downloaded by a browser, so it's
explained in text instead of faked. Narration uses the local Kokoro voice the app ships for
voice-over (voice "Heart").

Sample clips are generated with FFmpeg (`scripts/promo/make-media.ts`), so there's no stock or
copyrighted footage.

| # | Caption | Shot | Narration |
|---|---|---|---|
| 1 | — | Title card: lockup, "Download FrameForge and make your first edit" | Here's how to download FrameForge, the free video editor for Windows, and make your first edit. |
| 2 | Step 1 · Open the GitHub page | github.com/Dristical/FrameForge; cursor to "Download FrameForge for Windows" | Go to github dot com, slash Dristical, slash FrameForge. Then click Download FrameForge for Windows. |
| 3 | Step 2 · Download the installer | Release page, scroll to Assets, highlight FrameForge-Setup-0.1.0.exe | Scroll down to Assets and click FrameForge Setup dot exe. Don't pick Source code. |
| 4 | Step 3 · Open it | Text card: "Windows protected your PC → More info → Run anyway" | Open the file. If Windows says it protected your PC, click More info, then Run anyway. The installer isn't code-signed yet. |
| 5 | Step 4 · Install | Installer: licence, folder, progress, finish | Accept the licence, choose a folder and click Install. You don't need administrator rights. |
| 6 | Step 5 · Pick a shape | Start screen, click Vertical | When FrameForge opens, pick a shape. Vertical is for TikTok, Reels and Shorts. |
| 7 | Step 6 · Import your clips | Import media, library fills | Click Import media, or drag your clips in. |
| 8 | Step 7 · Edit on the timeline | Add clips, split, play | Add clips to the timeline, then trim, split and move them right there. |
| 9 | Step 8 · Add a title | Text tab, add a title, type, restyle | Add a title from the Text tab and style it in the inspector. |
| 10 | Step 9 · Export | Export dialog, preset, finished | When you're done, export. There's no watermark, ever. |
| 11 | — | Outro: lockup and the download link | FrameForge is free and open source. Download it from GitHub. |

## Rebuilding it

From `app/`, after `npm run dist` (needs FFmpeg on PATH and the Kokoro model from
`scripts/fetch-models.ts`). Everything goes to `app/build-cache/promo/` (git-ignored):

1. `node scripts/promo/make-media.ts`: the sample clips and music bed.
2. Capture the live GitHub pages: write a jobs file as described at the top of
   `scripts/promo/capture-web.cjs`, then run it with `node_modules/electron/dist/electron.exe`.
3. `powershell -File scripts/promo/capture-installer.ps1 -Setup dist/FrameForge-Setup-<v>.exe -Out build-cache/promo/installer`
   installs FrameForge for the current user and captures the installer's own window.
4. `node scripts/promo/record-tour.ts`: records the installed app (start screen to export).
   Uninstall FrameForge afterwards (Settings → Apps).
5. `FRAMEFORGE_MODEL_DIR=… node scripts/promo/narrate.ts`: narration from `scripts/promo/guide.ts`.
6. `node scripts/promo/assemble.ts`: writes `frameforge-guide.mp4`.

## The vertical shorts

Three 16-second 1080×1920 shorts open on "Someone just open-sourced a free CapCut alternative"
and each show one feature recorded in the real app: auto captions from a typed voice-over,
Remove silences, and an export (the last shot is the exported file itself). From `app/`, after
`npm run build`, `make-media.ts`, and with `FRAMEFORGE_MODEL_DIR` set:

1. `node scripts/promo/make-speech.ts`: a talking clip with pauses (local voice).
2. `node scripts/promo/record-shorts.ts captions`, then `silence`, then `export`.
3. Encode each recording: in `build-cache/promo/shorts/<name>/`,
   `ffmpeg -f concat -safe 0 -i frames.txt -r 30 -vf scale=2560:1600,format=yuv420p -c:v libx264 -crf 14 rec.mp4`.
4. `node scripts/promo/assemble-shorts.ts`: writes `frameforge-short-{captions,silence,export}.mp4`.
