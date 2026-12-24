// Generates small synthetic test media with FFmpeg (no copyrighted footage in the repo).
// Usage: node scripts/make-fixtures.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const out = join(import.meta.dirname, '../tests/fixtures/generated');
mkdirSync(out, { recursive: true });
const ff = process.env.FRAMEFORGE_FFMPEG ?? 'ffmpeg';

const fixtures = {
  'h264-1080p30.mp4': ['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=5', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '30', '-c:a', 'aac', '-shortest'],
  'hevc-1080p30.mp4': ['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=5', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=5',
    '-c:v', 'libx265', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', '-x265-params', 'log-level=error', '-c:a', 'aac', '-shortest'],
  'vertical-1080x1920.mp4': ['-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30:duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'],
  'tone-3s.wav': ['-f', 'lavfi', '-i', 'sine=frequency=330:duration=3'],
  // Green screen with a red square, for the chroma key test.
  'greenscreen-720p.mp4': ['-f', 'lavfi', '-i', 'color=c=0x00ff00:size=1280x720:rate=30:duration=3,drawbox=x=440:y=160:w=400:h=400:color=0xdd2222@1:t=fill',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '30'],
  // A white bar sweeping left to right: every frame is distinct, for reverse playback checks.
  'motion-640x360.mp4': ['-f', 'lavfi', '-i', "color=black:s=640x360:r=30:d=5[bg];color=white:s=40x360:r=30:d=5[bar];[bg][bar]overlay=x='t*116':y=0",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '30'],
  // Short 1 kHz clicks every 0.5 s (120 BPM), starting at 0.25 s, for beat detection.
  'beats-120bpm.wav': ['-f', 'lavfi', '-i', "aevalsrc='0.8*sin(2*PI*1000*t)*exp(-60*mod(t-0.25,0.5))*gte(t,0.25)':s=44100:d=8"],
  // Tone with two silent gaps (1.5-3 s and 4.5-6 s), for silence removal.
  'speech-gaps.wav': ['-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*440*t)*(lt(t,1.5)+between(t,3,4.5)+gte(t,6))':s=44100:d=7.5"],
  // Three shots with hard cuts at 2 s and 4 s, for scene detection.
  'scenes-640x360.mp4': ['-f', 'lavfi', '-i', 'color=c=0xcc3333:s=640x360:r=30:d=2[a];color=c=0x2255cc:s=640x360:r=30:d=2[b];testsrc2=s=640x360:r=30:d=2[c];[a][b][c]concat=n=3',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '30'],
  'still-1920x1080.png': ['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080', '-frames:v', '1'],
  // Test pattern with hand-held style jitter, for stabilisation.
  'shaky-640x360.mp4': ['-f', 'lavfi', '-i', "testsrc2=s=800x500:r=30:d=4,crop=640:360:'80+36*sin(t*13)+22*sin(t*29)':'70+28*cos(t*17)+18*sin(t*31)'",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '30'],
  // A textured square crossing a dark frame left to right, for smart reframe and motion tracking.
  'subject-1280x720.mp4': ['-f', 'lavfi', '-i', "color=c=0x283040:s=1280x720:r=30:d=4[bg];testsrc2=s=160x160:r=30:d=4[obj];[bg][obj]overlay=x='120+t*240':y='280+40*sin(t*2)'",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '30'],
  // The same irregular clicks recorded twice, the second starting 1.5 s later, for audio sync.
  'sync-a.wav': ['-f', 'lavfi', '-i', `aevalsrc='${clicks(1.5)}':s=44100:d=9`],
  'sync-b.wav': ['-f', 'lavfi', '-i', `aevalsrc='${clicks(0)}+0.01*(random(1)-0.5)':s=44100:d=9`],
};

/** Noise bursts at irregular times, shifted by `delay` seconds. */
function clicks(delay) {
  return [0.4, 1.1, 1.45, 2.6, 3.05, 4.4, 4.7, 6.2].map((e) => `(random(0)-0.5)*1.6*between(t,${(e + delay).toFixed(2)},${(e + delay + 0.08).toFixed(2)})`).join('+');
}

for (const [name, args] of Object.entries(fixtures)) {
  const target = join(out, name);
  if (existsSync(target)) continue;
  execFileSync(ff, ['-hide_banner', '-loglevel', 'error', '-y', ...args, target], { stdio: 'inherit' });
  console.log('created', name);
}
