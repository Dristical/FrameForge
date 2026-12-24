// Assembles the guide video from the captures made by capture-web.cjs, capture-installer.ps1,
// record-tour.ts and narrate.ts. Output: build-cache/promo/frameforge-guide.mp4 (1920×1080, 30 fps).
//   node scripts/promo/assemble.ts
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { CAPTIONS } from './guide.ts';

const appDir = join(import.meta.dirname, '..', '..');
const promo = join(appDir, 'build-cache', 'promo');
const work = join(promo, 'work');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const W = 1920, H = 1080, FPS = 30;
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
const probe = (f: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).trim());
const p = (...s: string[]) => join(...s).replace(/\\/g, '/');

// ------------------------------------------------------------ cards and overlays (Electron)
const fontB64 = readFileSync(join(appDir, 'node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wdth-normal.woff2')).toString('base64');
const lockup = readFileSync(join(appDir, '..', 'brand', 'logo', 'lockup-horizontal-on-dark.svg'), 'utf8');
const lockupAt = (h: number) => lockup.replace(/width="[\d.]+" height="[\d.]+"/, `height="${h}" style="display:block"`);
const css = `@font-face{font-family:'Instrument Sans';src:url(data:font/woff2;base64,${fontB64}) format('woff2');font-weight:400 700;font-stretch:75% 100%}
  html,body{margin:0;background:transparent}*{box-sizing:border-box}
  body{font-family:'Instrument Sans';-webkit-font-smoothing:antialiased;color:#ECEEF3}
  .card{width:${W}px;height:${H}px;background:#121318;position:relative;overflow:hidden}
  .card::before{content:'';position:absolute;inset:0;background:radial-gradient(90% 80% at 80% 110%, rgba(244,183,64,.10), transparent 60%)}
  h1{margin:0;font-weight:680;font-stretch:84%;letter-spacing:-.022em;line-height:1}
  p{margin:0;color:#A2A7B6;font-weight:440;line-height:1.4}`;
const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>`;
const renders: { html: string; width: number; height: number; out: string }[] = [];
const card = (name: string, body: string) => renders.push({ html: page(`<div class="card">${body}</div>`), width: W, height: H, out: join(work, `${name}.png`) });

card('intro', `<div style="position:absolute;left:160px;top:300px">${lockupAt(64)}</div>
  <h1 style="position:absolute;left:160px;top:420px;font-size:108px">Download FrameForge<br>and make your first edit</h1>
  <p style="position:absolute;left:164px;top:668px;font-size:34px">A step-by-step guide for Windows 10 and 11</p>`);
card('open', `<p style="position:absolute;left:160px;top:250px;font-size:32px">If Windows shows</p>
  <h1 style="position:absolute;left:160px;top:300px;font-size:92px">"Windows protected your PC"</h1>
  <div style="position:absolute;left:160px;top:470px;display:grid;grid-template-columns:72px auto;row-gap:28px;align-items:center;font-size:46px;font-weight:600">
    <span style="width:54px;height:54px;border-radius:27px;background:#1E2028;border:2px solid #383C4A;display:grid;place-items:center;font-size:28px">1</span><span>Click <b style="color:#F4B740">More info</b></span>
    <span style="width:54px;height:54px;border-radius:27px;background:#1E2028;border:2px solid #383C4A;display:grid;place-items:center;font-size:28px">2</span><span>Click <b style="color:#F4B740">Run anyway</b></span>
  </div>
  <p style="position:absolute;left:160px;top:700px;width:1300px;font-size:30px">The installer isn't code-signed yet, so Windows doesn't recognise it. If your browser asks, choose Keep.</p>`);
card('outro', `<div style="position:absolute;left:0;right:0;top:330px;display:grid;justify-items:center">${lockupAt(88)}</div>
  <h1 style="position:absolute;left:0;right:0;top:480px;text-align:center;font-size:84px">Free and open source</h1>
  <p style="position:absolute;left:0;right:0;top:600px;text-align:center;font-size:40px;color:#ECEEF3">github.com/Dristical/FrameForge</p>
  <p style="position:absolute;left:0;right:0;top:664px;text-align:center;font-size:30px">Windows 10 and 11 · No watermark, no subscription, no account</p>`);
renders.push({ html: page(`<div style="width:${W}px;height:${H}px;background:#121318"></div>`), width: W, height: H, out: join(work, 'bg.png') });
renders.push({
  html: page(`<svg width="40" height="40" viewBox="0 0 28 28" style="display:block;filter:drop-shadow(0 2px 3px rgba(0,0,0,.55))"><path d="M4 2 L4 22 L9.5 17 L13 25.5 L16.5 24 L13 15.8 L20.5 15.8 Z" fill="#fff" stroke="#121318" stroke-width="1.6" stroke-linejoin="round"/></svg>`),
  width: 44, height: 44, out: join(work, 'cursor.png'),
});
for (const [id, text] of Object.entries(CAPTIONS)) {
  const [step, ...rest] = text.split('  ');
  renders.push({
    html: page(`<div style="position:absolute;left:56px;top:${H - 128}px;display:flex;align-items:center;gap:18px;padding:16px 28px 16px 20px;border-radius:14px;background:rgba(18,19,24,.88);border:1.5px solid #383C4A;box-shadow:0 8px 28px rgba(0,0,0,.45)">
      <span style="font-size:24px;font-weight:640;color:#1b1305;background:linear-gradient(135deg,#ffd27a,#f4b740 45%,#e0861f);padding:6px 14px;border-radius:8px">${step}</span>
      <span style="font-size:34px;font-weight:620;letter-spacing:-.01em">${rest.join(' ')}</span></div>`),
    width: W, height: H, out: join(work, `cap-${id}.png`),
  });
}
const jobs = join(work, 'jobs.json');
writeFileSync(jobs, JSON.stringify({ render: renders }));
execFileSync(createRequire(import.meta.url)('electron') as unknown as string, [join(appDir, 'scripts/brand/render-main.cjs'), jobs], { stdio: ['ignore', 'ignore', 'inherit'] });

// ------------------------------------------------------------ timing
const voice = (id: string) => join(promo, 'voice', `${id}.wav`);
const LEAD = 0.45, TAIL = 0.8;
const need = (id: string, base: number) => Math.max(base, LEAD + probe(voice(id)) + TAIL);
const enc = ['-r', String(FPS), '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-an'];
const segments: { id: string; file: string; dur: number }[] = [];
const seg = (id: string, dur: number, args: string[]) => {
  const file = join(work, `seg-${String(segments.length).padStart(2, '0')}-${id}.mp4`);
  ff([...args, '-t', dur.toFixed(3), ...enc, file]);
  segments.push({ id, file, dur: probe(file) });
};
const capIn = (id: string) => (CAPTIONS[id] ? ['-loop', '1', '-framerate', String(FPS), '-i', join(work, `cap-${id}.png`)] : []);
const fadeCap = (label: string, id: string, dur: number) =>
  CAPTIONS[id] ? `[CAPIDX:v]format=rgba,fade=t=in:st=0.15:d=0.3:alpha=1,fade=t=out:st=${(dur - 0.45).toFixed(2)}:d=0.3:alpha=1[cap];[${label}][cap]overlay=0:0:shortest=1[v]` : `[${label}]null[v]`;

// Card: still image with a gentle push-in.
function cardSeg(id: string, img: string) {
  const dur = need(id, 4.5);
  seg(id, dur, ['-loop', '1', '-framerate', String(FPS), '-t', dur.toFixed(3), '-i', img, '-filter_complex',
    `[0:v]scale=${W * 2}:${H * 2},zoompan=z='1+0.035*on/${Math.round(dur * FPS)}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=${W}x${H}:fps=${FPS},fade=t=in:d=0.35,fade=t=out:st=${(dur - 0.35).toFixed(2)}:d=0.35[v]`, '-map', '[v]']);
}

// Web capture: scroll the tall screenshot to the target, move the cursor onto it, click, highlight.
function webSeg(id: string, shot: string, target: { x: number; y: number; w: number; h: number }, opts: { holdTop: number; scrollEnd: number; base: number }) {
  const dur = need(id, opts.base);
  const meta = JSON.parse(readFileSync(shot.replace(/\.png$/, '.json'), 'utf8')) as { height: number };
  const endY = Math.max(0, Math.min(meta.height - H, Math.round(target.y + target.h / 2 - H * 0.55)));
  const a = opts.holdTop, b = opts.scrollEnd;
  const ease = (t0: number, t1: number, t = 't') => `(clip((${t}-${t0})/(${t1 - t0})\\,0\\,1)*clip((${t}-${t0})/(${t1 - t0})\\,0\\,1)*(3-2*clip((${t}-${t0})/(${t1 - t0})\\,0\\,1)))`;
  const tx = target.x + target.w / 2 - 6, ty = target.y + target.h / 2 - endY - 3;
  const m0 = b + 0.2, m1 = b + 1.2, click = m1 + 0.25;
  const pad = 6;
  const filter = [
    `[0:v]crop=${W}:${H}:0:'${endY}*${ease(a, b)}',format=yuv420p[pg]`,
    `[pg]drawbox=x=${Math.round(target.x - pad)}:y=${Math.round(target.y - endY - pad)}:w=${Math.round(target.w + pad * 2)}:h=${Math.round(target.h + pad * 2)}:color=0xF4B740@0.95:t=4:enable='gte(t\\,${click})'[hl]`,
    `[hl][1:v]overlay=x='${W * 0.72}+(${tx}-${W * 0.72})*${ease(m0, m1)}':y='${H * 0.82}+(${ty}-${H * 0.82})*${ease(m0, m1)}':enable='gte(t\\,${b})'[cur]`,
    // Zoom toward the link as the cursor arrives, keeping the link where it is on screen
    // (rendered at 2× first so zoompan's whole-pixel steps don't jitter).
    `[cur]scale=${W * 2}:${H * 2}:flags=lanczos,zoompan=z='1+0.5*${ease(m0 - 0.2, m1 + 0.15, '(on/' + FPS + ')')}':x='${2 * (tx + 6)}-${2 * (tx + 6)}/zoom':y='${2 * (ty + 3)}-${2 * (ty + 3)}/zoom':d=1:s=${W}x${H}:fps=${FPS}[zm]`,
    fadeCap('zm', id, dur).replace('CAPIDX', '2'),
  ].join(';');
  seg(id, dur, ['-loop', '1', '-framerate', String(FPS), '-t', dur.toFixed(3), '-i', shot, '-loop', '1', '-i', join(work, 'cursor.png'), ...capIn(id), '-filter_complex', filter, '-map', '[v]']);
}

// Installer: its captured window pages, enlarged on the graphite background.
function installerSeg(id: string) {
  const dir = join(promo, 'installer');
  const files = readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
  const pick = (label: string) => files.filter((f) => f.includes(`-${label}.`));
  const installing = pick('installing').filter((_, i, all) => i % Math.max(1, Math.floor(all.length / 36)) === 0);
  const list = ['ffconcat version 1.0'];
  const add = (f: string, d: number) => list.push(`file '${p(dir, f)}'`, `duration ${d.toFixed(3)}`);
  add(pick('licence')[0]!, 1.7); add(pick('who')[0]!, 1.2); add(pick('folder')[0]!, 1.5);
  for (const f of installing) add(f, 2.6 / installing.length);
  const base = 1.7 + 1.2 + 1.5 + 2.6 + 1.6;
  const dur = need(id, base);
  add(pick('finish')[0]!, dur - (base - 1.6));
  add(pick('finish')[0]!, 0.04);
  const listFile = join(work, 'installer.txt');
  writeFileSync(listFile, list.join('\n') + '\n');
  seg(id, dur, ['-loop', '1', '-framerate', String(FPS), '-i', join(work, 'bg.png'), '-f', 'concat', '-safe', '0', '-i', listFile, ...capIn(id), '-filter_complex',
    `[1:v]fps=${FPS},scale=iw*1.9:ih*1.9:flags=lanczos[win];[0:v][win]overlay=(W-w)/2:(H-h)/2-30:shortest=1,format=yuv420p[ins];${fadeCap('ins', id, dur).replace('CAPIDX', '2')}`, '-map', '[v]']);
}

// Tour: a span of the screen recording, held on its last frame if the narration runs longer.
function tourSeg(id: string, from: number, to: number, speed = 1) {
  const span = (to - from) / speed;
  const dur = need(id, span);
  seg(id, dur, ['-ss', from.toFixed(3), '-to', to.toFixed(3), '-i', join(promo, 'tour', 'tour.mp4'), ...capIn(id), '-filter_complex',
    `[0:v]setpts=(PTS-STARTPTS)/${speed},fps=${FPS},tpad=stop_mode=clone:stop_duration=${(dur - span + 0.5).toFixed(2)},format=yuv420p[t];${fadeCap('t', id, dur).replace('CAPIDX', '1')}`, '-map', '[v]']);
}

const web = (n: string) => join(promo, 'web', `${n}.png`);
const rect = (n: string, k: string) => (JSON.parse(readFileSync(web(n).replace('.png', '.json'), 'utf8')) as { rects: Record<string, { x: number; y: number; w: number; h: number }> }).rects[k]!;
const marks = JSON.parse(readFileSync(join(promo, 'tour', 'marks.json'), 'utf8')) as Record<string, number>;
const m = (k: string) => marks[k]! / 1000;

cardSeg('intro', join(work, 'intro.png'));
webSeg('github', web('repo'), rect('repo', 'download'), { holdTop: 1.0, scrollEnd: 3.0, base: 7 });
webSeg('release', web('release'), rect('release', 'exe'), { holdTop: 0.6, scrollEnd: 2.8, base: 6.5 });
cardSeg('open', join(work, 'open.png'));
installerSeg('install');
tourSeg('shape', 0, m('import'));
tourSeg('import', m('import'), m('timeline'));
tourSeg('timeline', m('timeline'), m('title'), 1.4);
tourSeg('title', m('title'), m('export'));
tourSeg('export', m('export'), m('end'));
cardSeg('outro', join(work, 'outro.png'));

// ------------------------------------------------------------ join video, build the soundtrack
const concat = join(work, 'video.txt');
writeFileSync(concat, segments.map((s) => `file '${p(s.file)}'`).join('\n') + '\n');
const video = join(work, 'video.mp4');
ff(['-f', 'concat', '-safe', '0', '-i', concat, '-c', 'copy', video]);
const total = segments.reduce((a, s) => a + s.dur, 0);

const inputs: string[] = [], parts: string[] = [];
let at = 0;
segments.forEach((s, i) => {
  inputs.push('-i', voice(s.id));
  const ms = Math.round((at + LEAD) * 1000);
  parts.push(`[${i}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[n${i}]`);
  at += s.dur;
});
const bed = segments.length;
inputs.push('-stream_loop', '-1', '-i', join(promo, 'media', 'calm-bed.wav'));
const mix = `${parts.join(';')};${segments.map((_, i) => `[n${i}]`).join('')}amix=inputs=${segments.length}:normalize=0,apad[voice];` +
  `[${bed}:a]atrim=0:${total.toFixed(2)},volume=-23dB,afade=t=in:d=1.5,afade=t=out:st=${(total - 2.5).toFixed(2)}:d=2.5[bed];` +
  `[voice][bed]amix=inputs=2:normalize=0:duration=longest,atrim=0:${total.toFixed(2)},loudnorm=I=-16:TP=-1.5:LRA=11[a]`;
const audio = join(work, 'audio.m4a');
ff([...inputs, '-filter_complex', mix, '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', audio]);

const out = join(promo, 'frameforge-guide.mp4');
ff(['-i', video, '-i', audio, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'copy', '-shortest', '-movflags', '+faststart', out]);
console.log(segments.map((s) => `${s.id} ${s.dur.toFixed(2)}s`).join(' · '));
console.log(`Wrote ${out} (${total.toFixed(1)} s)`);
