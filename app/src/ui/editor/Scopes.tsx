/**
 * Video scopes over the preview: waveform, RGB parade, vectorscope and histogram of the frame the
 * engine just drew (the same pixels export writes). Updates about ten times a second while open.
 */
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { SKIN_TONE_ANGLE, VECTOR_TARGETS, histogram, vectorscope, waveform, type ScopeChannel } from '@core/scopes';
import { IconButton } from '../components/Button';
import styles from './Scopes.module.css';

type Mode = 'waveform' | 'parade' | 'vector' | 'histogram';
const MODES: Array<{ id: Mode; label: string }> = [
  { id: 'waveform', label: 'Waveform' }, { id: 'parade', label: 'Parade' }, { id: 'vector', label: 'Vectorscope' }, { id: 'histogram', label: 'Histogram' },
];
/** Pixels sampled from the frame (wide side). Enough for a readable scope, cheap to compute. */
const SAMPLE = 320;
const W = 288, H = 160;
/** Trace colours per channel (data colours, not UI chrome). */
const TRACE: Record<ScopeChannel, [number, number, number]> = { y: [214, 226, 214], r: [255, 92, 92], g: [96, 220, 120], b: [96, 150, 255] };

let lastMode: Mode = 'waveform';

export function Scopes({ source, onClose }: { source: () => HTMLCanvasElement | null; onClose(): void }) {
  const [mode, setMode] = useState<Mode>(lastMode);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    lastMode = mode;
    const out = canvasRef.current!;
    const ctx = out.getContext('2d')!;
    const sample = document.createElement('canvas');
    const sctx = sample.getContext('2d', { willReadFrequently: true })!;
    const line = getComputedStyle(out).getPropertyValue('--scope-grid').trim() || 'rgba(255,255,255,0.12)';
    let timer = 0;
    const draw = () => {
      const src = source();
      if (src && src.width && src.height) {
        const k = SAMPLE / Math.max(src.width, src.height);
        sample.width = Math.max(1, Math.round(src.width * k));
        sample.height = Math.max(1, Math.round(src.height * k));
        sctx.drawImage(src, 0, 0, sample.width, sample.height);
        const frame = { data: sctx.getImageData(0, 0, sample.width, sample.height).data, width: sample.width, height: sample.height };
        ctx.clearRect(0, 0, W, H);
        if (mode === 'waveform') drawWave(ctx, [waveform(frame, W, 'y')], ['y'], line);
        else if (mode === 'parade') drawWave(ctx, (['r', 'g', 'b'] as const).map((c) => waveform(frame, Math.floor(W / 3), c)), ['r', 'g', 'b'], line);
        else if (mode === 'vector') drawVector(ctx, vectorscope(frame, H), line);
        else drawHistogram(ctx, histogram(frame), line);
      }
      timer = window.setTimeout(() => requestAnimationFrame(draw), 100);
    };
    draw();
    return () => window.clearTimeout(timer);
  }, [mode, source]);

  return (
    <section className={styles.scopes} aria-label="Video scopes">
      <header className={styles.header}>
        <div className={styles.modes} role="radiogroup" aria-label="Scope">
          {MODES.map((m) => <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} onClick={() => setMode(m.id)}>{m.label}</button>)}
        </div>
        <IconButton label="Close scopes" onClick={onClose}><X size={14} /></IconButton>
      </header>
      <canvas ref={canvasRef} className={styles.canvas} width={W} height={H} data-testid="scope-canvas" data-mode={mode}
        aria-label={`${MODES.find((m) => m.id === mode)!.label} of the current frame`} role="img" />
    </section>
  );
}

/** Brightness of a trace cell from its pixel count (log, so faint detail still shows). */
const glow = (n: number, max: number) => (n ? Math.min(1, 0.18 + Math.log1p(n) / Math.log1p(max)) : 0);

function drawWave(ctx: CanvasRenderingContext2D, waves: Uint32Array[], channels: ScopeChannel[], line: string) {
  const img = ctx.createImageData(W, H);
  const cols = waves[0]!.length / 256;
  waves.forEach((wave, w) => {
    const [cr, cg, cb] = TRACE[channels[w]!];
    let max = 1;
    for (const v of wave) if (v > max) max = v;
    for (let c = 0; c < cols; c++) {
      const x = w * cols + c;
      for (let level = 0; level < 256; level++) {
        const a = glow(wave[c * 256 + level]!, max);
        if (!a) continue;
        const y = H - 1 - Math.round((level / 255) * (H - 1));
        const i = (y * W + x) * 4;
        img.data[i] = Math.max(img.data[i]!, cr * a); img.data[i + 1] = Math.max(img.data[i + 1]!, cg * a); img.data[i + 2] = Math.max(img.data[i + 2]!, cb * a); img.data[i + 3] = 255;
      }
    }
  });
  ctx.putImageData(img, 0, 0);
  // Level lines at 0, 25, 50, 75 and 100%.
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  for (const p of [0, 0.25, 0.5, 0.75, 1]) {
    const y = Math.round(H - 1 - p * (H - 1)) + 0.5;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  if (waves.length > 1) for (let w = 1; w < waves.length; w++) { const x = w * cols + 0.5; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
}

function drawVector(ctx: CanvasRenderingContext2D, grid: Uint32Array, line: string) {
  const size = Math.sqrt(grid.length);
  const ox = (W - size) / 2;
  let max = 1;
  for (const v of grid) if (v > max) max = v;
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < grid.length; i++) {
    const a = glow(grid[i]!, max);
    if (!a) continue;
    img.data[i * 4] = 200 * a; img.data[i * 4 + 1] = 235 * a; img.data[i * 4 + 2] = 200 * a; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, ox, 0);
  const cx = ox + size / 2, cy = size / 2, r = size / 2;
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(cx, cy, r - 0.5, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy); ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r); ctx.stroke();
  // Skin-tone line.
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(SKIN_TONE_ANGLE) * r, cy - Math.sin(SKIN_TONE_ANGLE) * r); ctx.stroke();
  // 75% colour-bar targets.
  ctx.font = '9px sans-serif';
  ctx.fillStyle = line;
  for (const t of VECTOR_TARGETS) {
    const x = cx + t.cb * size, y = cy - t.cr * size;
    ctx.strokeRect(x - 4, y - 4, 8, 8);
    ctx.fillText(t.label, x + 6, y + 3);
  }
}

function drawHistogram(ctx: CanvasRenderingContext2D, h: Record<ScopeChannel, Uint32Array>, line: string) {
  let max = 1;
  for (const c of ['r', 'g', 'b'] as const) for (let i = 1; i < 255; i++) max = Math.max(max, h[c][i]!);
  ctx.globalCompositeOperation = 'lighter';
  for (const c of ['r', 'g', 'b'] as const) {
    const [r, g, b] = TRACE[c];
    ctx.fillStyle = `rgba(${r},${g},${b},0.55)`;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let i = 0; i < 256; i++) ctx.lineTo((i / 255) * W, H - Math.min(1, h[c][i]! / max) * (H - 2));
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = line;
  for (const p of [0.25, 0.5, 0.75]) { const x = Math.round(p * W) + 0.5; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
}
