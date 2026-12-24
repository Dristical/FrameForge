# CapCut feature matrix

How FrameForge compares with the CapCut desktop editor, feature by feature, and when each missing
piece is planned. FrameForge has **no paid tier**: everything listed here is free for everyone,
with no watermark, no export limits and no account.

> **Honesty rules for this file.** A feature is ✅ only when it is implemented *and* covered by an
> automated test. Everything else is 🟡 partial, 📅 planned (with its phase), or ⛔ not planned (with
> the reason). Update this file in the same change that ships a feature.
>
> FrameForge is an independent project. It is not affiliated with CapCut or ByteDance, and contains
> none of CapCut's code, templates, effects, fonts, music or other assets. "CapCut" is used here
> only to describe the market we're comparing against.

**Status key:** ✅ done and tested · 🟡 partial · 📅 planned (phase) · ⛔ not planned

**CapCut tier key:** **Free** · **Pro** (subscription) · **Credits** (metered AI points, even on Pro)
· **Varies** (sources or regions disagree). CapCut changes its tiers often and by region. The
"CapCut" column reflects public sources checked in December 2026 (listed at the end). Treat it as
indicative, not authoritative.

---

## Summary

| Feature | CapCut availability | FrameForge status |
|---|---|---|
| Basic editing (multi-track, split, trim, move) | Free | ✅ |
| Advanced keyframes | Free (basic); Pro for some curves and graph presets | ✅ Transform and volume keyframes with easing, keyframe graph editor (drag time and value, easing per segment) |
| Auto captions | Pro, per CapCut's own help pages as of late 2026 (older reviews say Free) | ✅ Local whisper.cpp, with spoken-word highlight |
| Background removal | Varies (Free on desktop in some regions; Credits in others) | ✅ Local MODNet (made for people; other subjects may cut out badly) |
| Motion tracking | Varies (Pro or Credits) | ✅ Point tracking → position keyframes |
| AI tools (TTS, enhance, reframe, silence cut) | Mostly Pro or Credits | ✅ All local, free, optional downloads |
| Advanced effects (chroma key, masks, glitch, motion blur) | Mix of Free and Pro | ✅ |
| Professional export (4K, 60 fps, codecs, no watermark) | 4K, 60 fps and no-watermark are Pro; free exports can be watermarked | ✅ Always free, no watermark, no length limit |

**Today, the honest headline:** FrameForge is a working multi-track editor that exports. You can
edit with keyframes, transitions, text, colour effects, speed changes and freeze frames, then export
H.264, HEVC, VP9 or AV1 up to 4K60. The export uses the same renderer as the preview: automated
tests compare exported frames with preview frames. Projects save to local files, with autosave and
crash recovery. Phases 6–8 add advanced editing and colour, caption tracks, effects, and a local AI
pack (auto captions, voice-over, translation, background removal, stabilisation, tracking, smart
reframe, voice enhance, audio sync) that runs offline on downloaded open models. Phase 9 adds asset
packs (stickers including Lottie animations, LUTs, fonts, sounds, text styles, looks, templates),
your own library, templates with fill-in slots, compound clips, video scopes and MP3 export.

---

## 1. Essential editing

| Feature | CapCut | FrameForge | Notes |
|---|---|---|---|
| Import video, audio, images (drag-drop, dialog) | Free | ✅ | Anything FFmpeg can read, using a proxy when needed. Tested: H.264, HEVC, WAV, PNG |
| HEVC / 4K / high-bitrate playback | Free | ✅ | Automatic 720p proxies when needed |
| Multi-track timeline, unlimited tracks | Free | ✅ | Add or remove video and audio tracks |
| Split, trim (edge drag), ripple delete | Free | ✅ | Snapping to cuts and the playhead |
| Move clips in time and between tracks | Free | ✅ | Ghost preview while dragging; one undo step |
| Undo / redo (300 steps) | Free | ✅ | Every edit is a tested command |
| Frame-accurate scrubbing and stepping | Free | ✅ | |
| Vertical, square, landscape and portrait canvases | Free | ✅ | 9:16, 1:1, 16:9, 4:5 with safe-area guides |
| Save / open projects, autosave, crash recovery | Free (cloud), local drafts | ✅ | Local `.ffproj` files, recent list, autosave 2 s after each edit, recovery after a crash (tested by killing the process) |
| Crop | Free | ✅ | Per-side crop with edge anti-aliasing. Not keyframeable yet |
| Merge / nest clips (compound clip) | Pro (compound clips) | ✅ | Ctrl+G / Ctrl+Shift+G. A compound clip moves, trims, splits, transforms, animates and sets volume as one; to change what's inside, ungroup it (a rotated or keyframed group can't be ungrouped exactly, so it asks first). Effects and speed apply to the clips inside, not to the group |
| Speed: constant | Free | ✅ | 0.25×–4×; pitch-preserving audio (FFmpeg `atempo`), same audio in preview and export |
| Speed curves | Free (presets) / Pro (some) | ✅ | Five presets and a point editor (piecewise-linear speed, 0.1×–8×), preview = export. The clip's sound is silent while a curve is on |
| Reverse | Free | ✅ | Reversed file built by FFmpeg in segments; until it's ready the preview decodes the original at the right frame. Reversed audio |
| Freeze frame | Free | ✅ | Shift+F: inserts a 2 s still of the exact frame (FFmpeg-extracted PNG) |
| Duplicate, copy/cut/paste | Free | ✅ | Ctrl+C/X/V at the playhead, Ctrl+D; keeps relative timing across tracks |
| Replace clip | Free | ✅ | Keeps place, length (shortened if needed) and settings |
| Markers | Free | ✅ | M at the playhead; name, colour; snap points |

## 2. Advanced editing

| Feature | CapCut | FrameForge | Notes |
|---|---|---|---|
| Picture-in-picture | Free | ✅ | Any clip on an upper video track with position and scale |
| Keyframes: position, scale, rotation, opacity | Free | ✅ | Easing per keyframe; keyframe markers on clips |
| Masks (rectangle, ellipse, linear, mirror; feather) | Free / Pro (some shapes) | ✅ | Shader masks with position, size, rotation, feather, invert. Not keyframeable yet |
| Chroma key (green screen) | Free | ✅ | Keyed in CbCr with softness and spill removal; screen colour picker |
| Blend modes | Free | ✅ | Normal, multiply, screen, overlay, darken, lighten, add, difference |
| Stabilization | Pro / Varies | ✅ | FFmpeg `vidstab` two-pass (GPL-compatible), strength slider; prepared once, used by preview and export |
| Motion tracking (attach text/sticker to an object) | Pro / Credits | ✅ | Own patch tracker (normalised cross-correlation) produces position keyframes; stops when the target is lost |
| Background removal (no green screen) | Varies | ✅ | MODNet (Apache-2.0), optional 26 MB download; works best on people |
| Resize / reframe to another aspect ratio | Free (manual) / Pro (auto) | ✅ | Manual via transform · smart reframe follows faces (YuNet) or movement and writes keyframes |
| Multi-camera editing | Not available | ⛔ | Out of scope for short-form |

## 3. Animation and motion

| Feature | CapCut | FrameForge | Notes |
|---|---|---|---|
| Custom keyframe animation | Free | ✅ | Linear, ease-in, ease-out, ease-in-out, hold |
| Keyframe graph / bezier editor | Pro (graphs) | ✅ | Value graph per property; easing presets per segment (no free bezier handles yet) |
| Preset in/out animations for text | Free / Pro (some) | ✅ | Fade, pop, slide up, typewriter |
| Preset in/out/combo animations for clips | Free / Pro (some) | ✅ | In and out (fade, zoom, slide ×4, spin, pop) plus loops (Ken Burns, pulse, wiggle, bounce, float, spin); text gets loops |
| Motion blur | Pro | ✅ | 3–12 samples across a 0–360° shutter, on any movement (keyframes, presets, shake, slide transitions) |
| Transitions | Free / Pro (premium packs) | ✅ | Dissolve, dip to black/white, slide, swipe up, zoom, wipe. Drag onto a cut; adjustable length |
| More transitions (glitch, spin, blur, light leak…) | Free / Pro | ✅ | 15 in total: added slide back, swipe down, zoom out, spin, blur, circle, glitch, light leak |
| Animated stickers | Free / Pro (library) | ✅ | 12 original vector stickers (CC0) with motion presets; PNG/WebP and Lottie (JSON) stickers from packs or your own files. Lottie is rendered once to a cut-out video, so preview and export match; Lottie expressions aren't run |

## 4. Audio and sound

| Feature | CapCut | FrameForge | Notes |
|---|---|---|---|
| Multiple audio tracks, mute, per-clip volume | Free | ✅ | Live volume change during playback |
| Fade in / fade out | Free | ✅ | Shown on the clip; same gain curve in preview and export |
| Waveforms | Free | ✅ | |
| Extract audio from video | Free | ✅ | Detach audio: copies the sound to an audio track and mutes the video clip |
| Volume keyframes / automation | Free | ✅ | Keyframed in the Audio tab; line drawn on the clip; same automation in preview and export |
| Noise reduction | Pro / Varies | ✅ | FFmpeg `afftdn`, 0–100%; processed once, used by preview and export. RNNoise not added |
| Voice enhancement / isolation | Pro / Credits | 🟡 | Enhance voice ✅ (FFmpeg filter chain: rumble cut, denoise, presence EQ, compression). True voice isolation from music needs a separation model: not yet |
| Voice effects (pitch, robot, echo, radio…) | Free / Pro | ✅ | Deep, chipmunk, robot, echo, big hall, radio, telephone: FFmpeg filters into a prepared WAV, so preview = export |
| Beat detection and beat markers | Free / Pro | ✅ | Spectral-flux onsets + tempo estimate (60–180 BPM) in the main process; adds snapping markers |
| Audio sync between clips | Free (some) | ✅ | Cross-correlation of sound onsets, up to ±2 minutes apart |
| Sound effects library | Free / Pro (library) | ✅ | 10 original synthesized effects (CC0), preview and add at the playhead; any audio file can be imported |
| Music library | Free / Pro (licensed) | ⛔ | Can't redistribute licensed music; import your own instead |

## 5. Text and subtitles

| Feature | CapCut | FrameForge | Notes |
|---|---|---|---|
| Text clips with fonts, size, colour, alignment | Free | ✅ | 4 bundled OFL fonts (Instrument Sans, Anton, Lora, Caveat) |
| Outline, shadow, background box | Free | ✅ | |
| Text style presets | Free / Pro (some) | ✅ | Title, caption, subtitle, handwritten, typewriter |
| Animated text (in/out) | Free / Pro (some) | ✅ | |
| Import your own fonts | Free | ✅ | TTF, OTF, WOFF, WOFF2 into My library or from packs; a project that uses a missing font falls back to the default and says so |
| Subtitle track and editor | Free | ✅ | Caption tracks; edit text and timing, list of all captions; SRT/VTT import and export |
| Auto captions | Pro (per CapCut help pages, late 2026) | ✅ | whisper.cpp in FFmpeg, fully offline, 99 languages, optional translation to English |
| Word-by-word highlight (karaoke captions) | Pro (many styles) | 🟡 | ✅ Spoken word in a highlight colour (on any caption template). More karaoke styles (box, scale): not yet |
| Caption templates | Free / Pro | ✅ | 8 original styles, plus size, position, colour and animation per track |
| Text-to-speech | Free (limited voices) / Pro | ✅ | Local Kokoro-82M (Apache-2.0), 54 voices, English voices tested |
| Subtitle translation | Pro / Credits | 📅 P8 | Local translation model, licence to be verified per language pair |

## 6. AI tools

All AI features run **locally**, use **open-licence models** that the user downloads on demand, and
are **optional**: the editor works fully without them. No API keys, accounts or credits.

| Feature | CapCut | FrameForge plan | Model / method (licence) | Phase |
|---|---|---|---|---|
| Silence detection and removal | Pro / Credits | Cut or ripple-delete silent ranges | FFmpeg `silencedetect`, no model | ✅ Threshold, shortest gap, 0.1 s padding; one undo step |
| Scene detection | Free / Varies | Split a long clip at scene changes | Own detector: colour histogram + pixel difference on 64×36 frames, adaptive threshold | ✅ With sensitivity |
| Auto captions | Pro | Captions with word timings, 99 languages | whisper.cpp (MIT) with Whisper models (MIT), Silero VAD (MIT) | ✅ |
| Text-to-speech | Free (limited) / Pro | Voice-over from text, several voices | Kokoro-82M (Apache-2.0) via kokoro-js (Apache-2.0) | ✅ |
| Background removal | Varies | Per-frame person matte | MODNet (Apache-2.0). RMBG-1.4 excluded (non-commercial licence) | ✅ |
| Speech enhancement | Pro / Credits | Clean up voice recordings | FFmpeg filters (no model). A neural denoiser may follow | ✅ |
| Object tracking | Pro / Credits | Track a point and output keyframes | Own NCC patch tracker, no model | ✅ |
| Smart reframe | Pro | Keep the subject in frame when changing aspect | YuNet faces (MIT), else motion centroid → smoothed keyframes | ✅ Tested on moving synthetic subjects; no real-face footage in the test set yet |
| Stabilization | Pro / Varies | Smooth handheld shots | FFmpeg vid.stab (GPL-2.0+, compatible) | ✅ |
| Subtitle translation | Pro / Credits | Translate caption tracks | OPUS-MT (Apache-2.0; en→de CC-BY-4.0 with attribution) for en↔es, en↔fr, en↔de | ✅ |
| AI-assisted editing (auto highlights, script-to-video) | Pro / Credits | ⛔ for now | Generative features need large models or cloud APIs; may come as an *optional* integration later | — |
| Generative avatars, AI images/video | Credits | ⛔ | Requires cloud services or proprietary models | — |

**Hardware guidance (measured on a 12-thread desktop CPU):** every feature above runs on CPU.
Captions with the `base` model transcribe about 2–3× faster than playback (`tiny` about 4×). A
voice-over takes about as long as the speech it makes. Background removal runs at roughly 5 frames a
second at 384 px. A GPU is not used yet. A GPU is optional and only speeds things up. Model downloads are
shown with their size and licence before downloading, and are stored in the user's app-data folder.

## 7. Effects and filters

| Feature | CapCut | FrameForge | Notes |
|---|---|---|---|
| Colour adjustments (brightness, contrast, saturation, temperature) | Free | ✅ | GPU shader, same path for export |
| Blur | Free | ✅ | |
| Vignette | Free | ✅ | |
| Filters / looks | Free / Pro (premium filters) | ✅ | 7 original looks, fine-tunable in the inspector |
| Glitch, RGB split, VHS, film grain | Free / Pro | ✅ | Original shaders. Effects apply before colour grading |
| Cinematic bars, light leaks, lens flare | Free / Pro | ✅ | Procedural, no stock footage |
| Camera shake, zoom pulse, flash | Free / Pro | ✅ | |
| Custom overlays (images, video, PNG with alpha) | Free | ✅ | Any image or video on an upper track, with blend modes |
| Effect stacking and ordering | Free | ✅ | Up to 16 per clip, reorderable |

## 8. Color grading

| Feature | CapCut | FrameForge | Notes |
|---|---|---|---|
| Exposure, contrast, saturation, temperature | Free | ✅ | Plus brightness, tint, highlights and shadows |
| HSL per-colour adjustment | Pro (some) | ✅ | Hue, saturation and lightness for eight colour ranges |
| Curves (RGB and per channel) | Pro / Varies | ✅ | Luma, red, green and blue; monotone cubic, baked to a lookup texture |
| Colour wheels (lift/gamma/gain) | Pro / Varies | ✅ | Shadows, midtones and highlights wheels with level |
| LUT import (.cube) | Free / Pro | ✅ | 3D .cube up to 65³ with intensity; per project, plus LUTs from My library and packs |
| Scopes (waveform, vectorscope) | Not available | ✅ | Waveform, RGB parade, vectorscope (75% targets, skin-tone line) and histogram of the rendered frame |

## 9. Exporting

Every option below is free, has no watermark and no length limit. Exports render through the same
engine as the preview; E2E tests check the output with ffprobe and compare exported frames with the
preview (mean difference under 1/255 in the current tests).

| Feature | CapCut | FrameForge | Notes |
|---|---|---|---|
| Export 720p / 1080p | Free (watermark can appear if Pro assets are used) | ✅ | WebCodecs encoding, streamed to disk |
| Export 2K / 4K | Pro | ✅ | 4K60 H.264 measured at about real time on the development machine |
| 50 / 60 fps | Pro | ✅ | |
| Custom resolution and frame rate | Free (limited) | ✅ | 480p–4K at the project's aspect; 24/25/30/50/60 fps |
| Codecs: H.264, HEVC, VP9, AV1; AAC, Opus | H.264/HEVC | ✅ | WebCodecs where the machine supports it; otherwise an FFmpeg fallback (tested). The dialog says which path it will use, or says plainly when a codec isn't available |
| Quality / bitrate control | Free / Pro | ✅ | Standard / High / Maximum, with a size estimate |
| Presets: TikTok, Reels, YouTube Shorts, YouTube | Free | ✅ | Presets only set resolution, fps and bitrate; no uploading |
| Export an in/out range | Free | ✅ | I and O on the timeline, then "In to out" in the dialog |
| Export audio only | Free | ✅ | WAV, or MP3 at 128/192/320 kbps (FFmpeg libmp3lame) |
| Export a single frame (PNG) | Free | ✅ | Full project resolution, same renderer |
| Subtitle export (SRT) | Free | ✅ | SRT and VTT. Burned-in captions come with the video export |
| No watermark, no time limit, no account | Pro only | ✅ (always, by design) | |
| Direct upload to TikTok/YouTube | Free | ⛔ | Needs platform accounts and API keys; out of scope |

## 10. Professional workflow tools

| Feature | CapCut | FrameForge | Notes |
|---|---|---|---|
| Proxy media | Free | ✅ | Automatic, transparent |
| Local, offline, private by default | No (account and cloud oriented) | ✅ | No telemetry, no sign-in |
| Keyboard-first editing (J/K/L, I/O, shortcuts) | Free | ✅ | Space, J/K/L shuttle, I/O range, S, Delete, arrows, Home/End, N, Ctrl+Z/Y/C/X/V/D/S/O/E, Shift+F |
| Asset library: transitions, effects, looks, text presets | Free / Pro | ✅ | Built-in sets |
| User assets: LUTs, fonts, stickers, presets, templates | Free / Pro | ✅ | My library (add files, save text styles and looks, save an edit as a template) and installable `.ffpack` asset packs; share your library as a pack |
| Templates | Free / Pro (most) | ✅ | 3 built-in originals plus templates from packs and your own; each media file becomes a slot to fill, and export waits until every slot is filled |
| Community plugins / effect packs | Not available | 🟡 | Declarative asset packs ✅ ([format guide](docs/packs/PACK_FORMAT.md)). Packs can't contain code or shaders, by design |
| Cloud sync / team collaboration | Pro (cloud space, teams) | ⛔ | Conflicts with the local-first design |
| Stock media library | Free / Pro (licensed) | ⛔ | Can't redistribute; users import their own |

---

## Roadmap

Ordered by the priorities set for the project: reliable core editing first, AI last. Decided
December 2026: **parity first, then launch**. No public release or launch content until Phase 9 is done. Each phase
ends with typecheck, lint, unit and E2E tests passing and this matrix updated.

| Phase | Theme | Ships |
|---|---|---|
| ✅ 1–4 | Foundation | Architecture, engine spike, import and playback, multi-track editing, keyframes, transitions, text, colour effects, looks, fades, golden-frame tests |
| ✅ 5 | Core complete | Export (presets for TikTok, Reels, Shorts and YouTube; custom resolution and fps; H.264/HEVC/VP9/AV1; up to 4K60, no watermark) · save/open, autosave, crash recovery · constant speed · freeze frame · extract audio · copy/paste/duplicate · J/K/L and I/O |
| ✅ 6 | Advanced editing and colour | Crop · masks · chroma key · blend modes · speed curves · reverse · markers · volume keyframes · keyframe graph editor · exposure, tint, HSL, curves, colour wheels · LUT import · replace clip · 10-minute playback memory soak (flat at about 580 MB; `npm run test:soak`) |
| ✅ 7 | Text, audio and effects | Subtitle track with SRT/VTT · caption templates · clip animation presets · motion blur · glitch/cinematic/shake effects · stickers · more transitions · noise reduction · voice effects · beat detection · sound-effect pack · silence removal · scene detection |
| ✅ 8 | Local AI pack (optional download) | Auto captions with word highlighting · text-to-speech · background removal · tracking · smart reframe · stabilization · speech enhancement · audio sync · subtitle translation |
| ✅ 9 | Library and extensibility | Asset-pack format and manager · MP3 audio export · Lottie stickers · user LUTs, fonts, stickers, presets · templates · compound clips · scopes · contributor guide for packs |
| ✅ 10 | Claude Code skill | `.claude/skills/frameforge-development` (rules, code map, recipes, pitfalls), tested on two real tasks · install guide in `docs/dev/claude-code-skill.md` |
| ✅ 11 | Docs and release builds | README, user guide, CONTRIBUTING, SECURITY · issue and PR templates · Windows installer with bundled FFmpeg, tested by installing it and running the E2E suite against the installed app · draft-release CI workflow (runs once the repository is on GitHub) |
| ✅ 12 | Brand and guide video | Logo set, lockups, social images and brand guide (`brand/`) · a 92-second step-by-step guide video (download from GitHub, install, first edit) built from real captures |
| ✅ 13 | Launch kit (drafts) | `marketing/`: strategy, Reddit plan with each community's rules and which to skip, social post drafts, two-week calendar. Nothing posted; the owner publishes. |

### Licensing guardrails for new features

- **Models:** bundle or offer only models whose weights allow redistribution and commercial use
  (MIT, Apache-2.0, BSD, CC-BY with attribution). Each model's licence and source are recorded
  in `THIRD_PARTY_NOTICES` before it ships. Non-commercial models such as RMBG-1.4 are excluded.
- **Fonts:** SIL Open Font License only.
- **Effects, transitions, stickers, sounds, templates, LUTs:** written or generated from scratch
  for FrameForge (CC0 or CC-BY), or user-imported. Nothing is taken from CapCut or any other
  product.
- **FFmpeg:** GPL build, which is compatible with FrameForge's GPL-3.0-or-later licence.

---

## Sources (CapCut tiers, checked December 2026)

- [CapCut — Is CapCut Pro free on PC?](https://www.capcut.com/resource/is-capcut-pro-free-on-pc)
- [CapCut Help — Export 2K/4K videos](https://www.capcut.com/help/export-videos-in-capcut)
- [CapCut Help — Why am I prompted to join Pro when exporting?](https://www.capcut.com/help/join-capcut-pro-for-exporting)
- [CapCut Help — Why am I prompted to purchase CapCut Pro?](https://capcut.com/help/why-prompted-to-purchase-capcut-pro)
- [Loopdesk — Is CapCut free? Free vs Pro](https://loopdesk.ai/blog/is-capcut-free)
- [BIGVU — CapCut Free vs Pro, 2026 restructure](https://bigvu.tv/blog/capcut-free-vs-pro-what-2026s-restructure-actually-gives-you/)
- [Activepieces — CapCut Pro price in 2026](https://www.activepieces.com/blog/capcut-pro-price-in-2026-free-vs-pro-limits-and-value)
- [fluxnote — CapCut AI features, free vs paid 2026](https://fluxnote.io/guides/capcut-ai-features-free-vs-paid-2026)
- [techharry — CapCut AI review, Nov 2026](https://www.techharry.com/2026/11/capcut-ai-review.html)
- [BRIA RMBG-1.4 model card (non-commercial licence)](https://huggingface.co/briaai/RMBG-1.4)
- [Kokoro-82M model card (Apache-2.0)](https://huggingface.co/hexgrad/Kokoro-82M)
