/** Effects tab: entrance/exit/loop animation, motion blur, and the ordered effect stack. */
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { addFx, moveFx, removeFx, setMotion, updateFx } from '@core/commands';
import { noMotion, type Clip, type FxType, type LoopMotion, type MediaClip, type MotionType } from '@core/model';
import { FX_INFO, LOOPS, MOTION_IN } from '@core/motion';
import { IconButton } from '../../components/Button';
import { useEditor } from '../../state/editorStore';
import styles from '../Inspector.module.css';
import { Section, Slider } from './controls';

/** In, out and loop presets plus motion blur. `loopOnly` for text, which has its own in/out animations. */
export function MotionSection({ clip, loopOnly = false }: { clip: Clip; loopOnly?: boolean }) {
  const dispatch = useEditor((s) => s.dispatch);
  const m = clip.motion ?? noMotion();
  const maxDur = Math.max(0.1, Math.min(5, clip.duration / 1e6 / 2));
  return (
    <Section title={loopOnly ? 'Motion' : 'Animation'}>
      {!loopOnly && (['in', 'out'] as const).map((k) => (
        <div key={k} className={styles.stack}>
          <label className={styles.field}>
            <span className={styles.label}>{k === 'in' ? 'In' : 'Out'}</span>
            <select className={styles.select} value={m[k].type} aria-label={`Animation ${k}`}
              onChange={(e) => dispatch(setMotion(clip.id, { [k]: { type: e.target.value as MotionType } }))}>
              {MOTION_IN.map((o) => <option key={o.value} value={o.value}>{k === 'out' ? o.label.replace('from right', 'to left').replace('from left', 'to right') : o.label}</option>)}
            </select>
          </label>
          {m[k].type !== 'none' && (
            <Slider label="Length" ariaLabel={`Animation ${k} length`} min={0.1} max={maxDur} step={0.1} value={Math.min(maxDur, m[k].duration / 1e6)}
              format={(v) => `${v.toFixed(1)} s`} onChange={(v) => dispatch(setMotion(clip.id, { [k]: { duration: Math.round(v * 1e6) } }))} />
          )}
        </div>
      ))}
      <label className={styles.field}>
        <span className={styles.label}>Loop</span>
        <select className={styles.select} value={m.loop.type} aria-label="Loop animation"
          onChange={(e) => dispatch(setMotion(clip.id, { loop: { type: e.target.value as LoopMotion } }))}>
          {LOOPS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      {m.loop.type !== 'none' && (
        <Slider label={m.loop.type === 'kenBurns' ? 'Amount' : 'Speed'} ariaLabel="Loop speed" min={0.25} max={4} step={0.05} value={m.loop.speed}
          format={(v) => `${v.toFixed(2)}×`} onChange={(v) => dispatch(setMotion(clip.id, { loop: { speed: v } }))} />
      )}
      <Slider label="Motion blur" min={0} max={1} step={0.05} value={m.motionBlur} format={(v) => (v ? `${Math.round(v * 360)}°` : 'Off')}
        onChange={(v) => dispatch(setMotion(clip.id, { motionBlur: v }))} />
      <p className={styles.note}>Motion blur smears anything that moves: animations, keyframes, shake and slide transitions. 180° looks like film.</p>
    </Section>
  );
}

export function FxStack({ clip }: { clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const info = (t: FxType) => FX_INFO.find((f) => f.type === t)!;
  return (
    <Section title="Effects">
      {clip.fx.length === 0 && <p className={styles.note}>No effects yet. Add one below or from the Effects library. They apply top to bottom.</p>}
      <ol className={styles.fxList} aria-label="Effect stack">
        {clip.fx.map((f, i) => (
          <li key={f.id} className={styles.fxItem}>
            <div className={styles.fxHead}>
              <span className={styles.fxName}>{info(f.type).label}</span>
              <IconButton label={`Move ${info(f.type).label} up`} disabled={i === 0} onClick={() => dispatch(moveFx(clip.id, f.id, -1))}><ArrowUp size={13} /></IconButton>
              <IconButton label={`Move ${info(f.type).label} down`} disabled={i === clip.fx.length - 1} onClick={() => dispatch(moveFx(clip.id, f.id, 1))}><ArrowDown size={13} /></IconButton>
              <IconButton label={`Remove ${info(f.type).label}`} onClick={() => dispatch(removeFx(clip.id, f.id))}><X size={13} /></IconButton>
            </div>
            <Slider label="Amount" ariaLabel={`${info(f.type).label} amount`} min={0} max={1} step={0.01} value={f.amount} format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => dispatch(updateFx(clip.id, f.id, { amount: v }))} />
            {info(f.type).hasSpeed && (
              <Slider label="Speed" ariaLabel={`${info(f.type).label} speed`} min={0} max={1} step={0.01} value={f.speed} format={(v) => `${Math.round(v * 100)}%`}
                onChange={(v) => dispatch(updateFx(clip.id, f.id, { speed: v }))} />
            )}
          </li>
        ))}
      </ol>
      <label className={styles.field}>
        <span className={styles.label}><Plus size={12} aria-hidden /> Add</span>
        <select className={styles.select} value="" aria-label="Add effect" disabled={clip.fx.length >= 16}
          onChange={(e) => { if (e.target.value) dispatch(addFx(clip.id, e.target.value as FxType)); }}>
          <option value="">Choose an effect…</option>
          {FX_INFO.map((f) => <option key={f.type} value={f.type}>{f.label}</option>)}
        </select>
      </label>
    </Section>
  );
}

export function FxPanel({ clip }: { clip: MediaClip }) {
  return <><MotionSection clip={clip} /><FxStack clip={clip} /></>;
}
