# FrameForge asset packs

An asset pack adds stickers, LUTs, fonts, sounds, text styles, looks and templates to FrameForge's
library. A pack is a `.ffpack` file: a zip archive with a `pack.json` manifest and the files it
lists. Packs contain data only. FrameForge never runs code from a pack.

Install a pack from the **Packs** tab (*Install a pack (.ffpack)…*). Its items then show up in the
Stickers, Audio, Text and Effects tabs, in the LUT list on the Colour tab, in the font list, and on
the start screen (templates). Removing a pack deletes its files. A project that still uses one of
its stickers, sounds or LUTs reports those files as missing when it opens.

A working example with every item type is in [`example-pack/`](example-pack/).

## Making a pack

1. Make a folder with a `pack.json` and your files (subfolders are fine).
2. Build it. This runs the same checks FrameForge runs when installing:

   ```
   cd app
   node scripts/build-pack.ts path/to/your-pack            # writes <id>-<version>.ffpack
   node scripts/build-pack.ts path/to/your-pack out.ffpack
   ```

3. Install the `.ffpack` in FrameForge and try every item.

You can also build a pack inside FrameForge. Put files and saved styles in **My library** (Packs
tab), then use *Share my library as a pack…*.

## `pack.json`

```json
{
  "format": "frameforge-pack",
  "formatVersion": 1,
  "id": "sunny-stickers",
  "name": "Sunny stickers",
  "version": "1.0.0",
  "author": "Your name",
  "licence": "CC0-1.0",
  "description": "Optional, up to 400 characters",
  "homepage": "https://example.org (optional)",
  "items": [ ... ]
}
```

| Field | Rules |
|---|---|
| `id` | Lowercase letters, digits, `.`, `-`, `_`; up to 64 characters. Installing a pack with the same id replaces the old one. `my-library` is reserved. |
| `version` | `major.minor.patch`, e.g. `1.2.0`. |
| `licence` | An [SPDX identifier](https://spdx.org/licenses/) covering everything in the pack, e.g. `CC0-1.0`, `CC-BY-4.0`, `OFL-1.1` (fonts), `MIT`. |
| `items` | Up to 2000. Each `id` must be unique within the pack. |

### Items with a file

Every file item has `id`, `type`, `name` and `file`. `file` is a relative path inside the pack, with
forward slashes and no `..`.

| `type` | File types | Notes |
|---|---|---|
| `sticker` | `.png`, `.webp`, `.json` (Lottie) | PNG/WebP with transparency are placed as images. Lottie animations are drawn into a cut-out video when first used. Animations shorter than 3 s repeat to fill 3 s. |
| `lut` | `.cube` | 3D LUT, up to 65³. |
| `font` | `.ttf`, `.otf`, `.woff`, `.woff2` | Optional `weight` (100–900). Fonts must allow redistribution (e.g. OFL). |
| `sound` | `.wav`, `.mp3`, `.ogg`, `.flac`, `.m4a` | Placed on an audio track. |
| `template` | `.fftemplate` | A template saved from FrameForge (*Save this edit as a template* in My library). Optional `description`. |

### Items without a file

**Text style.** Shows in the Text tab and adds a text clip with this style:

```json
{
  "id": "punch-title", "type": "textStyle", "name": "Punch title", "sample": "BIG NEWS",
  "style": {
    "font": "anton", "size": 120, "weight": 400, "color": "#FFFFFF", "align": "center",
    "outlineColor": "#111111", "outlineWidth": 10, "box": false, "boxColor": "#000000", "shadow": true
  },
  "animIn": { "type": "pop", "duration": 300000 },
  "animOut": { "type": "fade", "duration": 250000 }
}
```

`font` is one of the bundled fonts (`instrument`, `anton`, `lora`, `caveat`) or `pack:self/<font item id>`
for a font in the same pack. Animation `type` is `none`, `fade`, `pop`, `slideUp` or `typewriter`.
Durations are in microseconds (1 s = 1000000).

**Look.** Shows in the Effects tab and applies colour and effect settings to the selected clips:

```json
{
  "id": "golden-hour", "type": "look", "name": "Golden hour",
  "effects": { "brightness": 0.02, "contrast": 0.1, "saturation": 0.12, "temperature": 0.3, "blur": 0, "vignette": 0.25 },
  "grade": { "highlights": -0.1, "shadows": 0.08 }
}
```

`effects` values run from −1 to 1 (`blur` and `vignette` from 0 to 1). `grade` is optional and can
set `exposure`, `tint`, `highlights`, `shadows` and the `lift`, `gamma` and `gain` wheels
(`{ "x": 0, "y": 0, "level": 0 }`).

## Lottie stickers

- FrameForge plays Lottie with lottie-web's canvas renderer **without expressions**. An animation
  that relies on expressions installs, but it won't move as intended. `build-pack.ts` warns about
  this.
- Build animations from shape layers. Image files the animation references from outside the JSON
  are never fetched, so those parts come out blank.
- The sticker is rendered at 512 px on its longest side at the animation's frame rate (up to 60 fps),
  for up to 30 s.

## Limits

An archive is refused before anything is written if any of these are broken:

| Limit | Value |
|---|---|
| Archive size | 300 MB |
| Unpacked size | 500 MB |
| Single file | 100 MB |
| Files | 1000 |
| Path depth | 5 levels (folders plus file name) |
| Allowed extensions | the file types above, plus `.json`, `.md`, `.txt` |

The archive may also wrap everything in one top-level folder, which is what most zip tools produce
when you compress a folder.

## Licensing

Only include work you made or have the right to share under the pack's licence. Packs must not
contain logos, characters, music or other material you don't own. Put a `LICENSE.txt` and a
`README.md` in the pack folder; `build-pack.ts` includes them.
