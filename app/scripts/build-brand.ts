// Builds the FrameForge brand kit into ../brand from the logo geometry below (the same geometry as
// src/ui/brand/LogoMark.tsx and scripts/make-icon.ts). SVG masters are written directly; PNGs and
// social images are rendered by Electron (scripts/brand/render-main.cjs).
//   node scripts/build-brand.ts
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const appDir = join(import.meta.dirname, '..');
const out = join(appDir, '..', 'brand');
const require = createRequire(import.meta.url);
const electronExe = require('electron') as unknown as string;
mkdirSync(out, { recursive: true });

// ---------------------------------------------------------------- tokens (from tokens.css)
const C = {
  bg: '#121318', surface: '#1E2028', line: '#383C4A', text: '#ECEEF3', text2: '#A2A7B6', text3: '#6C7182',
  heatHi: '#FFD27A', heat: '#F4B740', heatLo: '#E0861F', ink: '#121318', paper: '#F5F5F2',
  video: ['#3D63A8', '#6F95DC'], audio: ['#2B7F6A', '#4FC2A2'], titleText: ['#7A4F9E', '#B487DB'], caption: ['#8A6A2C', '#D9B25E'],
};
const fontB64 = readFileSync(join(appDir, 'node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wdth-normal.woff2')).toString('base64');
const fontFace = `@font-face{font-family:'Instrument Sans';src:url(data:font/woff2;base64,${fontB64}) format('woff2');font-weight:400 700;font-stretch:75% 100%}`;
const WORD = { weight: 640, stretch: 92, tracking: -0.01 }; // the wordmark's settings

// ---------------------------------------------------------------- the mark (64×64 units)
type MarkOpts = { tile?: boolean; perforations?: boolean; fill?: 'gradient' | string; id?: string };
function markBody({ tile = true, perforations = true, fill = 'gradient', id = 'ff' }: MarkOpts = {}): string {
  const paint = fill === 'gradient' ? `url(#${id}-heat)` : fill;
  const defs = fill === 'gradient'
    ? `<defs><linearGradient id="${id}-heat" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.heatHi}"/><stop offset="0.5" stop-color="${C.heat}"/><stop offset="1" stop-color="${C.heatLo}"/></linearGradient></defs>`
    : '';
  const tileSvg = tile
    ? `<rect x="2" y="2" width="60" height="60" rx="14" fill="${C.surface}"/><rect x="2.75" y="2.75" width="58.5" height="58.5" rx="13.25" fill="none" stroke="${C.line}" stroke-width="1.5"/>`
    : '';
  const perf = tile && perforations
    ? [13, 23, 33, 43].map((x) => `<rect x="${x + 1}" y="7" width="6" height="3" rx="1" fill="${C.line}"/><rect x="${x + 1}" y="54" width="6" height="3" rx="1" fill="${C.line}"/>`).join('')
    : '';
  const ff = `<g fill="${paint}"><rect x="14" y="16" width="36" height="8" rx="2"/><rect x="14" y="16" width="8" height="32" rx="2"/><rect x="32" y="16" width="8" height="32" rx="2"/><rect x="14" y="30" width="14" height="7" rx="2"/><rect x="32" y="30" width="14" height="7" rx="2"/></g>`;
  return defs + tileSvg + perf + ff;
}
const svgDoc = (w: number, h: number, body: string, extra = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"${extra}>${body}</svg>\n`;
// Glyph-only marks are cropped to the FF (x 14–50, y 16–48) with even padding.
const glyphDoc = (fill: string) => svgDoc(44, 40, `<g transform="translate(-10 -12)">${markBody({ tile: false, fill, id: 'g' })}</g>`);

// ---------------------------------------------------------------- render helpers
type Render = { html: string; width: number; height: number; out: string };
const renders: Render[] = [];
const page = (body: string, css = '') =>
  `<!doctype html><html><head><meta charset="utf-8"><style>${fontFace}html,body{margin:0;background:transparent}*{box-sizing:border-box}body{font-family:'Instrument Sans';-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision;font-variant-numeric:tabular-nums}${css}</style></head><body>${body}</body></html>`;
const svgPage = (svg: string, w: number, h: number) =>
  page(svg.replace(/width="[\d.]+" height="[\d.]+"/, `width="${w}" height="${h}"`), 'svg{display:block}');

function runElectron(jobs: object): { widths: Record<string, number> } {
  const file = join(out, '.jobs.json');
  writeFileSync(file, JSON.stringify(jobs));
  const stdout = execFileSync(electronExe, [join(appDir, 'scripts/brand/render-main.cjs'), file], { encoding: 'utf8', maxBuffer: 64 << 20 });
  execFileSync(process.execPath, ['-e', `require('fs').rmSync(${JSON.stringify(file)})`]);
  return JSON.parse(stdout.trim().split('\n').pop()!);
}

// ---------------------------------------------------------------- lockups
const wordStyle = (size: number, color: string) =>
  `font-family:'Instrument Sans';font-weight:${WORD.weight};font-stretch:${WORD.stretch}%;letter-spacing:${WORD.tracking}em;font-size:${size}px;fill:${color};color:${color}`;
const H_SIZE = 34, S_SIZE = 22;
const { widths } = runElectron({
  measure: [
    { id: 'h', html: page(`<span id="m" style="${wordStyle(H_SIZE, '#000')};white-space:nowrap">FrameForge</span>`) },
    { id: 's', html: page(`<span id="m" style="${wordStyle(S_SIZE, '#000')};white-space:nowrap">FrameForge</span>`) },
  ],
});
const hw = Math.ceil(widths.h! + 2), sw = Math.ceil(widths.s! + 2);
function lockupH(textColor: string) {
  const w = 64 + 16 + hw + 2;
  return svgDoc(w, 64, `<style>${fontFace}</style>${markBody({ id: 'lh' })}<text x="80" y="44.5" style="${wordStyle(H_SIZE, textColor)}">FrameForge</text>`);
}
function lockupS(textColor: string) {
  const w = Math.max(64, sw) + 8, cx = w / 2;
  return svgDoc(w, 100, `<style>${fontFace}</style><g transform="translate(${cx - 32} 0)">${markBody({ id: 'ls' })}</g><text x="${cx}" y="94" text-anchor="middle" style="${wordStyle(S_SIZE, textColor)}">FrameForge</text>`);
}

const svgs: Record<string, string> = {
  'mark.svg': svgDoc(64, 64, markBody()),
  'mark-small.svg': svgDoc(64, 64, markBody({ perforations: false, fill: C.heat })),
  'glyph-gold.svg': glyphDoc('gradient'),
  'glyph-white.svg': glyphDoc('#FFFFFF'),
  'glyph-black.svg': glyphDoc('#000000'),
  'lockup-horizontal-on-dark.svg': lockupH(C.text),
  'lockup-horizontal-on-light.svg': lockupH(C.ink),
  'lockup-stacked-on-dark.svg': lockupS(C.text),
  'lockup-stacked-on-light.svg': lockupS(C.ink),
};
mkdirSync(join(out, 'logo', 'png'), { recursive: true });
for (const [name, svg] of Object.entries(svgs)) writeFileSync(join(out, 'logo', name), svg);
const dims = (svg: string) => { const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!; return [Number(m[1]), Number(m[2])] as const; };

for (const s of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
  renders.push({ html: svgPage(s <= 32 ? svgs['mark-small.svg']! : svgs['mark.svg']!, s, s), width: s, height: s, out: join(out, 'logo/png', `mark-${s}.png`) });
}
for (const g of ['gold', 'white', 'black']) renders.push({ html: svgPage(svgs[`glyph-${g}.svg`]!, 528, 480), width: 528, height: 480, out: join(out, 'logo/png', `glyph-${g}-480.png`) });
for (const name of ['lockup-horizontal-on-dark', 'lockup-horizontal-on-light', 'lockup-stacked-on-dark', 'lockup-stacked-on-light']) {
  const [w, h] = dims(svgs[`${name}.svg`]!);
  for (const height of [128, 512]) {
    const width = Math.round((w / h) * height);
    renders.push({ html: svgPage(svgs[`${name}.svg`]!, width, height), width, height, out: join(out, 'logo/png', `${name}-${height}.png`) });
  }
}

// ---------------------------------------------------------------- social images
// The timeline strip is the brand's motif: the editor's own tracks, with the gold playhead
// marking "now". Clip layout and waveform are fixed (seeded), so rebuilds are identical.
function rand(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function timeline(width: number, height: number, playhead: number, seed = 7): string {
  const r = rand(seed), rows = [
    { colors: C.caption, h: 0.2 }, { colors: C.titleText, h: 0.22 }, { colors: C.video, h: 0.3 }, { colors: C.audio, h: 0.28 },
  ];
  const gap = height * 0.04;
  let y = 0, body = '';
  for (const [i, row] of rows.entries()) {
    const rh = (height - gap * (rows.length - 1)) * row.h;
    let x = -r() * 120;
    while (x < width) {
      const w = (i === 2 ? 180 : i === 3 ? 420 : 110) + r() * (i === 3 ? 300 : 200);
      if (r() > (i === 1 ? 0.45 : 0.08)) {
        body += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(w - 6).toFixed(1)}" height="${rh.toFixed(1)}" rx="5" fill="${row.colors[0]}"/>`;
        body += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="3" height="${rh.toFixed(1)}" rx="1.5" fill="${row.colors[1]}"/>`;
        if (i === 3) for (let wx = x + 10; wx < x + w - 14; wx += 5) {
          const a = (0.25 + 0.75 * r() * Math.abs(Math.sin(wx / 37))) * rh * 0.8;
          body += `<rect x="${wx.toFixed(1)}" y="${(y + (rh - a) / 2).toFixed(1)}" width="2.4" height="${a.toFixed(1)}" rx="1" fill="${row.colors[1]}" opacity="0.85"/>`;
        }
        if (i === 2) for (let fx = x + 8; fx < x + w - 30; fx += rh * 1.5) body += `<rect x="${fx.toFixed(1)}" y="${(y + rh * 0.18).toFixed(1)}" width="${(rh * 1.3).toFixed(1)}" height="${(rh * 0.64).toFixed(1)}" rx="3" fill="${row.colors[1]}" opacity="0.18"/>`;
      }
      x += w;
    }
    y += rh + gap;
  }
  const px = width * playhead;
  body += `<rect x="${px - 1.5}" y="-14" width="3" height="${height + 14}" fill="${C.heat}"/><path d="M${px - 9} -26 h18 v8 l-9 9 l-9 -9 z" fill="${C.heat}"/>`;
  return `<svg width="${width}" height="${height + 30}" viewBox="0 -30 ${width} ${height + 30}" style="display:block;overflow:visible">${body}</svg>`;
}
const lockupInline = (height: number, color = C.text) => svgs['lockup-horizontal-on-dark.svg']!.replace(`fill:${C.text};color:${C.text}`, `fill:${color};color:${color}`)
  .replace(/width="[\d.]+" height="[\d.]+"/, `height="${height}" style="display:block"`);
const socialCss = `
  .frame{position:relative;overflow:hidden;background:${C.bg};color:${C.text}}
  .frame::before{content:'';position:absolute;inset:0;background:radial-gradient(120% 90% at 85% 115%, rgba(244,183,64,.10), transparent 55%)}
  h1{margin:0;font-weight:680;font-stretch:84%;letter-spacing:-0.022em;line-height:.98}
  p{margin:0;color:${C.text2};font-weight:440;letter-spacing:-0.003em;line-height:1.35}
  .tl{position:absolute;left:0;right:0}`;

function social(name: string, width: number, height: number, inner: string) {
  renders.push({ html: page(`<div class="frame" style="width:${width}px;height:${height}px">${inner}</div>`, socialCss), width, height, out: join(out, 'social', name) });
}
social('github-social-preview-1280x640.png', 1280, 640, `
  <div style="position:absolute;left:72px;top:64px">${lockupInline(44)}</div>
  <h1 style="position:absolute;left:72px;top:150px;width:1000px;font-size:76px">The free video editor for<br>TikTok, Reels and Shorts.</h1>
  <p style="position:absolute;left:74px;top:338px;font-size:27px;width:980px">Open source for Windows. No watermark, no subscription, no account.</p>
  <div class="tl" style="top:424px">${timeline(1280, 180, 0.64)}</div>`);
social('readme-banner-1600x500.png', 1600, 500, `
  <div style="position:absolute;left:88px;top:76px">${lockupInline(52)}</div>
  <h1 style="position:absolute;left:88px;top:170px;font-size:64px;width:1300px">The free video editor for TikTok, Reels and Shorts.</h1>
  <p style="position:absolute;left:90px;top:252px;font-size:26px">Open source for Windows. No watermark, no subscription, no account.</p>
  <div class="tl" style="top:324px">${timeline(1600, 140, 0.7, 11)}</div>`);
social('x-header-1500x500.png', 1500, 500, `
  <h1 style="position:absolute;right:80px;top:96px;font-size:62px;text-align:right">Edit short-form video.<br>Free, on your PC.</h1>
  <p style="position:absolute;right:82px;top:240px;font-size:24px;text-align:right">FrameForge: open source for Windows</p>
  <div class="tl" style="top:318px">${timeline(1500, 146, 0.58, 3)}</div>`);
social('youtube-banner-2560x1440.png', 2560, 1440, `
  <div style="position:absolute;left:507px;top:520px;width:1546px;height:423px">
    <div style="position:absolute;left:0;top:8px">${lockupInline(60)}</div>
    <h1 style="position:absolute;left:0;top:106px;font-size:80px">The free video editor for<br>TikTok, Reels and Shorts.</h1>
    <p style="position:absolute;left:2px;top:292px;font-size:32px">Open source for Windows. No watermark, no subscription, no account.</p>
  </div>
  <div class="tl" style="top:1000px">${timeline(2560, 230, 0.62, 5)}</div>`);
social('avatar-800.png', 800, 800, `
  <div style="position:absolute;inset:0;display:grid;place-items:center">${svgs['glyph-gold.svg']!.replace(/width="44" height="40"/, 'width="440" height="400"')}</div>`);

const rendered = runElectron({ render: renders });
void rendered;
console.log(`Brand kit written to brand/: ${Object.keys(svgs).length} SVGs, ${renders.length} PNGs.`);
