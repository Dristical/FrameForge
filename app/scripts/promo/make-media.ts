// Generates the sample clips the guide video edits: synthetic, so there's no stock or
// copyrighted footage. Needs FFmpeg on PATH. Output: build-cache/promo/media (git-ignored).
//   node scripts/promo/make-media.ts
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(import.meta.dirname, '..', '..', 'build-cache', 'promo', 'media');
mkdirSync(dir, { recursive: true });
const ff = (out: string, args: string[]) => {
  const file = join(dir, out);
  if (existsSync(file)) return;
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args, '-y', file], { stdio: 'inherit' });
  console.log('made', out);
};
const h264 = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', '30'];
ff('sunset-sky.mp4', ['-f', 'lavfi', '-i', 'gradients=s=1080x1920:r=30:d=8:c0=0x1b1f4a:c1=0xff7a59:c2=0xffc46b:c3=0x6a3d9a:n=4:speed=0.012:type=radial', ...h264]);
ff('deep-zoom.mp4', ['-f', 'lavfi', '-i', 'mandelbrot=s=540x960:r=30:start_scale=2.5:end_scale=0.02:end_pts=240:inner=convergence:outer=normalized_iteration_count', '-t', '8',
  '-vf', 'scale=1080:1920:flags=lanczos,eq=saturation=1.3', ...h264]);
ff('city-lights.mp4', ['-f', 'lavfi', '-i', 'life=s=180x320:r=30:ratio=0.22:mold=24:life_color=0xF4B740:death_color=0x16182a:mold_color=0x3D63A8', '-t', '8',
  '-vf', 'scale=1080:1920:flags=neighbor,gblur=sigma=2.2,eq=brightness=0.02:saturation=1.2', ...h264]);
ff('calm-bed.wav', ['-f', 'lavfi', '-i',
  "aevalsrc='0.06*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*0.25*t))+0.05*sin(2*PI*277.18*t)+0.045*sin(2*PI*329.63*t)+0.03*sin(2*PI*440*t)*(0.5+0.5*sin(2*PI*0.5*t))|0.06*sin(2*PI*220.5*t)*(0.6+0.4*sin(2*PI*0.25*t+1))+0.05*sin(2*PI*277.5*t)+0.045*sin(2*PI*330*t)+0.03*sin(2*PI*440.5*t)':s=48000:d=24",
  '-af', 'afade=t=in:d=2,afade=t=out:st=21:d=3,lowpass=f=2400', '-c:a', 'pcm_s16le']);
