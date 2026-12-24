/**
 * Keyframe graph editor: one animated property's value over the clip. Drag a keyframe to change
 * its time and value; pick the easing of the segment that starts at the selected keyframe.
 */
import { useRef, useState } from 'react';
import { valueAt } from '@core/animation';
import { moveKeyframe, setKeyframeEasing, type AnimProp } from '@core/commands';
import type { Animated, Clip, Easing } from '@core/model';
import { useEditor } from '../../state/editorStore';
import styles from '../Inspector.module.css';

export interface GraphProp { prop: AnimProp; label: string; anim: Animated; toUi: (v: number) => number; unit: string }

const EASINGS: Array<{ value: Easing; label: string }> = [
  { value: 'linear', label: 'Linear' }, { value: 'easeIn', label: 'Ease in' }, { value: 'easeOut', label: 'Ease out' },
  { value: 'easeInOut', label: 'Ease in and out' }, { value: 'hold', label: 'Hold' },
];

const W = 260, H = 96, PAD = 8;

export function KeyframeGraph({ clip, props }: { clip: Clip; props: GraphProp[] }) {
  const dispatch = useEditor((s) => s.dispatch);
  const timeUs = useEditor((s) => s.timeUs);
  const animated = props.filter((p) => p.anim.keyframes?.length);
  const [propId, setPropId] = useState<AnimProp | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ t: number; index: number } | null>(null);

  const current = animated.find((p) => p.prop === propId) ?? animated[0];
  if (!current) return <p className={styles.note}>Add keyframes to a property to see and edit its animation graph here.</p>;
  const keys = current.anim.keyframes!;
  const sel = selected !== null && selected < keys.length ? selected : null;

  // Value range: the keyframe values with some headroom, so the curve fills the graph.
  const samples = Array.from({ length: 121 }, (_, i) => valueAt(current.anim, (clip.duration * i) / 120));
  let lo = Math.min(...samples), hi = Math.max(...samples);
  if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.15;
  lo -= pad; hi += pad;
  const x = (t: number) => PAD + (t / clip.duration) * (W - 2 * PAD);
  const y = (v: number) => PAD + (1 - (v - lo) / (hi - lo)) * (H - 2 * PAD);
  const path = samples.map((v, i) => `${i ? 'L' : 'M'}${x((clip.duration * i) / 120).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');

  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const r = svg.current!.getBoundingClientRect();
    const t = Math.round((((e.clientX - r.left) / r.width) * W - PAD) / (W - 2 * PAD) * clip.duration);
    const v = lo + (1 - (((e.clientY - r.top) / r.height) * H - PAD) / (H - 2 * PAD)) * (hi - lo);
    dispatch(moveKeyframe(clip.id, current.prop, drag.current.t, t, v));
    // The command snaps and clamps; read back where the key landed so the next move finds it.
    const landed = useEditor.getState().doc?.project.tracks.flatMap((tr) => tr.clips).find((c) => c.id === clip.id);
    const anim = landed ? graphAnim(landed, current.prop) : undefined;
    const k = anim?.keyframes?.[drag.current.index];
    if (k) drag.current.t = k.t;
  };

  const playhead = timeUs - clip.start;
  return (
    <div className={styles.graph}>
      <span className={styles.numberRow}>
        <select className={styles.select} aria-label="Graph property" value={current.prop} onChange={(e) => { setPropId(e.target.value as AnimProp); setSelected(null); }}>
          {animated.map((p) => <option key={p.prop} value={p.prop}>{p.label}</option>)}
        </select>
        <select className={styles.select} aria-label="Easing after the selected keyframe" disabled={sel === null || sel === keys.length - 1}
          value={sel !== null ? keys[sel]!.easing : 'easeInOut'}
          onChange={(e) => sel !== null && dispatch(setKeyframeEasing(clip.id, current.prop, keys[sel]!.t, e.target.value as Easing))}>
          {EASINGS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </span>
      <svg ref={svg} className={styles.graphSvg} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${current.label} animation graph`}
        onPointerMove={onMove} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        <line className={styles.curveGrid} x1={PAD} x2={W - PAD} y1={H / 2} y2={H / 2} />
        {playhead >= 0 && playhead <= clip.duration && <line className={styles.graphPlayhead} x1={x(playhead)} x2={x(playhead)} y1={0} y2={H} />}
        <path d={path} className={styles.graphLine} />
        {keys.map((k, i) => (
          <rect key={k.t} x={x(k.t) - 4} y={y(k.value) - 4} width={8} height={8} transform={`rotate(45 ${x(k.t)} ${y(k.value)})`}
            className={`${styles.graphKey} ${i === sel ? styles.graphKeyOn : ''}`} tabIndex={0} role="button"
            aria-label={`${current.label} keyframe at ${(k.t / 1e6).toFixed(2)} s, ${current.toUi(k.value)}${current.unit}`} aria-pressed={i === sel}
            onPointerDown={(e) => { e.stopPropagation(); setSelected(i); drag.current = { t: k.t, index: i }; svg.current!.setPointerCapture(e.pointerId); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(i); }
              const dv = ({ ArrowUp: 1, ArrowDown: -1 } as Record<string, number>)[e.key];
              if (dv) { e.preventDefault(); dispatch(moveKeyframe(clip.id, current.prop, k.t, k.t, k.value + dv * (hi - lo) * 0.02)); }
            }} />
        ))}
      </svg>
      <p className={styles.note}>Drag a diamond to change when and to what it animates. Select one to set the easing up to the next keyframe.</p>
    </div>
  );
}

function graphAnim(clip: Clip, prop: AnimProp): Animated | undefined {
  if (prop === 'volume') return clip.type === 'media' ? { value: clip.volume, keyframes: clip.volumeKeys } : undefined;
  return clip.transform[prop];
}
