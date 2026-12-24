# Changelog

All notable user-visible changes. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
FrameForge has not been released yet.

## [Unreleased]

## [0.1.0] - 2026-12-24

### Added
- Windows installer (per-user, no administrator rights) with FFmpeg bundled, so nothing else
  needs installing. Not code-signed yet.
- README, user guide, contributing guide and security policy.
- Start screen with vertical (9:16), square, landscape and portrait (4:5) canvases and a frame-rate choice.
- Media import by button, Ctrl+I or drag-and-drop, with thumbnails, filmstrips, waveforms and
  automatic preview proxies for HEVC, 4K and high-bitrate files.
- Real-time GPU preview with synchronised audio, frame stepping and a safe-area guide.
- Multi-track timeline: add and remove video and audio tracks; move clips in time and between tracks;
  trim by dragging edges; split; ripple delete; snapping to cuts and the playhead (N); zoom; undo/redo.
- Transform keyframes (position, scale, rotation, opacity) with easing, edited in the Inspector.
- Text clips with five styles, four bundled fonts, outline, shadow, background box and
  fade/pop/slide/typewriter animations.
- Seven transitions (dissolve, dip to black, dip to white, slide, swipe up, zoom, wipe); drag one onto
  a cut or click to apply, then adjust its length.
- Colour and blur effects (brightness, contrast, saturation, temperature, blur, vignette) and seven looks.
- Audio fade in/out and per-clip volume.
- Export with presets for TikTok/Reels, YouTube Shorts, YouTube 1080p and 4K, or custom resolution
  (480p–4K) and frame rate (up to 60 fps). Formats: H.264, HEVC, VP9 and AV1 with AAC or Opus.
  The export has no watermark and no length limit, and you can export the whole timeline or an
  in/out range. If this computer can't encode a format directly, FFmpeg does it instead.
- Audio-only export (WAV) and saving the current frame as a full-size PNG.
- Save and open projects (`.ffproj`), with a recent-projects list, autosave and crash recovery. You
  are asked to save before closing or leaving a project.
- Constant speed from 0.25× to 4×, with the audio's pitch preserved.
- Freeze frame (Shift+F), detach audio, mute a clip.
- Copy, cut, paste and duplicate clips (Ctrl+C/X/V/D).
- J/K/L shuttle playback and I/O in/out points.
- Clip settings in Video, Effects, Colour, Speed and Audio tabs.
- Colour grading: exposure, tint, highlights, shadows, colour wheels (shadows, midtones, highlights),
  HSL for eight colour ranges, luma and RGB curves, and .cube LUT import with intensity.
- Crop, masks (box, circle, line, band; feather, invert), chroma key with spill removal and a screen
  colour picker, and eight blend modes.
- Speed curves with five presets and a point editor (the clip's sound is silent while a curve is on).
- Reverse playback, with reversed sound.
- AI tab with optional local models, downloaded only when you choose and checked against pinned
  checksums. Everything runs on this computer; nothing is uploaded.
- Auto captions (whisper.cpp, 99 languages, optional translation to English) on a new caption track,
  timed word by word, with the spoken word highlighted in a colour you pick.
- Caption translation between English and Spanish, French or German onto a second caption track.
- Voice-over from text with 54 Kokoro voices.
- Background removal (MODNet; works best on people), stabilisation with a strength slider, smart
  reframe that follows faces or movement, and motion tracking that makes text or stickers follow
  something in the video.
- Enhance voice, and sync two recordings of the same moment by their sound.
- Volume keyframes, and a keyframe graph for editing animation timing, values and easing.
- Timeline markers (M), with names and colours; clips snap to them.
- Replace a clip's media while keeping its place and settings.
- Caption tracks: import .srt or .vtt files, add captions at the playhead, edit text and timing,
  see every caption in a list, and export .srt or .vtt. Eight caption styles, with size, position,
  colour and animation set once for the whole track.
- Clip animations (in, out and loop presets) and motion blur, in a new Effects tab.
- Ten stackable, reorderable effects: camera shake, zoom pulse, flash, RGB split, glitch, VHS,
  film grain, light leak, lens flare and cinematic bars.
- Eight more transitions: slide back, swipe down, zoom out, spin, blur, circle, glitch and light leak.
- Stickers: twelve original stickers that arrive with an animation.
- Sound effects: ten original sounds to preview and drop at the playhead.
- Noise reduction and voice effects (deep, chipmunk, robot, echo, big hall, radio, telephone).
- Mark beats: adds a marker on every beat of a music clip so clips snap to it.
- Remove silences: cuts quiet stretches from a clip and closes the gaps.
- Split at scene changes: cuts a video clip wherever the shot changes.
- Asset packs (`.ffpack`): install from the Packs tab to add stickers (PNG, WebP and Lottie
  animations), LUTs, fonts, sounds, text styles, looks and templates. Packs are checked before
  anything is written and never contain code. An example pack and a format guide are in `docs/packs`.
- My library: add your own stickers, fonts, LUTs and sounds, save a text style from the Inspector,
  save a clip's look from the Effects tab, save an edit as a template, and share your library as a pack.
- Lottie stickers play as cut-out clips, and preview and export show the same frames.
- Templates: start from one on the start screen (three built-in), then fill each slot in the Media
  tab with a file or by dragging an imported clip onto it. Export waits until every slot is filled.
- Compound clips: Ctrl+G groups the selected clips into one, and Ctrl+Shift+G ungroups. A group moves,
  trims, splits, transforms, animates and sets volume as one clip.
- Video scopes over the preview: waveform, RGB parade, vectorscope and histogram.
- MP3 audio export at 128, 192 or 320 kbps.
