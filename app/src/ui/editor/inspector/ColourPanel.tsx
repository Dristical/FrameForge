/**
 * Colour tab: basic adjustments, colour wheels, HSL, curves and LUTs. Everything dispatches grade
 * commands; the compositor renders the result identically in preview and export.
 */
import { useRef, useState } from 'react';
import { RotateCcw, Upload } from 'lucide-react';
import { resetGrade, setEffects, setGrade, type GradeSection } from '@core/commands';
import { HSL_CENTRES, sampleCurve } from '@core/color';
import { HSL_RANGES, type ColorGrade, type Curve, type HslRange, type MediaClip, type Project, type Wheel } from '@core/model';
import { IconButton } from '../../components/Button';
import { importLut, lutFromPath } from '../../media/luts';
import { usePackItems } from '../../state/packStore';
import { useEditor } from '../../state/editorStore';
import styles from '../Inspector.module.css';
import { Section, Slider, signed } from './controls';

export function ColourPanel({ project, clip }: { project: Project; clip: MediaClip }) {
  return (
    <>
      <BasicSection clip={clip} />
      <WheelsSection clip={clip} />
      <HslSection clip={clip} />
      <CurvesSection clip={clip} />
      <LutSection project={project} clip={clip} />
    </>
  );
}

function ResetButton({ clip, section, label, extra }: { clip: MediaClip; section: GradeSection; label: string; extra?: () => void }) {
  const dispatch = useEditor((s) => s.dispatch);
  return (
    <IconButton label={label} size="default" onClick={() => { dispatch(resetGrade(clip.id, section)); extra?.(); }}>
      <RotateCcw size={14} />
    </IconButton>
  );
}

// ---------------------------------------------------------------- basic

function BasicSection({ clip }: { clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const g = clip.grade, fx = clip.effects;
  const changed = g.exposure || g.tint || g.highlights || g.shadows || fx.brightness || fx.contrast || fx.saturation || fx.temperature;
  const grade = (key: 'exposure' | 'tint' | 'highlights' | 'shadows') => (v: number) => dispatch(setGrade(clip.id, { [key]: v }));
  const effect = (key: 'brightness' | 'contrast' | 'saturation' | 'temperature') => (v: number) => dispatch(setEffects(clip.id, { [key]: v }));
  return (
    <Section title="Adjust" actions={!!changed && (
      <ResetButton clip={clip} section="basic" label="Reset adjustments"
        extra={() => dispatch(setEffects(clip.id, { brightness: 0, contrast: 0, saturation: 0, temperature: 0 }))} />
    )}>
      <Slider label="Exposure" min={-1} max={1} step={0.01} value={g.exposure} format={(v) => `${v > 0 ? '+' : ''}${(v * 2).toFixed(1)} EV`} onChange={grade('exposure')} />
      <Slider label="Contrast" min={-1} max={1} step={0.01} value={fx.contrast} format={signed} onChange={effect('contrast')} />
      <Slider label="Brightness" min={-1} max={1} step={0.01} value={fx.brightness} format={signed} onChange={effect('brightness')} />
      <Slider label="Highlights" min={-1} max={1} step={0.01} value={g.highlights} format={signed} onChange={grade('highlights')} />
      <Slider label="Shadows" min={-1} max={1} step={0.01} value={g.shadows} format={signed} onChange={grade('shadows')} />
      <Slider label="Saturation" min={-1} max={1} step={0.01} value={fx.saturation} format={signed} onChange={effect('saturation')} />
      <Slider label="Temperature" min={-1} max={1} step={0.01} value={fx.temperature} format={signed} onChange={effect('temperature')} />
      <Slider label="Tint" min={-1} max={1} step={0.01} value={g.tint} format={signed} onChange={grade('tint')} />
    </Section>
  );
}

// ---------------------------------------------------------------- wheels

const WHEELS: Array<{ key: 'lift' | 'gamma' | 'gain'; label: string; hint: string }> = [
  { key: 'lift', label: 'Shadows', hint: 'Lift' },
  { key: 'gamma', label: 'Midtones', hint: 'Gamma' },
  { key: 'gain', label: 'Highlights', hint: 'Gain' },
];

function WheelsSection({ clip }: { clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const changed = WHEELS.some(({ key }) => clip.grade[key].x || clip.grade[key].y || clip.grade[key].level);
  return (
    <Section title="Colour wheels" actions={changed && <ResetButton clip={clip} section="wheels" label="Reset colour wheels" />}>
      <div className={styles.wheels}>
        {WHEELS.map(({ key, label, hint }) => (
          <ColourWheel key={key} label={label} hint={hint} wheel={clip.grade[key]} onChange={(w) => dispatch(setGrade(clip.id, { [key]: w }))} />
        ))}
      </div>
    </Section>
  );
}

/** Hue runs counter-clockwise from red at 3 o'clock, matching wheelVector in core/color. */
const WHEEL_BG = 'conic-gradient(from 90deg, hsl(0 70% 55%), hsl(300 70% 55%), hsl(240 70% 55%), hsl(180 70% 55%), hsl(120 70% 55%), hsl(60 70% 55%), hsl(0 70% 55%))';

function ColourWheel({ label, hint, wheel, onChange }: { label: string; hint: string; wheel: Wheel; onChange: (w: Partial<Wheel>) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const setFromPointer = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    let x = ((e.clientX - r.left) / r.width) * 2 - 1;
    let y = -(((e.clientY - r.top) / r.height) * 2 - 1);
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    onChange({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const d = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] } as Record<string, [number, number]>)[e.key];
    if (d) { e.preventDefault(); onChange({ x: wheel.x + d[0], y: wheel.y + d[1] }); }
    if (e.key === 'Home' || e.key === 'Delete') { e.preventDefault(); onChange({ x: 0, y: 0 }); }
  };
  const amount = Math.round(Math.hypot(wheel.x, wheel.y) * 100);
  const hue = Math.round(((Math.atan2(wheel.y, wheel.x) * 180) / Math.PI + 360) % 360);
  return (
    <div className={styles.wheel}>
      <div ref={ref} className={styles.wheelPad} style={{ background: WHEEL_BG }} role="slider" tabIndex={0}
        aria-label={`${label} colour`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={amount}
        aria-valuetext={amount ? `Hue ${hue}°, strength ${amount}%` : 'Neutral'} title={`${hint}: drag to tint, double-click to reset`}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setFromPointer(e); }}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setFromPointer(e); }}
        onDoubleClick={() => onChange({ x: 0, y: 0 })} onKeyDown={onKey}>
        <span className={styles.wheelDot} style={{ left: `${50 + wheel.x * 50}%`, top: `${50 - wheel.y * 50}%` }} />
      </div>
      <input type="range" className={styles.range} min={-1} max={1} step={0.01} value={wheel.level} aria-label={`${label} level`}
        style={{ '--fill': `${((wheel.level + 1) / 2) * 100}%` } as React.CSSProperties} onChange={(e) => onChange({ level: Number(e.target.value) })} />
      <span className={styles.wheelLabel}>{label}</span>
    </div>
  );
}

// ---------------------------------------------------------------- HSL

const RANGE_LABEL: Record<HslRange, string> = {
  red: 'Reds', orange: 'Oranges', yellow: 'Yellows', green: 'Greens', aqua: 'Aquas', blue: 'Blues', purple: 'Purples', magenta: 'Magentas',
};

function HslSection({ clip }: { clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const [range, setRange] = useState<HslRange>('red');
  const adj = clip.grade.hsl[range];
  const changed = HSL_RANGES.some((r) => clip.grade.hsl[r].h || clip.grade.hsl[r].s || clip.grade.hsl[r].l);
  const set = (k: 'h' | 's' | 'l') => (v: number) => dispatch(setGrade(clip.id, { hsl: { [range]: { [k]: v } } }));
  return (
    <Section title="HSL" actions={changed && <ResetButton clip={clip} section="hsl" label="Reset HSL" />}>
      <div className={styles.swatches} role="radiogroup" aria-label="Colour range">
        {HSL_RANGES.map((r, i) => {
          const a = clip.grade.hsl[r];
          return (
            <button key={r} type="button" role="radio" aria-checked={r === range} aria-label={RANGE_LABEL[r]} title={RANGE_LABEL[r]}
              className={`${styles.swatch} ${a.h || a.s || a.l ? styles.swatchChanged : ''}`}
              style={{ background: `hsl(${HSL_CENTRES[i]} 75% 52%)` }} onClick={() => setRange(r)} />
          );
        })}
      </div>
      <Slider label="Hue" ariaLabel={`${RANGE_LABEL[range]} hue`} min={-1} max={1} step={0.01} value={adj.h} format={(v) => `${v > 0 ? '+' : ''}${Math.round(v * 30)}°`} onChange={set('h')} />
      <Slider label="Saturation" ariaLabel={`${RANGE_LABEL[range]} saturation`} min={-1} max={1} step={0.01} value={adj.s} format={signed} onChange={set('s')} />
      <Slider label="Lightness" ariaLabel={`${RANGE_LABEL[range]} lightness`} min={-1} max={1} step={0.01} value={adj.l} format={signed} onChange={set('l')} />
    </Section>
  );
}

// ---------------------------------------------------------------- curves

type Channel = keyof ColorGrade['curves'];
const CHANNELS: Array<{ id: Channel; label: string; stroke: string }> = [
  { id: 'master', label: 'Luma', stroke: 'var(--ff-text)' },
  { id: 'red', label: 'Red', stroke: 'hsl(0 75% 60%)' },
  { id: 'green', label: 'Green', stroke: 'hsl(120 55% 50%)' },
  { id: 'blue', label: 'Blue', stroke: 'hsl(220 80% 62%)' },
];

function CurvesSection({ clip }: { clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const [channel, setChannel] = useState<Channel>('master');
  const curves = clip.grade.curves;
  const changed = CHANNELS.some(({ id }) => curves[id].length !== 2 || curves[id][0]![1] !== 0 || curves[id][1]![1] !== 1);
  const info = CHANNELS.find((c) => c.id === channel)!;
  return (
    <Section title="Curves" actions={changed && <ResetButton clip={clip} section="curves" label="Reset curves" />}>
      <span className={styles.segmented} role="group" aria-label="Curve channel">
        {CHANNELS.map((c) => <button key={c.id} type="button" aria-pressed={c.id === channel} onClick={() => setChannel(c.id)}>{c.label}</button>)}
      </span>
      <CurveEditor curve={curves[channel]} stroke={info.stroke} label={`${info.label} curve`}
        onChange={(c) => dispatch(setGrade(clip.id, { curves: { [channel]: c } }))} />
      <p className={styles.note}>Click the curve to add a point, drag to shape it, double-click a point to remove it.</p>
    </Section>
  );
}

const GAP = 0.02;

function CurveEditor({ curve, stroke, label, onChange }: { curve: Curve; stroke: string; label: string; onChange: (c: Curve) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const dragging = useRef<number | null>(null);
  const samples = sampleCurve(curve);
  const path = Array.from(samples, (y, i) => `${i ? 'L' : 'M'}${(i / 255).toFixed(4)} ${(1 - y).toFixed(4)}`).join(' ');

  const toUnit = (e: React.PointerEvent): [number, number] => {
    const r = svg.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height))];
  };
  const moveTo = (i: number, x: number, y: number) => {
    const next = curve.map((p) => [...p] as [number, number]);
    const last = next.length - 1;
    const lo = i === 0 ? 0 : next[i - 1]![0] + GAP, hi = i === last ? 1 : next[i + 1]![0] - GAP;
    next[i] = [i === 0 ? 0 : i === last ? 1 : Math.min(hi, Math.max(lo, x)), Math.min(1, Math.max(0, y))];
    onChange(next.map(([a, b]) => [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000]));
  };
  const remove = (i: number) => { if (i > 0 && i < curve.length - 1) onChange(curve.filter((_, k) => k !== i)); };

  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const [x, y] = toUnit(e);
    let i = curve.findIndex(([px, py]) => Math.abs(px - x) < 0.04 && Math.abs(py - y) < 0.06);
    if (i < 0) {
      if (curve.length >= 16 || curve.some(([px]) => Math.abs(px - x) < GAP)) return;
      i = curve.findIndex(([px]) => px > x);
      onChange([...curve.slice(0, i), [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000], ...curve.slice(i)]);
    }
    dragging.current = i;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (dragging.current === null) return;
    const [x, y] = toUnit(e);
    moveTo(dragging.current, x, y);
  };
  const onKey = (i: number) => (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.05 : 0.01;
    const [x, y] = curve[i]!;
    const d = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] } as Record<string, [number, number]>)[e.key];
    if (d) { e.preventDefault(); moveTo(i, x + d[0], y + d[1]); }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(i); }
  };

  return (
    <svg ref={svg} className={styles.curve} viewBox="-0.045 -0.045 1.09 1.09" preserveAspectRatio="none" aria-label={label} role="group"
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => { dragging.current = null; }}>
      {[0.25, 0.5, 0.75].map((g) => <g key={g} className={styles.curveGrid}><line x1={g} x2={g} y1={0} y2={1} /><line y1={g} y2={g} x1={0} x2={1} /></g>)}
      <line className={styles.curveGrid} x1={0} y1={1} x2={1} y2={0} strokeDasharray="0.02 0.02" />
      <path d={path} fill="none" stroke={stroke} strokeWidth={0.012} vectorEffect="non-scaling-stroke" style={{ strokeWidth: 2 }} />
      {curve.map(([x, y], i) => (
        <circle key={i} cx={x} cy={1 - y} r={0.03} className={styles.curvePoint} tabIndex={0} role="slider"
          aria-label={`${label} point ${i + 1}`} aria-valuemin={0} aria-valuemax={255} aria-valuenow={Math.round(y * 255)}
          aria-valuetext={`input ${Math.round(x * 255)}, output ${Math.round(y * 255)}`}
          onDoubleClick={(e) => { e.stopPropagation(); remove(i); }} onKeyDown={onKey(i)} />
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------- LUT

function LutSection({ project, clip }: { project: Project; clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const lut = clip.grade.lut;
  const luts = Object.values(project.luts);
  const packLuts = usePackItems('lut').filter((p) => !luts.some((l) => l.path.replace(/\\/g, '/').toLowerCase() === p.path?.replace(/\\/g, '/').toLowerCase()));
  const choose = async (value: string) => {
    if (value.startsWith('pack:')) {
      const item = packLuts.find((p) => `pack:${p.packId}/${p.id}` === value);
      const id = item?.path ? await lutFromPath(item.path, item.name) : null;
      if (id) dispatch(setGrade(clip.id, { lut: { id, intensity: lut?.intensity ?? 1 } }));
      return;
    }
    dispatch(setGrade(clip.id, { lut: value ? { id: value, intensity: lut?.intensity ?? 1 } : null }));
  };
  const pick = async () => {
    const id = await importLut();
    if (id) dispatch(setGrade(clip.id, { lut: { id, intensity: 1 } }));
  };
  return (
    <Section title="LUT">
      <div className={styles.field}>
        <span className={styles.label}>Look</span>
        <span className={styles.numberRow}>
          <select className={styles.select} aria-label="LUT" value={lut?.id ?? ''}
            onChange={(e) => void choose(e.target.value)}>
            <option value="">None</option>
            {luts.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            {packLuts.length > 0 && (
              <optgroup label="From your packs">
                {packLuts.map((p) => <option key={`${p.packId}/${p.id}`} value={`pack:${p.packId}/${p.id}`}>{p.name}</option>)}
              </optgroup>
            )}
          </select>
          <IconButton label="Import a .cube LUT" size="default" onClick={() => void pick()}><Upload size={14} /></IconButton>
        </span>
      </div>
      {lut && (
        <Slider label="Intensity" ariaLabel="LUT intensity" min={0} max={1} step={0.01} value={lut.intensity} format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => dispatch(setGrade(clip.id, { lut: { id: lut.id, intensity: v } }))} />
      )}
      {!luts.length && !packLuts.length && <p className={styles.note}>Import a 3D LUT in .cube format (from a camera maker or grading app) to apply a film look.</p>}
    </Section>
  );
}
