# Social posts

Drafts. The owner posts each one by hand. Links: repo `https://github.com/Dristical/FrameForge`,
latest download `https://github.com/Dristical/FrameForge/releases/latest`. Images are in
`brand/social/`. The guide video is `FrameForge-guide.mp4` on the v0.1.0 release.

Rules for every post: no invented numbers or quotes, no mobile or Mac, no unreleased features,
"not affiliated with CapCut" wherever CapCut is named.

## Show HN (day 2)

**Title:** Show HN: FrameForge – a free, open-source video editor for Windows with local AI

> FrameForge is a desktop editor for short-form video (TikTok, Reels, Shorts). It's GPL-3.0, has
> no account, no watermark and no telemetry, and works offline.
>
> Technical bits that might interest HN:
> - The preview and the export use the same render path (WebCodecs decode → WebGL2 compositor), so
>   what you see is what you get. FFmpeg is the fallback for codecs the browser can't decode.
> - Every edit is an undoable command on an immutable document; time is integer microseconds.
> - AI tools run locally: whisper.cpp through FFmpeg for captions, ONNX models for background
>   removal and text-to-speech. Models are pinned to fixed revisions, checked against their expected
>   size (and SHA-256, for most), and only downloaded when you ask.
>
> I built it with a lot of help from an AI coding assistant, then tested it with unit and
> Playwright end-to-end tests that drive the real app and check the exported files.
>
> It's 0.1.0, Windows only, and the installer isn't code-signed yet. I'd love bug reports and
> honest criticism.

URL field: `https://github.com/Dristical/FrameForge`. Post on a weekday morning (US Eastern), then
stay around all day. Don't ask anyone to upvote.

## X / Twitter launch thread (day 1)

1. I made a free, open-source video editor for Windows. No watermark, no subscription, no account.
   It's called FrameForge, and 0.1.0 is out today. 🧵 [attach: guide video or a 20 s cut]
2. It's built for short-form: vertical canvas, multi-track timeline, titles and captions, colour
   grading, and export presets for TikTok, Reels and Shorts, up to 4K60.
3. The AI tools run on your PC, using open models: auto captions, translation, background removal,
   smart reframe, stabilisation, voice-over. Your footage never leaves your computer.
4. No telemetry, no update checks. It works offline. The only time it goes online is when you
   choose to download an AI model.
5. Honest bits: it's 0.1.0, Windows 10/11 only, and the installer isn't signed yet, so SmartScreen
   will warn you. I built it with heavy help from an AI coding assistant.
6. It's GPL-3.0 and free forever. Download it, break it, and tell me what broke:
   https://github.com/Dristical/FrameForge

## Bluesky (day 1)

> FrameForge 0.1.0 is out: a free, open-source (GPL-3.0) video editor for Windows, made for
> TikTok/Reels/Shorts. No watermark, no account, no telemetry. Captions, background removal and
> voice-over run locally on open models. Built with an AI coding assistant. Feedback welcome.
> https://github.com/Dristical/FrameForge

## Mastodon (day 1; add #FOSS #VideoEditing #Windows)

> I've released FrameForge 0.1.0, a GPL-3.0 video editor for Windows aimed at short-form creators.
> It works offline, has no telemetry or account, and its AI tools (captions, translation,
> background removal, TTS) use open models that run locally, downloaded only on request.
> Disclosure: built with an AI coding assistant, covered by unit and end-to-end tests.
> https://github.com/Dristical/FrameForge #FOSS #VideoEditing #Windows

## LinkedIn (day 3)

> I've released my first open-source desktop app: FrameForge, a free video editor for Windows built
> for short-form creators.
>
> Three decisions shaped it:
> 1. One render path for preview and export, so the file you export always matches what you saw.
> 2. Local AI on open models, so captions and background removal work offline and keep footage private.
> 3. Everything free, with no account. It's GPL-3.0.
>
> I built it with an AI coding assistant, and the most useful thing I learned was how much the tests
> mattered: Playwright tests that drive the real app and inspect the exported video caught bugs that
> reading the code never would.
>
> It's 0.1.0 and Windows only. If you edit video, I'd value your feedback:
> https://github.com/Dristical/FrameForge

## YouTube: the guide video

**Title:** How to download FrameForge and make your first edit (free video editor for Windows)

**Description:**
> FrameForge is a free, open-source video editor for Windows 10 and 11, made for TikTok, Reels and
> Shorts. No watermark, no subscription, no account.
>
> Download: https://github.com/Dristical/FrameForge/releases/latest
>
> 0:00 Intro
> 0:07 Step 1: Open the GitHub page
> 0:16 Step 2: Download the installer
> 0:23 Step 3: Open it (SmartScreen warning)
> 0:33 Step 4: Install
> 0:42 Step 5: Pick a shape
> 0:49 Step 6: Import your clips
> 0:53 Step 7: Edit on the timeline
> 1:04 Step 8: Add a title
> 1:13 Step 9: Export
>
> FrameForge is an independent project, not affiliated with CapCut or ByteDance. The sample clips
> in this video are generated; the narration is FrameForge's own local text-to-speech voice.

Thumbnail: start from `brand/social/youtube-banner-2560x1440.png` artwork, or a frame from the
title step. Times come from the assembly log. YouTube only turns timestamps into chapters when each is at least 10 s, so several short steps mean these will show as clickable timestamps rather than chapters.

## Short vertical videos (TikTok, Reels, Shorts)

Three are ready: `FrameForge-short-captions.mp4`, `-silence.mp4` and `-export.mp4` on the v0.1.0
release (16 s, 1080×1920). Each opens on the hook "Someone just open-sourced a free CapCut
alternative", shows one feature recorded in the real app, and ends on the download card. S2 and
S5 aren't made yet; make them *in FrameForge* with real footage.

| Ready file | Caption |
|---|---|
| captions | Someone just open-sourced a free CapCut alternative 👀 Type a script, get a voice-over and word-by-word captions, all on your own PC. Free on GitHub: github.com/Dristical/FrameForge |
| silence | Someone just open-sourced a free CapCut alternative. One click cuts the pauses out of your clip. Free, no watermark: github.com/Dristical/FrameForge |
| export | Someone just open-sourced a free CapCut alternative. Export for TikTok, Reels or Shorts with no watermark, ever. github.com/Dristical/FrameForge |

On TikTok and Instagram, links in captions aren't clickable; put the repo link in your bio.
Add #videoediting #capcutalternative #opensource #windows if you use hashtags.

| # | Idea (15–30 s) | Caption |
|---|---|---|
| S1 | Screen recording: import a clip, auto captions appear, export. | Free auto captions that run on your own PC. No watermark. FrameForge, link in bio. |
| S2 | Background removal on a talking-head clip, before/after. | Background removal with no upload and no account. Free and open source. |
| S3 | Silence removal on a rambling clip, timeline shrinking. | Cut the pauses out of a talking video in one click. Free editor for Windows. |
| S4 | The export dialog with presets, ending on a clean frame: "no watermark". | Export for TikTok, Reels or Shorts. No watermark, ever. |
| S5 | Beat detection: markers on the beat, cuts snapping to them. | Cuts that land on the beat, in a free editor. |

Before filming S1–S5, try each tool on the footage you'll use. If a result isn't good, pick a
different clip or skip that video: never edit the output to look better than the tool made it.

## AlternativeTo listing

- **Name:** FrameForge · **Platforms:** Windows · **Licence:** Open source (GPL-3.0), free
- **Description:** Free, open-source video editor for short-form creators. Multi-track timeline,
  captions, colour grading, local AI tools on open models, export up to 4K60. No watermark,
  account or telemetry. Independent project, not affiliated with CapCut.
- **Tags:** video-editor, offline, privacy, no-watermark, auto-captions
- Suggest as an alternative to CapCut (Windows) only; the owner submits it from their own account.
