# FrameForge Design System

Source of truth: `app/src/ui/styles/tokens.css`. This page explains the intent behind the tokens.

## Idea

An editing tool should disappear behind the footage. FrameForge uses a cool graphite interface so
skin tones and colour grades read correctly, and spends its single accent, **molten gold ("heat")**,
on whatever is live right now: the playhead, the primary action, keyboard focus, the selected item.
If something is gold, you can act on it.

## Colour

| Token | Value | Use |
|---|---|---|
| `--ff-bg` | `#121318` | App background between panels |
| `--ff-surface-1` | `#17191f` | Panels |
| `--ff-surface-2` | `#1e2028` | Inputs, tracks, raised controls |
| `--ff-surface-3` | `#262935` | Hover / pressed |
| `--ff-canvas` | `#0a0a0c` | Behind the preview frame |
| `--ff-text` / `-2` / `-3` | `#eceef3` / `#a2a7b6` / `#6c7182` | Primary, secondary, tertiary text |
| `--ff-heat` | `#f4b740` | The accent (gradient `#ffd27a → #f4b740 → #e0861f` for primary buttons and the logo) |

Clip colours identify media type on the timeline: video (steel blue), audio (teal), text (plum),
image (slate). Each has a muted fill and a brighter edge token.

## Typography

One family: **Instrument Sans Variable** (SIL OFL, bundled locally). Its width axis does two jobs:
normal width for UI text, **82% condensed** for timecode, ruler labels and dimensions, so dense
numeric information stays compact without switching to a monospace face. Tabular numerals are on
globally so timecode never jitters.

Scale (px): 11 · 12 · **13 (base)** · 15 · 20 · 28 · 40. Weights: 420 regular, 540 medium, 660 bold.

## Space, radius, elevation, motion

- 4 px grid (`--ff-space-1` … `--ff-space-12`).
- Radius follows hierarchy: clips 3, controls 5, panels 8, dialogs/start frames 14.
- Shadows only on floating layers (menus, dialogs). Panels are separated by tone, not shadow.
- Motion: 120 / 200 / 360 ms with an ease-out curve; responds to user action. The only ambient
  motion is the start-screen entrance. `prefers-reduced-motion` zeroes all durations.

## Components (app/src/ui/components)

| Component | Notes |
|---|---|
| `Button` | `primary` (gold, one per view), `secondary`, `ghost`; `large` size. Disabled primary turns neutral |
| `IconButton` | Requires `label` (accessible name + tooltip, include shortcut). `active` state turns gold |
| `Panel` | Titled region with optional actions; tone-separated, 8 px radius |
| `EmptyState` | Says what will appear and how; never decorative |
| `Splitter` | Pointer + keyboard resizable panel divider |

## Signature element

The start screen draws each format as a frame at its **true aspect ratio** with its platform safe area,
so choosing a format is choosing a shape rather than reading a list.
