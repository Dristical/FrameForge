# FrameForge user guide

This guide covers FrameForge 0.1: the main screens, editing, exporting and the optional AI tools.
For what FrameForge can and can't do, see the [feature matrix](../CAPCUT_FEATURE_MATRIX.md).

## Contents

1. [Start a project](#start-a-project)
2. [The editor](#the-editor)
3. [Editing on the timeline](#editing-on-the-timeline)
4. [Text, captions and stickers](#text-captions-and-stickers)
5. [Colour and effects](#colour-and-effects)
6. [Audio](#audio)
7. [AI tools](#ai-tools)
8. [Asset packs and your library](#asset-packs-and-your-library)
9. [Exporting](#exporting)
10. [Saving and recovery](#saving-and-recovery)
11. [Keyboard shortcuts](#keyboard-shortcuts)
12. [Troubleshooting](#troubleshooting)

## Start a project

The start screen asks **What are you making?** Pick a format:

- Vertical 9:16 for TikTok, Reels or Shorts
- Square 1:1
- Portrait 4:5
- Landscape 16:9

You can also pick a frame rate. Both can be changed later without losing your edit.

Other ways to start:
- **Start from a template.** A template is a finished edit with empty slots for your own clips.
  The slots are listed in the Media tab. Fill each one with a file from your PC, or by dragging a
  clip onto it. Export unlocks once every slot is filled.
- **Recent projects** reopens your last projects.
- **Unsaved work found** appears after a crash. **Recover** reopens that work, **Discard** deletes
  it.

## The editor

| Area | What it's for |
|---|---|
| **Library** (left) | Tabs for Media, Text, Stickers, Transitions, Effects, Audio, AI and Packs. Click an item to add it at the playhead, or drag it onto the timeline. |
| **Preview** (centre) | Plays your edit exactly as it will export. The buttons above it save the current frame as a PNG and show the video scopes. Position and size clips from the Inspector's Video tab. |
| **Inspector** (right) | Settings for whatever is selected. A video clip has Video, Effects, Colour, Speed and Audio tabs. |
| **Timeline** (bottom) | Your edit, track by track. The playhead (gold) marks the current time. |

Import media with **Import media**, with Ctrl+I, or by dragging files into the window. Video,
audio and image files are supported. Imported files stay where they are: FrameForge links to them
and doesn't copy them.

## Editing on the timeline

- **Move** a clip by dragging it, including onto another track. **Trim** by dragging either edge.
  Clips snap to cuts, markers and the playhead (press N to turn snapping off).
- **Split** at the playhead with S. **Delete** a clip with Delete, which closes the gap
  ("ripple"). Shift+Delete leaves the gap.
- **Copy, cut, paste and duplicate** with Ctrl+C, Ctrl+X, Ctrl+V and Ctrl+D. Pasting puts the
  clip at the playhead.
- **Group** clips into a compound clip with Ctrl+G, and ungroup with Ctrl+Shift+G. A compound clip
  moves, animates and fades as one.
- **Markers:** press M to add one at the playhead.
- **Zoom** the timeline with + and -, or with the zoom slider.
- **Keyframes:** in the Inspector, click the diamond next to a property (position, scale,
  rotation, opacity, volume…) to add a keyframe at the playhead, then change the value at another
  time. The graph editor shapes the curve between keyframes.
- **Speed:** the Speed tab sets a constant speed or a speed curve, plays a clip in reverse, or
  holds a freeze frame (Shift+F at the playhead).

## Text, captions and stickers

- **Text:** the Text tab adds titles in different styles. Edit the words, font, colour, outline,
  background and animation in the Inspector.
- **Captions:** a caption track holds subtitles. Import or export SRT and VTT files, apply a
  caption template, or generate captions automatically (see [AI tools](#ai-tools)). Auto captions
  can highlight each word as it's spoken.
- **Stickers:** the Stickers tab holds built-in stickers and those from your asset packs. Animated
  (Lottie) stickers play with a transparent background.

## Colour and effects

- **Looks** (Effects tab) apply a ready-made grade in one click.
- The **Colour** tab has exposure, contrast, highlights, shadows, saturation, temperature and
  tint, plus curves, colour wheels, HSL and 3D LUTs (`.cube` files).
- Clips can also have **masks**, **chroma key** (green screen), **blend modes**, **crop**, motion
  blur, and effects such as glitch, shake and cinematic bars.
- **Transitions:** drag one from the Transitions tab onto the cut between two clips.
- **Video scopes:** the scopes button above the preview shows a waveform, RGB parade, vectorscope
  or histogram of the current frame.

## Audio

- Set a clip's **volume**, **fades** and **volume keyframes** in its Audio tab.
- **Voice effects** and **noise reduction** clean up or change a voice. **Enhance voice** cuts
  rumble, reduces noise and adds presence.
- **Beat detection** puts markers on the beat of a music track. **Silence removal** cuts the quiet
  parts out of a talking clip.
- **Sync by sound** lines up two recordings of the same moment, such as a camera and a separate
  microphone.
- The **Audio** tab has built-in sound effects, made for FrameForge and free to use anywhere.

## AI tools

The AI tools run entirely on your PC. Some work straight away. Others need a model, which you
download once from the **AI** tab: each model's size, licence and source is shown before you
download it.

| Tool | Needs a model |
|---|---|
| Auto captions (with word highlight) | Yes (Whisper) |
| Caption translation | Yes (one per language pair) |
| Voice-over (text to speech) | Yes (Kokoro) |
| Remove background | Yes (MODNet) |
| Smart reframe | No: it follows movement. With the YuNet model it follows faces |
| Stabilise, track motion, enhance voice, sync by sound | No |

Processing happens in the background, so you can keep editing. The result is prepared once and
used for both preview and export.

## Asset packs and your library

An asset pack (`.ffpack`) adds stickers, fonts, LUTs, sounds, text styles, looks and templates.

- **Install** a pack from the **Packs** tab. Its items appear in the matching tabs. Packs contain
  only media and settings, never code.
- **My library** holds your own items. Add stickers, fonts, LUTs and sounds from your PC, save a
  text style or a clip's look with **Save this style** or **Save this clip's look**, and save
  the whole edit as a template.
- **Share my library as a pack** turns your library into a `.ffpack` file for other people.

To build packs by hand, see the [asset pack format](packs/PACK_FORMAT.md).

## Exporting

Press **Export** (Ctrl+E) and choose what to export:

- **Video:** pick a preset (TikTok, Reels, Shorts, YouTube…) or set your own size, frame rate,
  codec (H.264, HEVC, VP9, AV1) and quality. Up to 4K at 60 fps.
- **Audio only:** WAV, or MP3 at 128, 192 or 320 kbps.

Set an in and out point (I and O) to export only part of the timeline. Exports never carry a
watermark. To save a single frame, use **Save this frame as PNG** above the preview.

## Saving and recovery

- **Save** with Ctrl+S, **Save as** with Ctrl+Shift+S, **Open** with Ctrl+O. Projects are
  `.ffproj` files. They point to your media rather than containing it, so keep the media where it
  is (or use **Replace** in the Inspector if a file moves).
- FrameForge **autosaves** a recovery copy a couple of seconds after each change. After a crash,
  the start screen offers to recover it.
- **Undo** and **redo** (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y) cover every edit.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| Space | Play / pause |
| J / K / L | Play backwards (press again to go faster) / stop / play forwards |
| ← / → | One frame back / forward (with Shift: 10 frames) |
| Home / End | Go to start / end |
| I / O | Set in / out point · Alt+X clears them |
| S | Split at playhead |
| Delete | Delete and close the gap · Shift+Delete keeps the gap |
| M | Add or remove a marker |
| Shift+F | Freeze frame at the playhead |
| N | Snapping on / off |
| + / - | Zoom the timeline in / out |
| Esc | Clear the selection |
| Ctrl+C / X / V / D | Copy / cut / paste / duplicate |
| Ctrl+G / Ctrl+Shift+G | Group into a compound clip / ungroup |
| Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y) | Undo / redo |
| Ctrl+I | Import media |
| Ctrl+S / Ctrl+Shift+S / Ctrl+O | Save / save as / open |
| Ctrl+E | Export |

Shortcuts don't fire while you're typing in a text field.

## Troubleshooting

- **"Windows protected your PC" when installing:** the installer isn't code-signed yet. Click
  **More info**, then **Run anyway**.
- **"… is missing (moved or deleted)" when opening a project:** a media file was moved or
  renamed, so its clips are blank. Select a blank clip and use **Replace** in the Inspector to
  pick the file.
- **A video won't play smoothly:** FrameForge relies on your GPU to decode video. Update your
  graphics driver.
- **An AI tool says a model is needed:** download it from the AI tab first.

Found a bug? Please report it on this repository's **Issues** page using the bug report form.
