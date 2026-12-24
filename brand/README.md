# FrameForge brand kit

Everything here is generated from source by `node scripts/build-brand.ts` (run from `app/`).
Edit the script, not the PNGs. The logo geometry matches `app/src/ui/brand/LogoMark.tsx` and the
app icon (`scripts/make-icon.ts`).

The brand assets are licensed with the project (GPL-3.0). Using the name and logo to refer to
FrameForge, for example in a review, tutorial or news post, is welcome. Don't use them in a way
that suggests your product or build is the official one.

## What's here

| File | Use |
|---|---|
| `logo/mark.svg` | The mark: the FF built from timeline clip bars, in a film frame. Default logo |
| `logo/mark-small.svg` | Simplified mark (no perforations, flat gold) for 32 px and smaller |
| `logo/glyph-gold.svg` / `-white` / `-black` | The FF alone, for placing on a photo or a coloured background |
| `logo/lockup-horizontal-on-dark.svg` / `-on-light` | Mark and wordmark side by side. Use it when there's room |
| `logo/lockup-stacked-on-dark.svg` / `-on-light` | Mark above the wordmark, for square spaces |
| `logo/png/` | PNGs of all of the above (transparent): marks 16–1024 px, lockups 128 and 512 px tall |
| `social/github-social-preview-1280x640.png` | GitHub repository social preview (Settings → General → Social preview) |
| `social/readme-banner-1600x500.png` | Top of the README |
| `social/avatar-800.png` | Profile picture for social accounts (safe inside a circle crop) |
| `social/x-header-1500x500.png` | X / Twitter header (the profile photo covers the bottom left) |
| `social/youtube-banner-2560x1440.png` | YouTube channel banner (text inside the 1546 × 423 safe area) |

`videos/guide-script.md` is the step-by-step guide video (download from GitHub, install, first edit): its script, what's
captured and how to rebuild it. The video itself is attached to the GitHub release rather than kept in git.

The SVG lockups embed Instrument Sans (SIL OFL 1.1), so they look right without the font installed.

## Using the logo

- **Clear space:** keep empty space around the logo at least a quarter of the mark's height.
- **Minimum size:** mark 16 px (use `mark-small` up to 32 px); lockup 24 px tall.
- **Backgrounds:** the mark has its own graphite tile and works on any background. On a photo,
  use a glyph only where the background is calm and the contrast is clear.
- **Don't** recolour the mark, stretch it, add effects (shadows, outlines, glows), rotate it, or
  rebuild the wordmark in another font.

## Colour

Graphite with one accent. Gold means *now*: the playhead, the primary action, the logo. Don't use
it for decoration.

| Name | Hex | Use |
|---|---|---|
| Graphite | `#121318` | Backgrounds |
| Surface | `#1E2028` | Raised areas, the mark's tile |
| Line | `#383C4A` | Borders, film perforations |
| Text | `#ECEEF3` | Headlines on dark |
| Text 2 | `#A2A7B6` | Body text on dark |
| Heat (gold) | `#F4B740`, gradient `#FFD27A → #F4B740 → #E0861F` | The accent |
| Clip colours | video `#3D63A8`, audio `#2B7F6A`, text `#7A4F9E`, caption `#8A6A2C` | The timeline motif |

## Type

One family: **Instrument Sans** (variable, SIL OFL). Headlines are condensed (width 84%, weight
680, tracking −2.2%). The wordmark is width 92%, weight 640, tracking −1%. Body text is normal
width, weight 440.

## Motif

The timeline strip (rows of clip bars in the clip colours, crossed by the gold playhead) is the
editor itself. Use it to fill wide formats. It's drawn by `timeline()` in the build script, with a
fixed seed so it's the same every build.

## Words

FrameForge is described as what it is. Use these:

- "A free, open-source video editor for Windows, made for TikTok, Reels and Shorts."
- "A free, open-source CapCut alternative for Windows." (naming CapCut for comparison is fine)
- "Someone just open-sourced a free CapCut alternative." (the hook for short videos: true, because
  the thing open-sourced is an *alternative*; pair it with "not affiliated with CapCut" on screen)
- "No watermark, no subscription, no account. Your footage stays on your PC."
- "Auto captions, voice-over, background removal and more run locally with open AI models."

Don't say or imply:

- That FrameForge is CapCut, is made by or affiliated with CapCut or ByteDance, or contains their
  code ("someone open-sourced CapCut" is false).
- That it runs on Mac, Linux, iPhone or Android. It's Windows only.
- Numbers you can't link to: downloads, users, stars, ratings, reviews.
- Features that aren't in the current release. Check `CAPCUT_FEATURE_MATRIX.md`.
