# Reddit campaign

Drafts only. The owner posts by hand from their own account.

## How the rules were checked, and what that means

**Account age:** many of these communities only accept posts from accounts older than a set age
(the owner reports a one-year minimum) or above a karma threshold. If the account doesn't qualify,
skip Reddit entirely; the calendar's Reddit days then go to the short videos instead.

Reddit blocks automated access, so I couldn't read the subreddits' rule pages directly. What's
below comes from news coverage and public mirrors of the sidebars (sources at the end). **Before
each post, open `reddit.com/r/<name>/about/rules`, read the pinned posts, and confirm the post
fits.** Rules change: r/opensource changed its rules in October 2026.

| Community | What we found | Status | Plan |
|---|---|---|---|
| r/opensource | Since 24 Oct 2026: projects built with AI are banned, and promoted projects need a year of maintenance, a community and 3+ contributors. Self-promotion under 10% of activity. | **Found in news coverage. FrameForge doesn't qualify** (built with AI help, 0.1.0). | **Don't post.** Revisit only if the rules change. |
| r/VideoEditing | The sidebar says software questions go in the monthly thread; posts on software in the main feed are removed. Self-promotion is reported as not allowed. | Seen in a sidebar mirror; the self-promotion rule isn't confirmed. | At most, a plain, disclosed comment in the monthly thread **only** if someone asks for a free Windows editor. No top-level post. |
| r/editors | "No self-promotion." Professional editors. | Seen in a sidebar mirror. | **Don't post.** |
| r/coolgithubprojects | Exists to share GitHub projects. | Rules not verified. | Post 1 below. |
| r/SideProject | For makers sharing projects. Reported to have few written rules. | Rules not verified. | Post 2 below. |
| r/software | General software discussion. | Rules not verified; may restrict self-promotion. | Check rules. If allowed, post 3. |
| r/windows, r/Windows11 | Windows users. Some Windows subs restrict self-promotion to threads. | Rules not verified. | Check rules. If allowed, post 3 (tightened for Windows). |
| r/NewTubers, r/youtubers, r/TikTokCreators | Creators; usually self-promotion only in designated threads. | Rules not verified. | Only in a designated promotion/tools thread, if one exists. Post 4. |
| r/freesoftware | Its bot requires the repo, the FSF licence, a licence link and whether AI was used, and asks readers to report posts about AI-built software. | **Seen first-hand (the owner's post, Dec 2026). FrameForge doesn't qualify.** | **Don't post.** If a post is already up, answer the bot truthfully or delete it. |

For every community:
- **Check for an AI-project rule.** If there is one and FrameForge falls under it, don't post.
- **Disclose** that you made it and that it was built with an AI coding assistant.
- One community per day at most; never cross-post the same text.
- Stay in the thread for the first few hours. Reply to criticism with facts, not defence.
- Never ask for upvotes, and never use a second account.

---

## Post 1: r/coolgithubprojects

**Title:** FrameForge: a free, open-source video editor for Windows, for TikTok/Reels/Shorts (GPL-3.0)

> I've been building FrameForge, a video editor for short-form video on Windows. 0.1.0 is the first
> public release.
>
> - Multi-track timeline, keyframes, titles and animated captions, colour grading with scopes,
>   export up to 4K60 (H.264, HEVC, VP9, AV1)
> - No watermark, no account, no subscription; it works offline with no telemetry
> - Optional local AI (captions, background removal, smart reframe, stabilisation, voice-over)
>   using open models that run on your PC
>
> Stack: Electron + React + TypeScript, a WebCodecs/WebGL2 engine (the preview and the export use
> the same renderer), FFmpeg as a fallback.
>
> Disclosure: I built it with a lot of help from an AI coding assistant. It has unit tests,
> end-to-end tests and CI, but it's 0.1.0, so expect rough edges. Bug reports are very welcome.
>
> Repo and download: https://github.com/Dristical/FrameForge

## Post 2: r/SideProject

**Title:** I built a free video editor for Windows because I was tired of watermarks and subscriptions

> FrameForge is a desktop video editor for short-form creators: vertical canvas, timeline, captions,
> grading, export presets for TikTok/Reels/Shorts. Every feature is free, there's no account, and
> it never phones home.
>
> The part I'm proudest of: AI tools like auto captions and background removal run locally on open
> models, so your footage never leaves your PC.
>
> What I learned: getting the preview to match the export exactly meant building one render path
> for both. Every early bug I had was a place where they disagreed.
>
> It's 0.1.0 and the installer isn't code-signed yet, so Windows will show a SmartScreen warning.
> I built it with heavy help from an AI coding assistant, and I'm here to answer questions.
>
> 90-second walkthrough and download: https://github.com/Dristical/FrameForge

## Post 3: r/software / r/windows / r/Windows11 (if allowed)

**Title:** FrameForge 0.1.0: free, open-source video editor for Windows 10/11, no account or watermark

> Made this for people who edit short videos on a Windows PC. It installs per user (no admin
> rights), works offline, and has no telemetry or update checks.
>
> What's in it: timeline editing, titles and captions, colour tools, audio cleanup, export up to
> 4K60. Optional local AI tools download their models only when you ask.
>
> Heads-up: the installer isn't code-signed yet, so SmartScreen will say "Windows protected your
> PC"; click More info, then Run anyway. The SHA-256 is on the release page if you want to check
> the file.
>
> I'm the developer (built with an AI coding assistant). Feedback and bug reports welcome:
> https://github.com/Dristical/FrameForge

## Post 4: creator communities (only in a promotion/tools thread)

> Free option if you edit on Windows: FrameForge, an open-source editor I made. Vertical canvas,
> auto captions that run on your own PC, export presets for TikTok/Reels/Shorts, no watermark and
> no account. It's new (0.1.0), so tell me what breaks. https://github.com/Dristical/FrameForge

## Post 5: r/freesoftware (not used: AI-built software is removed there)

**Title:** FrameForge: a GPL-3.0 video editor for Windows with local, open-model AI tools

> FrameForge is free software (GPL-3.0-or-later). It bundles FFmpeg (GPL build; source location
> is in the install folder) and uses open models for captions, translation, background removal and
> voice-over, all run locally. No telemetry, no account, no network use unless you download a model.
>
> Windows only for now. Built with the help of an AI coding assistant; I'm happy to talk about how.
> https://github.com/Dristical/FrameForge

---

## Replies to expect

- **"Why Windows only?"** That's where the target users are, and testing one platform properly beat
  testing three badly. The engine is web tech, so other platforms aren't ruled out, but nothing is
  promised.
- **"Isn't this just CapCut?"** It's independent and has its own code, design and engine. The
  comparison is about the jobs it does, and the feature matrix lists what's missing too.
- **"Why is it 240 MB?"** It bundles Electron and a full FFmpeg build so it works offline out of
  the box.
- **"Did AI write this?"** A lot of it, with an AI assistant, reviewed and tested. Point at the tests
  and CI, and invite them to try it.

## Sources

- [Help Net Security: r/opensource bans AI projects](https://helpnetsecurity.com/2026/10/26/reddit-r-opensource-ai-ban)
- [WinBuzzer: r/opensource bans AI-assisted projects](https://winbuzzer.com/2026/10/27/reddits-open-source-forum-bans-ai-assisted-projects-xcxwbn/)
- [Runtime Wire: a year of maintenance required for promotion](https://runtimewire.com/article/r-opensource-bars-ai-projects-and-requires-a-year-of-maintenance-for-promotion)
- [r/VideoEditing sidebar (mirror)](https://lr.in.psf.lt/r/VideoEditing/about/sidebar)
- [r/editors (mirror)](https://redlib.astrial.org/r/editors/hot)
- [r/sideprojects rules post (mirror)](https://redlib.hackliberty.org/r/sideprojects/comments/1ld5xve/my_side_project_rsideprojects_new_rules_and_an)
- [Show HN guidelines](https://news.ycombinator.com/showhn.html)
