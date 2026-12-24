# Two-week content calendar

Day 1 is whichever weekday the owner picks; Day 2 (Show HN) should land on a Tuesday, Wednesday
or Thursday. Every item is posted by the owner by hand. "Make" items are work to do first; nothing
marked *make* exists yet. Post texts: `social-posts.md` and `reddit.md`.

**Reddit needs an account old enough for each community** (often a year). Until yours qualifies,
skip the Reddit rows and post a short video that day instead. Ready-made shorts are on the v0.1.0
release: `FrameForge-short-captions.mp4`, `-silence.mp4`, `-export.mp4`.

## Before Day 1 (owner checklist)

- [ ] CI green on main (GitHub → Actions)
- [ ] Repo Settings → Social preview → upload `brand/social/github-social-preview-1280x640.png`
- [ ] Repo Settings → Features → turn on Discussions; pin a "Feedback on 0.1.0" thread
- [ ] Upload the guide video to YouTube (title, description and timestamps in `social-posts.md`)
- [ ] Set profile images and banners from `brand/social/` on the accounts you'll use
- [ ] Re-read `marketing/strategy.md` → "Positioning"

## Week 1: launch

| Day | Channel | Item | Notes |
|---|---|---|---|
| 1 | GitHub | Pin the release; open the Discussions feedback thread | |
| 1 | YouTube | Publish the guide video | Link it in the README (already linked as MP4) |
| 1 | X | Launch thread (6 posts) | Attach the guide video or a 20 s cut |
| 1 | Bluesky, Mastodon | Launch posts | |
| 2 | Hacker News | Show HN | Weekday morning US Eastern; stay all day to answer |
| 2 | X, Bluesky | Short post linking the Show HN thread | Don't ask for upvotes |
| 3 | Reddit | Post 1 → r/coolgithubprojects | Check rules first |
| 3 | LinkedIn | Launch post | |
| 4 | Reddit | Post 2 → r/SideProject | Check rules first |
| 5 | TikTok, Reels, Shorts | Publish the captions short (`FrameForge-short-captions.mp4`) | Caption in `social-posts.md` |
| 5 | GitHub | Triage every issue so far; label `bug` / `good first issue` | |
| 6 | Reddit | Post 3 → r/software *or* a Windows sub, if rules allow | One only |
| 6 | AlternativeTo | Submit the listing | |
| 7 | X, Bluesky, Mastodon | Week-one recap: what people reported and what's being fixed | Real numbers only, from GitHub; skip numbers if small and say what you learned instead |

## Week 2: follow-through

| Day | Channel | Item | Notes |
|---|---|---|---|
| 8 | — | *Make* S2 (background removal) with real footage of a person | Optional; skip if the result isn't good |
| 8 | X, Bluesky | Build-in-public post: one technical decision (preview = export) | |
| 9 | TikTok, Reels, Shorts | Publish S2 | |
| 9 | TikTok, Reels, Shorts | Publish the export short (`frameforge-short-export.mp4`) | r/freesoftware was dropped: it removes AI-built software |
| 10 | GitHub | Ship 0.1.1 with the first fixes, if there are any worth shipping | Follow `docs/dev/building-and-releasing.md` |
| 10 | X, Bluesky, Mastodon | 0.1.1 release post, naming fixes (credit reporters who agree) | |
| 11 | TikTok, Reels, Shorts | Publish the silence short (`FrameForge-short-silence.mp4`) | |
| 11 | Creator subs | Post 4, only in a designated promotion/tools thread | |
| 12 | X, Bluesky | Build-in-public: local AI on open models, how models are verified | |
| 13 | TikTok, Reels, Shorts | Publish S5 (beat cuts) if made, or repost the best-performing short to the platform it did worst on | |
| 14 | All | Two-week recap; ask what to build next (link Discussions) | Honest numbers from GitHub only |

## Every day

- Reply to issues, Discussions and comments within a day.
- Note real feedback (with links) in a private log; it decides what 0.1.1 fixes.
- If a post breaks a community's rules after all, delete it and apologise to the mods.
