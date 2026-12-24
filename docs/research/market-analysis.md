# FrameForge — Market Analysis (Phase 1)

_Last updated: 2026-12-23. Facts marked (src) are cited at the bottom; everything else is analysis._

## 1. The question

Is there room for another free video editor on Windows, and if so, what must it do
better than what already exists?

## 2. The landscape

| Editor | Model | Strengths | Weaknesses that matter to creators |
|---|---|---|---|
| **CapCut (desktop)** | Freemium, closed, ByteDance | Fastest short-form workflow, templates, auto-captions, effects library | June 2025 ToS backlash over a perpetual, sublicensable licence on uploaded content (src); Pro reportedly ~$180/yr with 1080p export and auto-captions moved behind it (src, competitor-sourced: treat as indicative); account + cloud centric; availability uncertain in some regions |
| **DaVinci Resolve (free)** | Freemium, closed | Pro-grade colour, Fusion, Fairlight | Heavy GPU requirements, steep learning curve, overkill for a 30-second Short |
| **Clipchamp** | Freemium, Microsoft, web-based | Bundled with Windows, simple | Premium tiers for higher-end features, account required, browser-bound performance |
| **Shotcut** | GPL, Qt + MLT | Wide format support, mature | Dated, dense UI; non-obvious workflow for beginners; little short-form tooling |
| **Kdenlive** | GPL, Qt + MLT | Powerful, proxy editing, active | Linux-first; Windows UX rougher; intimidating panel layout |
| **OpenShot** | GPL, Qt + libopenshot | Simple, beginner-oriented | Long-standing reputation for sluggish preview and crashes on longer projects |
| **Olive** | GPL, C++ | Node-based, colour-managed | Still early alpha / "highly unstable" per its own README (src) |

## 3. What the gap actually is

The open-source editors are **general-purpose NLEs from the YouTube-landscape era**.
None is built around how most new creators now work:

1. **Vertical-first.** 9:16 is the default format for TikTok, Shorts and Reels, but every
   OSS editor treats it as a custom resolution.
2. **Animated captions are the edit.** Word-by-word highlighted captions are the single
   most-used "effect" in short-form video. In CapCut this is an auto-caption feature
   tied to its paid tier and cloud processing; in OSS editors it is a manual
   subtitle-file chore.
3. **Trust.** After the 2025 ToS episode, "your footage never leaves your PC, no account,
   no watermark" is a meaningful promise, not a slogan.
4. **Approachability.** Beginners abandon Shotcut/Kdenlive because the first screen asks
   them to understand bins, tracks and profiles before they can cut a clip.

## 4. Positioning

> **FrameForge — the private, open-source editor for short-form creators.**
> Vertical-first. Animated captions generated on your own PC. No account, no watermark,
> no cloud.

We are **not** trying to beat Resolve on colour or Kdenlive on breadth. We win a
specific job: _turn phone footage into a polished Short/TikTok/YouTube video in minutes,
for free, privately._

### Differentiators (ranked by how hard they are to copy and how much users care)

1. **Local auto-captions with animated styles** — speech-to-text via whisper.cpp (MIT)
   running on-device, then word-timed caption styles (pop, highlight, karaoke, bounce).
   This is our headline feature. _It ships only once it actually works end-to-end; until
   then marketing must not mention it._
2. **Preview = export, guaranteed.** One rendering engine draws both the live preview and
   the exported frames, so text, transitions and keyframes look identical in both. OSS
   editors frequently show preview/export mismatches.
3. **Format-first start screen.** "TikTok / Short / YouTube / Square" presets set
   resolution, frame rate and safe-area guides; the project resizes cleanly later.
4. **Beginner flow, pro depth underneath.** Magnetic main track by default, free
   multi-track when you need it, keyframes on every transform property.
5. **Modern, quiet dark UI** with an explicit design system.

## 5. Risks to the concept

| Risk | Mitigation |
|---|---|
| "Another OSS editor" fatigue | Lead every message with the captions + privacy job, not "free CapCut" |
| Comparing ourselves to CapCut by name | Fine in factual comparisons; never use CapCut branding, templates, or effect names |
| Users expect CapCut's huge effects/sticker library | Ship fewer, better effects; templates are project files users can share |
| whisper.cpp model size (~75–150 MB) | Download on first use with clear consent, never bundled silently |

## 6. Feature prioritisation

**Must (v0.1, the first public release)**
- Import video / image / audio (drag-drop), thumbnails, waveforms
- Multi-track timeline: move, trim, split, ripple delete, snapping, zoom
- Real-time preview with scrubbing; proxy generation for heavy footage
- Transform (position / scale / rotation / opacity / crop) with keyframes
- Text layers with styles and in/out animations
- Transitions: cross-dissolve, dip to black/white, slide, zoom, wipe
- Basic effects: brightness/contrast/saturation, blur, vignette
- Audio: volume with keyframes, fades, mute/solo track, waveform display
- Format presets (9:16, 16:9, 1:1, 4:5) and safe-area guides
- Export MP4 (H.264 + AAC) 720p/1080p/4K, 24/30/60 fps, with progress and cancel
- Undo/redo for every edit; autosave + crash recovery

**Should (v0.2)**
- Local auto-captions (whisper.cpp) + animated caption styles + SRT import/export
- Speed changes, freeze frame, reverse
- Template projects (intro, caption-heavy Short, listicle)
- Additional export: WebM/VP9, HEVC, GIF, audio-only

**Could (later)**
- Chroma key, LUTs, masks, audio ducking, beat markers, plugin effects, web version

**Won't (explicitly out of scope)**
- Cloud sync, accounts, stock libraries, AI generation features, mobile app

## Sources

- CapCut ToS coverage: [TechRadar](https://www.techradar.com/pro/popular-video-editing-app-capcut-wants-to-use-any-content-you-produce-for-free-forever-heres-what-you-should-know), [Digital Camera World](https://www.digitalcameraworld.com/tech/social-media/capcuts-new-terms-of-service-are-angering-the-internet-and-so-confusing-that-video-editors-are-asking-chatgpt-to-decipher-them), [Larry Jordan](https://larryjordan.com/articles/caution-capcut-changed-their-license-and-may-own-your-content/), [CapCut's own response](https://capcut.com/resource/about-capcut-terms-of-service)
- CapCut pricing/paywall claims (competitor-authored, indicative only): [Podcastle](https://podcastle.ai/blog/capcut-terms-of-service), [VEED](https://www.veed.io/learn/capcut-review); cloud storage removal: [TechCrunch](https://techcrunch.com/2024/07/12/capcut-will-stop-offering-free-cloud-storage-from-august-5)
- Olive status: [Wikipedia](https://en.wikipedia.org/wiki/Olive_(software))
