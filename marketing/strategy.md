# FrameForge launch strategy

Drafts for the owner. Nothing here has been posted. Every post goes out by hand from the owner's
own accounts, after the owner has re-read it.

## What we're launching

FrameForge 0.1.0: a free, open-source (GPL-3.0) video editor for Windows 10 and 11, aimed at
short-form creators (TikTok, Reels, Shorts). Download: https://github.com/Dristical/FrameForge/releases/latest

The things that are true, tested and worth saying:

- **No watermark, no subscription, no account, no paid tier.** Every feature is free.
- **Works offline.** No telemetry, analytics or update checks. The only network use is an optional
  AI model download the user starts.
- **Local AI.** Auto captions, translation, background removal, smart reframe, stabilisation, voice
  enhancement and text-to-speech run on the user's own PC, using open models.
- **A real editor.** Multi-track timeline, keyframes with a graph editor, titles and animated
  captions, colour grading with scopes, audio tools (noise reduction, beat detection, silence
  removal), export up to 4K60 in H.264, HEVC, VP9 or AV1.
- **Preview matches export.** Both use the same rendering engine.

## Positioning

One sentence: *A free, open-source video editor for Windows that does what short-form creators use
CapCut for, without the watermark, the subscription or the account.*

- "CapCut alternative" is allowed: it's a comparison people search for, and the feature matrix
  backs it up. Always pair it with "independent project, not affiliated with CapCut or ByteDance".
- **Never say** "someone open-sourced CapCut", "CapCut but free" (implies it's CapCut), or "better
  than CapCut". There's no mobile app and no Mac build: never imply either.
- **Never invent numbers.** No download counts, star counts, user counts or quotes until they exist,
  and then only real ones with a source.
- **Be upfront about limits:** version 0.1.0, unsigned installer (SmartScreen warning), Windows
  only, rough edges expected. Honesty here is the most persuasive thing we have.

## Disclose AI assistance

FrameForge was built with heavy help from an AI coding assistant (Claude), and the commit history
shows it. Say so plainly when asked, and in the posts below wherever a community cares. Several
communities ban or restrict AI-built projects (see `reddit.md`); posting there anyway and getting
caught would cost far more than the reach is worth.

## Audiences, in order of priority

1. **Short-form creators on Windows** who are tired of watermarks, paywalls or accounts. Biggest
   audience, least interested in "open source" as such. Lead with *free, no watermark, works
   offline*, and show the editor in motion.
2. **Privacy-minded and FOSS users.** Lead with *offline, no telemetry, local AI, GPL-3.0*.
3. **Developers.** Lead with the engineering: WebCodecs + WebGL2 engine, preview = export, local
   models through ONNX and whisper. These are the likeliest contributors.

## Channels

| Channel | Audience | Approach |
|---|---|---|
| GitHub (README, release notes, Discussions) | all | The home base. Every post links here. |
| Hacker News (Show HN) | developers, FOSS | One post, on a weekday morning US time, with the owner around all day to answer. |
| Reddit | creators, FOSS, Windows | Only communities whose rules allow it; see `reddit.md`. |
| YouTube | creators | The 92-second guide video now; vertical Shorts cut from the same footage. |
| TikTok, Instagram Reels | creators | Vertical clips made *in FrameForge* (that is the demo). |
| X, Bluesky, Mastodon | developers, FOSS, creators | Launch thread, then short build-in-public updates. |
| AlternativeTo | people searching "CapCut alternative" | List FrameForge with honest tags (Windows, free, open source, offline). |

## Launch sequence

1. **Before day 1** (owner): set the GitHub social preview (`brand/social/github-social-preview-1280x640.png`),
   turn on GitHub Discussions, upload the guide video to YouTube, check CI is green, and check each
   Reddit community's rules again on the day (they change; r/opensource changed in October 2026).
2. **Day 1:** GitHub release announcement, X/Bluesky/Mastodon thread, YouTube video.
3. **Day 2:** Show HN.
4. **Days 3–10:** Reddit, one community per day at most, each post written for that community.
5. **Ongoing:** reply to every issue and comment within a day; ship a 0.1.x with the first real
   bug fixes and say what changed and who reported it (with their permission).

The day-by-day plan is in `content-calendar.md`; post texts are in `social-posts.md` and `reddit.md`.

## What success looks like (measured, not promised)

Track honestly, weekly, from sources the owner can see: GitHub stars, release download counts
(the API reports `download_count` per asset), issues opened, contributors, and video views.
There are no targets to announce publicly. The goal for the first two weeks is *useful bug
reports*: they make 0.1.1 better and show real people use it.

## Risks and replies

| Risk | Plan |
|---|---|
| "It's just a CapCut clone" | It's an independent editor with its own design and engine; the comparison is about what creators do with it. Link the feature matrix, including what's missing. |
| SmartScreen scares people off | Explain it before they hit it (README, video step 3). Code signing is the real fix; mention it's planned only once it's actually planned. |
| "AI-generated slop" | Disclose the AI help, then point at what matters to a user: 175 unit tests, Playwright end-to-end tests, CI, and a working installer. Invite them to try it. |
| A bug in a launch thread | Thank them, open an issue, link it, fix it, reply when it ships. |
| Brigading or upvote requests | Never ask anyone to upvote. HN and Reddit both penalise it. |
