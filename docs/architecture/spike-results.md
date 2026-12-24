# Phase 2 Technical Spike — Results

_Run 2026-12-23 on the development PC (Windows 11, Electron 45.8.2 / Chromium 156). Reproduce with `cd app && npm run spike`._

| Test | Result |
|---|---|
| WebGL2 available | ✅ |
| H.264 1080p30 demux + decode (Mediabunny → WebCodecs) | ✅ 150/150 frames, ~605 fps, seek to 3.5 s in 46 ms |
| HEVC 1080p30 demux + decode | ✅ 150/150 frames, ~1056 fps (hardware), seek in 94 ms |
| VideoFrame → WebGL2 texture upload | ✅ 150/150 for both codecs |
| Encoder support | H.264 HW+SW ✅, HEVC HW ✅, VP9 SW ✅, AV1 SW ✅, AAC ✅, Opus ✅ |
| Encode 5 s 1080×1920 H.264 + AAC, mux MP4 | ✅ 0.73 s (6.9× realtime), 1.37 MB |
| ffprobe verification of output | ✅ h264 1080×1920 @ 30 fps + aac, duration 5.01 s |

**Conclusion:** the architecture's core assumption holds — one WebCodecs/WebGL2 pipeline can drive
both preview and export. The FFmpeg path stays as a fallback for unsupported codecs/GPUs and for
proxies. HEVC hardware decode depends on the GPU; the proxy fallback remains necessary for other machines.
