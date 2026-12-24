/** Speed tab: constant speed or a speed curve, reverse, and freeze frame. */
import { useRef } from 'react';
import { Snowflake } from 'lucide-react';
import { RAMP_MAX, RAMP_MIN, RAMP_PRESETS, averageSpeed, rampSpeedAt } from '@core/clipTime';
import { setRamp, setReverse, setSpeed } from '@core/commands';
import { MAX_SPEED, MIN_SPEED, type MediaClip, type SpeedPoint } from '@core/model';
import { useEditor } from '../../state/editorStore';
import { useMedia } from '../../state/mediaStore';
import { freezeFrameAtPlayhead } from '../timelineActions';
import styles from '../Inspector.module.css';
import { Section, Slider } from './controls';

const SPEEDS = [0.5, 1, 1.5, 2, 3];

export function SpeedPanel({ clip, isVideo }: { clip: MediaClip; isVideo: boolean }) {
  const dispatch = useEditor((s) => s.dispatch);
  const reverse = useMedia((s) => s.byAsset[clip.assetId]?.reverse);
  const curve = !!clip.ramp;
  return (
    <>
      <Section title="Speed">
        <span className={styles.segmented} role="group" aria-label="Speed mode">
          <button type="button" aria-pressed={!curve} onClick={() => curve && dispatch(setRamp(clip.id, null))}>Constant</button>
          <button type="button" aria-pressed={curve} onClick={() => !curve && dispatch(setRamp(clip.id, RAMP_PRESETS[0]!.points))}>Curve</button>
        </span>
        {!curve ? (
          <>
            <Slider label="Speed" ariaLabel="Clip speed" min={MIN_SPEED} max={MAX_SPEED} step={0.05} value={clip.speed}
              format={(v) => `${v.toFixed(2)}×`} onChange={(v) => dispatch(setSpeed(clip.id, v))} />
            <span className={styles.segmented} role="group" aria-label="Speed presets">
              {SPEEDS.map((v) => <button key={v} type="button" aria-pressed={clip.speed === v} onClick={() => dispatch(setSpeed(clip.id, v))}>{v}×</button>)}
            </span>
            {clip.speed !== 1 && <p className={styles.hint}>Pitch is preserved. The clip gets {clip.speed > 1 ? 'shorter' : 'longer'}; later clips on the track move to fit.</p>}
          </>
        ) : (
          <>
            <div className={styles.presetGrid} role="group" aria-label="Speed curve presets">
              {RAMP_PRESETS.map((p) => (
                <button key={p.id} type="button" className={styles.preset} aria-pressed={JSON.stringify(p.points) === JSON.stringify(clip.ramp)}
                  onClick={() => dispatch(setRamp(clip.id, p.points))}>
                  <RampThumb points={p.points} />
                  <span>{p.label}</span>
                </button>
              ))}
            </div>
            <RampEditor points={clip.ramp!} onChange={(pts) => dispatch(setRamp(clip.id, pts))} />
            <p className={styles.note}>Average {averageSpeed(clip).toFixed(2)}×. Click to add a point, drag to change speed, double-click to remove. Sound is silent while a speed curve is on.</p>
          </>
        )}
      </Section>
      <Section title="Direction">
        <label className={styles.field}>
          <span className={styles.label}>Reverse</span>
          <span className={styles.numberRow}>
            <input type="checkbox" className={styles.check} checked={clip.reverse} aria-label="Play clip in reverse" onChange={(e) => dispatch(setReverse(clip.id, e.target.checked))} />
            {clip.reverse && isVideo && reverse?.status === 'running' && <span className={styles.note}>Preparing smooth reverse playback… {Math.round(reverse.progress * 100)}%</span>}
            {clip.reverse && isVideo && reverse?.status === 'failed' && <span className={styles.note}>Reverse playback couldn't be prepared; the clip still plays backwards, more slowly.</span>}
          </span>
        </label>
        {isVideo && (
          <button type="button" className={styles.action} onClick={() => void freezeFrameAtPlayhead()} title="Hold the frame under the playhead for 2 seconds (Shift+F)">
            <Snowflake size={14} /> Freeze frame at playhead
          </button>
        )}
      </Section>
    </>
  );
}

// Speed axis is logarithmic so 0.5× and 2× sit symmetrically around 1×.
const LOG_MIN = Math.log2(RAMP_MIN), LOG_MAX = Math.log2(RAMP_MAX);
const speedToY = (s: number) => 1 - (Math.log2(s) - LOG_MIN) / (LOG_MAX - LOG_MIN);
const yToSpeed = (y: number) => 2 ** (LOG_MIN + (1 - y) * (LOG_MAX - LOG_MIN));

function rampPath(points: SpeedPoint[]) {
  return Array.from({ length: 61 }, (_, i) => `${i ? 'L' : 'M'}${(i / 60).toFixed(3)} ${speedToY(rampSpeedAt(points, i / 60)).toFixed(3)}`).join(' ');
}

function RampThumb({ points }: { points: SpeedPoint[] }) {
  return (
    <svg viewBox="0 0 1 1" preserveAspectRatio="none" className={styles.presetThumb} aria-hidden>
      <path d={rampPath(points)} fill="none" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const GAP = 0.04;

function RampEditor({ points, onChange }: { points: SpeedPoint[]; onChange: (p: SpeedPoint[]) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const dragging = useRef<number | null>(null);
  const toUnit = (e: React.PointerEvent): [number, number] => {
    const r = svg.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const round = (p: SpeedPoint[]) => p.map((q) => ({ u: Math.round(q.u * 1000) / 1000, speed: Math.round(q.speed * 100) / 100 }));
  const moveTo = (i: number, u: number, speed: number) => {
    const last = points.length - 1;
    const lo = i === 0 ? 0 : points[i - 1]!.u + GAP, hi = i === last ? 1 : points[i + 1]!.u - GAP;
    const next = points.map((p) => ({ ...p }));
    next[i] = { u: i === 0 ? 0 : i === last ? 1 : Math.min(hi, Math.max(lo, u)), speed: Math.min(RAMP_MAX, Math.max(RAMP_MIN, speed)) };
    onChange(round(next));
  };
  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const [u, y] = toUnit(e);
    let i = points.findIndex((p) => Math.abs(p.u - u) < 0.04 && Math.abs(speedToY(p.speed) - y) < 0.08);
    if (i < 0) {
      if (points.length >= 16 || points.some((p) => Math.abs(p.u - u) < GAP)) return;
      i = points.findIndex((p) => p.u > u);
      onChange(round([...points.slice(0, i), { u, speed: yToSpeed(y) }, ...points.slice(i)]));
    }
    dragging.current = i;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const remove = (i: number) => { if (i > 0 && i < points.length - 1) onChange(points.filter((_, k) => k !== i)); };
  return (
    <svg ref={svg} className={styles.curve} style={{ aspectRatio: '2 / 1' }} viewBox="-0.035 -0.07 1.07 1.14" preserveAspectRatio="none"
      role="group" aria-label="Speed curve"
      onPointerDown={onDown} onPointerMove={(e) => { if (dragging.current !== null) { const [u, y] = toUnit(e); moveTo(dragging.current, u, yToSpeed(y)); } }}
      onPointerUp={() => { dragging.current = null; }}>
      <line className={styles.curveGrid} x1={0} x2={1} y1={speedToY(1)} y2={speedToY(1)} />
      <text x={0.01} y={speedToY(1) - 0.03} className={styles.curveText}>1×</text>
      <path d={rampPath(points)} fill="none" stroke="var(--ff-heat)" vectorEffect="non-scaling-stroke" style={{ strokeWidth: 2 }} />
      {points.map((p, i) => (
        <circle key={i} cx={p.u} cy={speedToY(p.speed)} r={0.025} className={styles.curvePoint} tabIndex={0} role="slider"
          aria-label={`Speed point ${i + 1}`} aria-valuemin={RAMP_MIN} aria-valuemax={RAMP_MAX} aria-valuenow={p.speed} aria-valuetext={`${p.speed.toFixed(2)}×`}
          onDoubleClick={(e) => { e.stopPropagation(); remove(i); }}
          onKeyDown={(e) => {
            const f = ({ ArrowUp: 1.1, ArrowDown: 1 / 1.1 } as Record<string, number>)[e.key];
            const du = ({ ArrowLeft: -0.02, ArrowRight: 0.02 } as Record<string, number>)[e.key];
            if (f) { e.preventDefault(); moveTo(i, p.u, p.speed * f); }
            if (du) { e.preventDefault(); moveTo(i, p.u + du, p.speed); }
            if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(i); }
          }} />
      ))}
    </svg>
  );
}
