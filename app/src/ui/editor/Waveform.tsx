import { useEffect, useRef } from 'react';

interface WaveformProps {
  peaks: Uint8Array;
  /** Peaks per second in `peaks`. */
  rate: number;
  /** Source range to draw, in seconds. */
  from: number;
  to: number;
  color: string;
  className?: string;
  /** Linear gain applied to the drawn amplitude (clip volume). */
  gain?: number;
  /** Draw right-to-left (a reversed clip plays its audio backwards). */
  mirrored?: boolean;
}

/** Mirrored peak waveform drawn to a canvas sized to its element. */
export function Waveform({ peaks, rate, from, to, color, className, gain = 1, mirrored = false }: WaveformProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.min(8192, Math.max(1, Math.round(canvas.clientWidth * dpr)));
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, w, h);
      const m = /^var\((--[\w-]+)\)$/.exec(color);
      ctx.fillStyle = m ? getComputedStyle(canvas).getPropertyValue(m[1]!).trim() || '#888' : color;
      const span = Math.max(1e-6, to - from);
      const mid = h / 2;
      for (let x = 0; x < w; x++) {
        const a = Math.floor((from + (x / w) * span) * rate);
        const b = Math.max(a + 1, Math.floor((from + ((x + 1) / w) * span) * rate));
        let peak = 0;
        for (let i = a; i < b && i < peaks.length; i++) peak = Math.max(peak, peaks[i]!);
        const amp = Math.min(1, (peak / 255) * gain) * mid;
        ctx.fillRect(x, mid - amp, 1, Math.max(1, amp * 2));
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [peaks, rate, from, to, color, gain]);
  return <canvas ref={ref} className={className} style={{ width: '100%', height: '100%', display: 'block', transform: mirrored ? 'scaleX(-1)' : undefined }} />;
}
