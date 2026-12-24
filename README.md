# FrameForge

![FrameForge: the free video editor for TikTok, Reels and Shorts](brand/social/readme-banner-1600x500.png)

A free, open-source video editor for Windows, made for short-form video: TikTok, Reels and
Shorts. A CapCut alternative with no account, no watermark and no subscription, and your footage
never leaves your computer.

**[⬇ Download FrameForge for Windows](https://github.com/Dristical/FrameForge/releases/latest)** · [▶ 90-second guide video (MP4, 16 MB)](https://github.com/Dristical/FrameForge/releases/download/v0.1.0/FrameForge-guide.mp4)

FrameForge is licensed under the [GNU GPL v3](LICENSE). Every feature is free for everyone. There
is no paid tier.

> **Status:** version 0.1.0 is the first public release. Expect rough edges, and please
> [report bugs](https://github.com/Dristical/FrameForge/issues/new/choose).

## What it does

- **Edit on a multi-track timeline.** Trim, split, ripple delete, snapping, copy and paste,
  markers, compound clips, and J/K/L shuttle playback. Start from vertical, square, portrait or
  landscape canvases, or from a template.
- **Animate.** Keyframe position, scale, rotation and opacity with a graph editor. Use motion
  presets, speed curves, reverse and freeze frame, and track a moving subject.
- **Add text and captions.** Titles with styles and animations, a subtitle track with SRT/VTT
  import and export, and auto captions that highlight the spoken word.
- **Grade colour.** Exposure, curves, colour wheels, HSL, 3D LUTs, looks, masks, chroma key, blend
  modes, and video scopes (waveform, RGB parade, vectorscope, histogram).
- **Work with audio.** Volume keyframes, fades, noise reduction, voice effects, beat detection,
  silence removal, audio sync by sound, built-in sound effects, and text-to-speech voice-over.
- **Use local AI tools (optional).** Auto captions, translation, background removal, smart
  reframe, stabilisation and voice enhancement run on your own PC. Models download only when you
  ask, from the AI tab.
- **Export without limits.** Presets for TikTok, Reels, Shorts and YouTube, or a custom size and
  frame rate up to 4K60. H.264, HEVC, VP9 or AV1, plus audio-only WAV or MP3. No watermark.
- **Extend the library.** Install asset packs of stickers (including Lottie animations), fonts,
  LUTs, sounds, text styles, looks and templates, or build your own
  ([pack format](docs/packs/PACK_FORMAT.md)).

What you see in the preview is exactly what gets exported: both use the same rendering engine.

The full, feature-by-feature list, including what isn't there yet and why, is in
[CAPCUT_FEATURE_MATRIX.md](CAPCUT_FEATURE_MATRIX.md). FrameForge is an independent project, not
affiliated with CapCut or ByteDance.

## Privacy

- No account and no sign-in.
- No telemetry, analytics or update checks. FrameForge works offline.
- The only time it goes online is when you choose to download an optional AI model. Those
  downloads come from Hugging Face, pinned to a fixed revision, and each file is checked against
  its expected size (and SHA-256 checksum, for most models).
- Projects, media and caches stay on your PC.

## Download and install

1. Open the [latest release](https://github.com/Dristical/FrameForge/releases/latest).
2. Under **Assets** at the bottom of the release, click **FrameForge-Setup-0.1.0.exe** (about
   240 MB). Don't pick "Source code": that's the code, not the app.
3. Open the downloaded file. The installer isn't code-signed yet, so Windows may show **"Windows
   protected your PC"**. Click **More info**, then **Run anyway**. If your browser warns that the
   file isn't commonly downloaded, choose **Keep**.
4. Choose where to install and click **Install**. No administrator rights are needed.
5. Start FrameForge from the desktop shortcut or the Start menu.

To check the download is intact, run `Get-FileHash FrameForge-Setup-0.1.0.exe` in PowerShell and
compare the result with the SHA-256 in the release notes.

**Requirements:** Windows 10 or 11, 64-bit, with a GPU that supports hardware video decoding.
Tested on Windows 11 with an NVIDIA GTX 1660 Super. The installer is about 240 MB and includes
FFmpeg. Each optional AI model is between 1 MB and 150 MB.

To uninstall, use **Settings → Apps → FrameForge → Uninstall**. Your projects aren't removed.

## Learn more

- [User guide](docs/user-guide.md): a tour of the editor, shortcuts, exporting and the AI tools.
- [Contributing](CONTRIBUTING.md): how to build from source, run the tests and send a change.
- [Architecture](docs/architecture/ARCHITECTURE.md): how the editor is put together.
- [Asset pack format](docs/packs/PACK_FORMAT.md): make stickers, fonts, LUTs and templates for
  FrameForge.
- [Changelog](CHANGELOG.md).
- [Third-party notices](THIRD_PARTY_NOTICES.md): the open-source software and models FrameForge
  uses, with their licences.

## Licence

FrameForge is free software: you can redistribute it and modify it under the terms of the GNU
General Public License, version 3 or later. See [LICENSE](LICENSE).

The installer includes FFmpeg (GPL v3, built by gyan.dev). Where to get its source is listed in
`resources/ffmpeg/SOURCE.txt` in the install folder.
