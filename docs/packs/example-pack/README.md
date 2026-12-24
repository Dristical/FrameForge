# FrameForge example pack

Source for a small asset pack that shows every kind of item a pack can hold:

| Item | File | Type |
|---|---|---|
| Bounce star | `stickers/bounce-star.json` | Animated sticker (Lottie) |
| Pulse ring | `stickers/pulse-ring.json` | Animated sticker (Lottie) |
| Warm film | `luts/warm-film.cube` | 3D LUT |
| Punch title, Soft label | in `pack.json` | Text styles |
| Cool morning, Golden hour | in `pack.json` | Looks |

Everything here was made from scratch for FrameForge and is released under CC0-1.0 (see
`LICENSE.txt`). Build the installable file with:

```
cd app
node scripts/build-pack.ts ../docs/packs/example-pack
```

The format is described in [../PACK_FORMAT.md](../PACK_FORMAT.md).
