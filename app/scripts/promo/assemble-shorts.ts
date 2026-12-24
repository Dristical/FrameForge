// Builds the vertical shorts (1080×1920, 30 fps) from record-shorts.ts recordings. Each opens on
// the hook, shows one real feature in quick cuts, and ends on the download card.
// Narration: the local Kokoro voice (needs FRAMEFORGE_MODEL_DIR the first time).
// Output: build-cache/promo/shorts/frameforge-short-<name>.mp4
//   FRAMEFORGE_MODEL_DIR=… node scripts/promo/assemble-shorts.ts
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const appDir = join(import.meta.dirname, '..', '..');
const promo = join(appDir, 'build-cache', 'promo');
const shorts = join(promo, 'shorts');
const work = join(shorts, 'work');
const voiceDir = join(shorts, 'voice');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
mkdirSync(voiceDir, { recursive: true });
const W = 1080, H = 1920, FPS = 30, DSF = 2;
const ff = (args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
const probe = (f: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).trim());
const p = (...s: string[]) => join(...s).replace(/\\/g, '/');

export const HOOK = 'Someone just open-sourced a free CapCut alternative';
const SAY_HOOK = 'Someone just open sourced, a free CapCut alternative.'; // the comma makes the voice say "sourced" clearly

// ------------------------------------------------------------ the three shorts
type Crop = { x: number; y: number; w: number; h: number }; // CSS pixels of the 1280×800 recording
type Shot =
  | { kind: 'app'; rec: string; spans: [string, number, number][]; speed?: number; crop: Crop; caption: string; say?: string; audio?: { file: string; from: number; to?: number }; min?: number }
  | { kind: 'full'; file: string; from: number; caption: string; say?: string; min: number }
  | { kind: 'end'; say: string };
const LIB: Crop = { x: 60, y: 110, w: 280, h: 306 };
const SHORTS: Record<string, Shot[]> = {
  captions: [
    { kind: 'app', rec: 'captions', spans: [['play', 0.4, 3.2]], crop: { x: 505, y: 91, w: 311, h: 340 }, caption: HOOK, say: SAY_HOOK },
    { kind: 'app', rec: 'captions', spans: [['script', 0.3, 3.4]], speed: 1.8, crop: LIB, caption: 'Type what it should say', say: 'Type a script.' },
    { kind: 'app', rec: 'captions', spans: [['voiced', -1.0, -0.4], ['voiced', 0, 0.6]], crop: LIB, caption: 'AI voice-over, made on your PC', say: 'It reads it out.' },
    { kind: 'app', rec: 'captions', spans: [['captions', 0.5, 1.2], ['captioned', 0, 1.3]], crop: { x: 0, y: 545, w: 480, h: 200 }, caption: 'Captions, word by word', say: 'And captions itself.' },
    { kind: 'app', rec: 'captions', spans: [['play', 0, 4.4]], crop: { x: 505, y: 91, w: 311, h: 340 }, caption: 'No upload. No account. No watermark.', audio: { file: join(shorts, 'captions', 'voiceover.wav'), from: 0 }, min: 4.4 },
    { kind: 'end', say: 'Free on GitHub.' },
  ],
  silence: [
    { kind: 'app', rec: 'silence', spans: [['before', 0, 2.8]], crop: { x: 200, y: 100, w: 600, h: 553 }, caption: HOOK, say: SAY_HOOK },
    { kind: 'app', rec: 'silence', spans: [['before', 0.2, 3.6]], crop: { x: 200, y: 100, w: 600, h: 553 }, caption: 'Long pauses in your clip?', audio: { file: join(promo, 'media', 'talk-pauses.wav'), from: 0.5, to: 3.9 }, min: 3.4 },
    { kind: 'app', rec: 'silence', spans: [['remove', -0.9, 0.9]], crop: { x: 976, y: 40, w: 300, h: 450 }, caption: 'One click: Remove silences', say: 'One click.' },
    { kind: 'app', rec: 'silence', spans: [['removed', 0.9, 2.5]], crop: { x: 200, y: 100, w: 600, h: 553 }, caption: 'Pauses gone. 6.4 s shorter.', audio: { file: join(shorts, 'silence', 'kept.wav'), from: 0, to: 4.4 }, min: 4.4 },
    { kind: 'end', say: 'Free on GitHub.' },
  ],
  export: [
    { kind: 'full', file: join(shorts, 'export', 'exported.mp4'), from: 0.2, caption: HOOK, say: SAY_HOOK, min: 2.6 },
    { kind: 'app', rec: 'export', spans: [['add', 0, 7.0]], speed: 3, crop: { x: 0, y: 40, w: 740, h: 760 }, caption: 'Edit on a real timeline', say: 'Edit on a real timeline.' },
    { kind: 'app', rec: 'export', spans: [['export', 0.2, 2.4]], crop: { x: 320, y: 65, w: 640, h: 670 }, caption: 'Presets for TikTok, Reels and Shorts', say: 'Export for TikTok, Reels or Shorts.' },
    { kind: 'app', rec: 'export', spans: [['finished', -0.2, 1.2]], crop: { x: 320, y: 280, w: 640, h: 240 }, caption: 'Exported', min: 1.4 },
    { kind: 'full', file: join(shorts, 'export', 'exported.mp4'), from: 1.2, caption: 'No watermark. Ever.', say: 'No watermark. Ever.', min: 2.4 },
    { kind: 'end', say: 'Free on GitHub.' },
  ],
};

// ------------------------------------------------------------ narration (local Kokoro voice)
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const lines = [...new Set(Object.values(SHORTS).flat().map((s) => s.say).filter((s): s is string => !!s))];
const voiceFile = (text: string) => join(voiceDir, `${slug(text)}.wav`);
if (lines.some((l) => !existsSync(voiceFile(l)))) {
  const modelDir = process.env.FRAMEFORGE_MODEL_DIR;
  if (!modelDir) throw new Error('Set FRAMEFORGE_MODEL_DIR to generate the narration');
  const { env } = await import('@huggingface/transformers');
  const { KokoroTTS } = await import('kokoro-js');
  env.localModelPath = modelDir.endsWith('/') ? modelDir : `${modelDir}/`;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });
  for (const l of lines) {
    if (existsSync(voiceFile(l))) continue;
    const r = await tts.generate(l, { voice: 'af_heart', speed: l === SAY_HOOK ? 1.3 : 1.12 });
    const raw = join(work, 'raw.f32');
    writeFileSync(raw, Buffer.from(r.audio.buffer));
    ff(['-f', 'f32le', '-ar', String(r.sampling_rate), '-ac', '1', '-i', raw, voiceFile(l)]);
  }
}

// What the silence edit kept, played back: the source audio cut at the app's own kept ranges.
{
  const kept = JSON.parse(readFileSync(join(shorts, 'silence', 'kept.json'), 'utf8')) as { in: number; duration: number }[];
  const parts = kept.map((k, i) => `[0:a]atrim=${k.in}:${(k.in + k.duration).toFixed(3)},asetpts=PTS-STARTPTS[k${i}]`);
  ff(['-i', join(promo, 'media', 'talk-pauses.wav'), '-filter_complex', `${parts.join(';')};${kept.map((_, i) => `[k${i}]`).join('')}concat=n=${kept.length}:v=0:a=1[a]`, '-map', '[a]', join(shorts, 'silence', 'kept.wav')]);
}

// ------------------------------------------------------------ overlays (Electron)
const fontB64 = readFileSync(join(appDir, 'node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wdth-normal.woff2')).toString('base64');
const lockup = readFileSync(join(appDir, '..', 'brand', 'logo', 'lockup-horizontal-on-dark.svg'), 'utf8');
const lockupAt = (h: number) => lockup.replace(/width="[\d.]+" height="[\d.]+"/, `height="${h}" style="display:block"`);
const css = `@font-face{font-family:'Instrument Sans';src:url(data:font/woff2;base64,${fontB64}) format('woff2');font-weight:400 700;font-stretch:75% 100%}
  html,body{margin:0;background:transparent}*{box-sizing:border-box}
  body{font-family:'Instrument Sans';-webkit-font-smoothing:antialiased;color:#ECEEF3}`;
const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>`;
const renders: { html: string; width: number; height: number; out: string }[] = [];
const png = (name: string, body: string) => { const out = join(work, `${name}.png`); renders.push({ html: page(body), width: W, height: H, out }); return out; };
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const BAND = 470; // top band height; the app crop sits between it and the footer
const FOOT = 1700;
const bg = png('bg', `<div style="width:${W}px;height:${H}px;background:#121318;position:relative;overflow:hidden">
  <div style="position:absolute;inset:0;background:radial-gradient(80% 50% at 50% 100%, rgba(244,183,64,.10), transparent 70%)"></div></div>`);
const foot = png('foot', `<div style="position:absolute;left:0;right:0;top:${FOOT + 40}px;display:grid;justify-items:center;gap:14px">
  ${lockupAt(54)}<div style="font-size:30px;color:#A2A7B6;font-weight:500">Free and open source · Windows</div></div>`);
const captionPng = (text: string, onVideo: boolean) => {
  const hook = text === HOOK;
  return png(`cap-${slug(text)}-${onVideo ? 'v' : 'a'}`, `
    ${onVideo ? `<div style="position:absolute;left:0;right:0;top:0;height:${BAND + 160}px;background:linear-gradient(rgba(18,19,24,.92) 55%, rgba(18,19,24,0))"></div>` : ''}
    <div style="position:absolute;left:70px;right:70px;top:0;height:${BAND}px;display:flex;align-items:center">
      <div style="font-size:${hook ? 86 : 78}px;font-weight:${hook ? 700 : 660};font-stretch:86%;letter-spacing:-.02em;line-height:1.04;text-wrap:balance">${esc(text)}</div></div>`);
};
const endCard = png('end', `<div style="width:${W}px;height:${H}px;background:#121318;position:relative;overflow:hidden">
  <div style="position:absolute;inset:0;background:radial-gradient(90% 60% at 50% 105%, rgba(244,183,64,.14), transparent 65%)"></div>
  <div style="position:absolute;left:0;right:0;top:640px;display:grid;justify-items:center">${lockupAt(92)}</div>
  <div style="position:absolute;left:60px;right:60px;top:800px;text-align:center;font-size:92px;font-weight:700;font-stretch:86%;letter-spacing:-.02em;line-height:1.02">Free on GitHub</div>
  <div style="position:absolute;left:0;right:0;top:940px;text-align:center;font-size:42px;font-weight:560">github.com/Dristical/FrameForge</div>
  <div style="position:absolute;left:0;right:0;top:1010px;text-align:center;font-size:32px;color:#A2A7B6">Windows 10 and 11 · No watermark · No account</div>
  <div style="position:absolute;left:0;right:0;top:${H - 120}px;text-align:center;font-size:24px;color:#6E7383">Independent project, not affiliated with CapCut or ByteDance</div></div>`);
for (const s of Object.values(SHORTS).flat()) if (s.kind !== 'end') captionPng(s.caption, s.kind === 'full');
const jobs = join(work, 'jobs.json');
writeFileSync(jobs, JSON.stringify({ render: renders }));
execFileSync(createRequire(import.meta.url)('electron') as unknown as string, [join(appDir, 'scripts/brand/render-main.cjs'), jobs], { stdio: ['ignore', 'ignore', 'inherit'] });

// ------------------------------------------------------------ render
const enc = ['-r', String(FPS), '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-an'];
const marksOf = (rec: string) => (JSON.parse(readFileSync(join(shorts, rec, 'marks.json'), 'utf8')) as { marks: Record<string, number> }).marks;
const loopIn = (f: string) => ['-loop', '1', '-framerate', String(FPS), '-i', f];

for (const [name, shots] of Object.entries(SHORTS)) {
  const segs: { file: string; dur: number; say?: string; audio?: { file: string; from: number; to?: number } }[] = [];
  for (const [i, s] of shots.entries()) {
    const file = join(work, `${name}-${i}.mp4`);
    const sayLen = s.say ? probe(voiceFile(s.say)) + 0.35 : 0;
    if (s.kind === 'end') {
      const dur = Math.max(2.2, sayLen + 0.6);
      ff([...loopIn(endCard), '-t', dur.toFixed(3), '-vf', `fade=t=in:d=0.2`, ...enc, file]);
      segs.push({ file, dur: probe(file), say: s.say });
      continue;
    }
    if (s.kind === 'full') {
      const dur = Math.max(s.min, sayLen);
      ff(['-ss', String(s.from), '-i', s.file, ...loopIn(captionPng(s.caption, true)), '-filter_complex',
        `[0:v]scale=${W}:${H},fps=${FPS},tpad=stop_mode=clone:stop_duration=5[v0];[v0][1:v]overlay=0:0,format=yuv420p[v]`, '-map', '[v]', '-t', dur.toFixed(3), ...enc, file]);
      segs.push({ file, dur: probe(file), say: s.say });
      continue;
    }
    // App crop: the spans of the recording joined, sped up, scaled to the full width between band and footer.
    const m = marksOf(s.rec);
    const speed = s.speed ?? 1;
    const spanLen = s.spans.reduce((a, [, a0, a1]) => a + (a1 - a0), 0) / speed;
    const dur = Math.max(spanLen, sayLen, s.min ?? 0);
    const c = { x: s.crop.x * DSF, y: s.crop.y * DSF, w: s.crop.w * DSF, h: s.crop.h * DSF };
    const outH = Math.min(FOOT - BAND - 30, Math.round((W * c.h) / c.w / 2) * 2);
    const y = BAND + Math.round((FOOT - BAND - outH) / 2);
    const ins = s.spans.flatMap(([k, a0, a1]) => ['-ss', (m[k]! / 1000 + a0).toFixed(3), '-t', (a1 - a0).toFixed(3), '-i', join(shorts, s.rec, 'rec.mp4')]);
    const n = s.spans.length;
    const join_ = n > 1 ? `${s.spans.map((_, j) => `[${j}:v]`).join('')}concat=n=${n}:v=1:a=0[r]` : `[0:v]null[r]`;
    const filter = `${join_};[r]setpts=(PTS-STARTPTS)/${speed},fps=${FPS},crop=${c.w}:${c.h}:${c.x}:${c.y},scale=${W}:${outH}:flags=lanczos,tpad=stop_mode=clone:stop_duration=6[app];` +
      `[${n}:v][app]overlay=0:${y}:shortest=0[b];[b][${n + 1}:v]overlay=0:0[c];[c][${n + 2}:v]overlay=0:0,format=yuv420p[v]`;
    ff([...ins, ...loopIn(bg), ...loopIn(captionPng(s.caption, false)), ...loopIn(foot), '-filter_complex', filter, '-map', '[v]', '-t', dur.toFixed(3), ...enc, file]);
    segs.push({ file, dur: probe(file), say: s.say, audio: s.audio });
  }

  const list = join(work, `${name}.txt`);
  writeFileSync(list, segs.map((s) => `file '${p(s.file)}'`).join('\n') + '\n');
  const video = join(work, `${name}-video.mp4`);
  ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', video]);
  const total = segs.reduce((a, s) => a + s.dur, 0);

  // Soundtrack: narration and demo audio at each shot's start, a quiet bed underneath.
  const inputs: string[] = [], parts: string[] = [];
  let at = 0, k = 0;
  for (const s of segs) {
    const clips: { file: string; from: number; to?: number; lead: number }[] = [];
    if (s.say) clips.push({ file: voiceFile(s.say), from: 0, lead: 0.08 });
    if (s.audio) clips.push({ ...s.audio, lead: 0.05 });
    for (const a of clips) {
      inputs.push('-i', a.file);
      const ms = Math.round((at + a.lead) * 1000);
      parts.push(`[${k}:a]atrim=${a.from}${a.to ? `:${a.to}` : ''},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[n${k}]`);
      k++;
    }
    at += s.dur;
  }
  inputs.push('-stream_loop', '-1', '-i', join(promo, 'media', 'calm-bed.wav'));
  const mix = `${parts.join(';')};${parts.map((_, i) => `[n${i}]`).join('')}amix=inputs=${parts.length}:normalize=0,apad[fg];` +
    `[${k}:a]atrim=0:${total.toFixed(2)},volume=-24dB,afade=t=out:st=${(total - 1).toFixed(2)}:d=1[bed];` +
    `[fg][bed]amix=inputs=2:normalize=0:duration=longest,atrim=0:${total.toFixed(2)},loudnorm=I=-14:TP=-1.5:LRA=11[a]`;
  const audio = join(work, `${name}-audio.m4a`);
  ff([...inputs, '-filter_complex', mix, '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', audio]);
  const out = join(shorts, `frameforge-short-${name}.mp4`);
  ff(['-i', video, '-i', audio, '-map', '0:v', '-map', '1:a', '-c', 'copy', '-shortest', '-movflags', '+faststart', out]);
  console.log(`${name}: ${total.toFixed(1)} s  (${segs.map((s) => s.dur.toFixed(1)).join(' + ')})`);
}
