/** Video tab: transform and keyframes, crop, mask, chroma key, blend mode, blur and vignette. */
import { useEffect, useState } from 'react';
import { Crosshair, Diamond, Frame, Pipette, RotateCcw, ScissorsLineDashed } from 'lucide-react';
import { keyframeAt, valueAt } from '@core/animation';
import { clearKeyframes, setBlend, setChroma, setCrop, setEffects, setMask, setRemoveBg, setStabilize, setTransform, toggleKeyframe } from '@core/commands';
import { clipProcessKey, noChroma, noCrop, noMask, type BlendMode, type Clip, type MaskShape, type MediaClip, type Project, type TransformProp } from '@core/model';
import { frameToMicros } from '@core/time';
import { IconButton } from '../../components/Button';
import { useEditor } from '../../state/editorStore';
import styles from '../Inspector.module.css';
import { Section, Slider } from './controls';
import { KeyframeGraph, type GraphProp } from './KeyframeGraph';
import { splitScenes } from '../tools';
import { smartReframe, trackMotion } from '../ai';
import { NeedsModel, Progress } from '../AiPanel';
import { requestProcess } from '../../media/importer';
import { useAi } from '../../state/aiStore';
import { useMedia } from '../../state/mediaStore';

export function VideoPanel({ project, clip }: { project: Project; clip: MediaClip }) {
  return (
    <>
      <TransformSection project={project} clip={clip} />
      {project.assets[clip.assetId]?.kind === 'video' && <AiVideoSection clip={clip} />}
      <TrackMotionSection />
      <CompositeSection clip={clip} />
      <CropSection clip={clip} />
      <MaskSection clip={clip} />
      <ChromaSection clip={clip} />
      <BlurSection clip={clip} />
      {project.assets[clip.assetId]?.kind === 'video' && <SceneTool clip={clip} />}
    </>
  );
}

/** Stabilise, remove background and smart reframe: prepared once in the background, used by preview and export. */
function AiVideoSection({ clip }: { clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const caps = useAi((s) => s.caps);
  const matteReady = useAi((s) => s.models.modnet?.installed);
  const reframing = useAi((s) => s.tasks.reframe);
  const key = clipProcessKey(clip);
  const state = useMedia((s) => (key ? s.byAsset[clip.assetId]?.process?.[key] : undefined));
  // Start preparing as soon as the settings change, not when playback first needs the file.
  useEffect(() => { if (key && (!clip.removeBg || matteReady)) requestProcess(clip.assetId, key); }, [clip.assetId, key, clip.removeBg, matteReady]);
  const [zoom, setZoom] = useState(1);
  const reversed = clip.reverse;
  return (
    <Section title="Smart tools">
      <Slider label="Stabilise" min={0} max={1} step={0.1} value={clip.stabilize} disabled={reversed || caps?.vidstab === false}
        format={(v) => (v ? `${Math.round(v * 100)}%` : 'Off')} onChange={(v) => dispatch(setStabilize(clip.id, v))} ariaLabel="Stabilise" />
      <label className={styles.field}>
        <span className={styles.label}>Remove background</span>
        <span className={styles.numberRow}>
          <input type="checkbox" className={styles.check} checked={clip.removeBg} disabled={reversed} aria-label="Remove background"
            onChange={(e) => dispatch(setRemoveBg(clip.id, e.target.checked))} />
          <span className={styles.note}>Cuts out people</span>
        </span>
      </label>
      {clip.removeBg && !matteReady && <NeedsModel id="modnet" />}
      {key && state?.status === 'running' && <><Progress value={state.progress} label="Preparing processed video" /><p className={styles.note} role="status">Preparing… the preview shows the original until it’s ready. Export waits for it.</p></>}
      {key && state?.status === 'failed' && (
        <p className={styles.note} role="alert">{state.error ?? 'Processing failed.'} <button type="button" className={styles.link} onClick={() => requestProcess(clip.assetId, key, true)}>Try again</button></p>
      )}
      {reversed && <p className={styles.note}>Play the clip forwards to use these.</p>}
      {caps?.vidstab === false && <p className={styles.note}>This FFmpeg build has no vid.stab, so stabilising is unavailable.</p>}
      <Slider label="Reframe zoom" min={1} max={2} step={0.05} value={zoom} format={(v) => `${Math.round(v * 100)}%`} onChange={setZoom} ariaLabel="Reframe zoom" />
      {reframing !== undefined ? <Progress value={reframing} label="Finding the subject" /> : (
        <button type="button" className={styles.action} disabled={!!clip.ramp || reversed} onClick={() => void smartReframe(clip.id, zoom)}
          title={clip.ramp || reversed ? 'Needs a clip without a speed curve, playing forwards' : 'Fill the frame and keep the subject in shot (keyframes position)'}>
          <Frame size={14} /> Smart reframe
        </button>
      )}
    </Section>
  );
}

/** Track motion: make the selected clip follow what's under it in the video below. */
export function TrackMotionSection() {
  const sel = useEditor((s) => s.selection);
  const tracking = useAi((s) => s.tasks.track);
  const firstVideo = useEditor((s) => s.doc?.project.tracks.find((t) => t.kind === 'video'));
  const clipId = sel[0];
  // Nothing lies below the bottom video track, so there is nothing to follow.
  if (!clipId || firstVideo?.clips.some((c) => c.id === clipId)) return null;
  return (
    <Section title="Track motion">
      <p className={styles.note}>Place the playhead and this clip over the thing to follow in the video below, then track. Position keyframes follow it.</p>
      {tracking !== undefined ? <Progress value={tracking} label="Tracking" /> : (
        <button type="button" className={styles.action} onClick={() => void trackMotion(clipId)}><Crosshair size={14} /> Track from playhead</button>
      )}
    </Section>
  );
}

function SceneTool({ clip }: { clip: MediaClip }) {
  const [sensitivity, setSensitivity] = useState(0.5);
  return (
    <Section title="Scenes">
      <Slider label="Sensitivity" min={0} max={1} step={0.05} value={sensitivity} format={(v) => `${Math.round(v * 100)}%`} onChange={setSensitivity} ariaLabel="Scene sensitivity" />
      <button type="button" className={styles.action} disabled={!!clip.ramp} onClick={() => void splitScenes(clip.id, sensitivity)}
        title={clip.ramp ? 'Turn off the speed curve first' : 'Cut this clip wherever the picture changes to a new shot'}>
        <ScissorsLineDashed size={14} /> Split at scene changes
      </button>
    </Section>
  );
}

// ---------------------------------------------------------------- transform + keyframes

export const TRANSFORM_FIELDS: Array<{ prop: TransformProp; label: string; unit: string; toUi: (v: number) => number; fromUi: (v: number) => number; step: number }> = [
  { prop: 'x', label: 'Position X', unit: 'px', toUi: (v) => Math.round(v), fromUi: (v) => v, step: 1 },
  { prop: 'y', label: 'Position Y', unit: 'px', toUi: (v) => Math.round(v), fromUi: (v) => v, step: 1 },
  { prop: 'scale', label: 'Scale', unit: '%', toUi: (v) => Math.round(v * 100), fromUi: (v) => v / 100, step: 1 },
  { prop: 'rotation', label: 'Rotation', unit: '°', toUi: (v) => Math.round(v * 10) / 10, fromUi: (v) => v, step: 1 },
  { prop: 'opacity', label: 'Opacity', unit: '%', toUi: (v) => Math.round(v * 100), fromUi: (v) => v / 100, step: 1 },
];

export function TransformSection({ project, clip }: { project: Project; clip: Clip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const timeUs = useEditor((s) => s.timeUs);
  const rel = timeUs - clip.start;
  const inside = rel >= 0 && rel <= clip.duration;
  const half = frameToMicros(1, project.settings.fps) / 2;
  const animated = Object.values(clip.transform).some((a) => a.keyframes?.length);
  const graphProps: GraphProp[] = TRANSFORM_FIELDS.map((f) => ({ prop: f.prop, label: f.label, anim: clip.transform[f.prop], toUi: f.toUi, unit: f.unit }));
  return (
    <Section title="Transform" actions={animated && <span className={styles.badge}>Animated</span>}>
      {TRANSFORM_FIELDS.map((f) => {
        const a = clip.transform[f.prop];
        const value = valueAt(a, rel);
        const onKey = !!keyframeAt(a, rel, half);
        const hasKeys = !!a.keyframes?.length;
        return (
          <div key={f.prop} className={styles.field}>
            <label className={styles.label} htmlFor={`tf-${f.prop}`}>{f.label}</label>
            <span className={styles.numberRow}>
              <input id={`tf-${f.prop}`} type="number" className={styles.number} step={f.step} value={f.toUi(value)}
                onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) dispatch(setTransform(clip.id, f.prop, f.fromUi(n), timeUs)); }} />
              <span className={styles.unit}>{f.unit}</span>
              <KeyButton label={f.label} inside={inside} onKey={onKey} hasKeys={hasKeys}
                onToggle={() => dispatch(toggleKeyframe(clip.id, f.prop, timeUs))} onClear={() => dispatch(clearKeyframes(clip.id, f.prop, timeUs))} />
            </span>
          </div>
        );
      })}
      {animated ? <KeyframeGraph clip={clip} props={graphProps} />
        : <p className={styles.note}>Add a keyframe, move the playhead, then change the value to animate. Right-click a diamond to remove all of its keyframes.</p>}
    </Section>
  );
}

export function KeyButton({ label, inside, onKey, hasKeys, onToggle, onClear }: {
  label: string; inside: boolean; onKey: boolean; hasKeys: boolean; onToggle(): void; onClear(): void;
}) {
  return (
    <button type="button" className={`${styles.key} ${onKey ? styles.keyOn : hasKeys ? styles.keyAnimated : ''}`}
      disabled={!inside} aria-pressed={onKey}
      aria-label={onKey ? `Remove ${label} keyframe at playhead` : `Add ${label} keyframe at playhead`}
      title={!inside ? 'Move the playhead over this clip to add keyframes' : onKey ? 'Remove keyframe' : 'Add keyframe at playhead'}
      onClick={onToggle} onContextMenu={(e) => { e.preventDefault(); if (hasKeys) onClear(); }}>
      <Diamond size={12} />
    </button>
  );
}

// ---------------------------------------------------------------- blend

const BLENDS: Array<{ value: BlendMode; label: string }> = [
  { value: 'normal', label: 'Normal' }, { value: 'multiply', label: 'Multiply' }, { value: 'screen', label: 'Screen' },
  { value: 'overlay', label: 'Overlay' }, { value: 'darken', label: 'Darken' }, { value: 'lighten', label: 'Lighten' },
  { value: 'add', label: 'Add' }, { value: 'difference', label: 'Difference' },
];

function CompositeSection({ clip }: { clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  return (
    <Section title="Blend">
      <label className={styles.field}>
        <span className={styles.label}>Mode</span>
        <select className={styles.select} value={clip.blend} aria-label="Blend mode" onChange={(e) => dispatch(setBlend(clip.id, e.target.value as BlendMode))}>
          {BLENDS.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
        </select>
      </label>
      {clip.blend !== 'normal' && <p className={styles.note}>Blends this clip with the tracks below it. Use Opacity in Transform to soften it.</p>}
    </Section>
  );
}

// ---------------------------------------------------------------- crop

const SIDES = [['left', 'Left'], ['right', 'Right'], ['top', 'Top'], ['bottom', 'Bottom']] as const;

function CropSection({ clip }: { clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const c = clip.crop;
  const changed = c.left || c.right || c.top || c.bottom;
  return (
    <Section title="Crop" actions={!!changed && (
      <IconButton label="Reset crop" size="default" onClick={() => dispatch(setCrop(clip.id, noCrop()))}><RotateCcw size={14} /></IconButton>
    )}>
      {SIDES.map(([side, label]) => (
        <Slider key={side} label={label} ariaLabel={`Crop ${label.toLowerCase()}`} min={0} max={0.95} step={0.005} value={c[side]}
          format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => dispatch(setCrop(clip.id, { [side]: v }))} />
      ))}
    </Section>
  );
}

// ---------------------------------------------------------------- mask

const SHAPES: Array<{ value: MaskShape; label: string }> = [
  { value: 'none', label: 'None' }, { value: 'rectangle', label: 'Box' }, { value: 'ellipse', label: 'Circle' },
  { value: 'linear', label: 'Line' }, { value: 'mirror', label: 'Band' },
];

function MaskSection({ clip }: { clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const m = clip.mask;
  const set = (patch: Partial<MediaClip['mask']>) => dispatch(setMask(clip.id, patch));
  const sized = m.shape === 'rectangle' || m.shape === 'ellipse';
  return (
    <Section title="Mask" actions={m.shape !== 'none' && (
      <IconButton label="Remove mask" size="default" onClick={() => dispatch(setMask(clip.id, noMask()))}><RotateCcw size={14} /></IconButton>
    )}>
      <span className={styles.segmented} role="group" aria-label="Mask shape">
        {SHAPES.map((s) => <button key={s.value} type="button" aria-pressed={m.shape === s.value} onClick={() => set({ shape: s.value })}>{s.label}</button>)}
      </span>
      {m.shape !== 'none' && (
        <>
          <Slider label="Centre X" ariaLabel="Mask centre X" min={-1} max={1} step={0.01} value={m.x} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => set({ x: v })} />
          <Slider label="Centre Y" ariaLabel="Mask centre Y" min={-1} max={1} step={0.01} value={m.y} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => set({ y: v })} />
          {sized && <Slider label="Width" ariaLabel="Mask width" min={0.01} max={2} step={0.01} value={m.width} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set({ width: v })} />}
          {m.shape !== 'linear' && <Slider label={sized ? 'Height' : 'Band size'} ariaLabel="Mask height" min={0.01} max={2} step={0.01} value={m.height} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set({ height: v })} />}
          <Slider label="Rotation" ariaLabel="Mask rotation" min={-180} max={180} step={1} value={m.rotation} format={(v) => `${Math.round(v)}°`} onChange={(v) => set({ rotation: v })} />
          <Slider label="Feather" ariaLabel="Mask feather" min={0} max={1} step={0.01} value={m.feather} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => set({ feather: v })} />
          <label className={styles.field}>
            <span className={styles.label}>Invert</span>
            <span className={styles.numberRow}><input type="checkbox" className={styles.check} checked={m.invert} aria-label="Invert mask" onChange={(e) => set({ invert: e.target.checked })} /></span>
          </label>
        </>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- chroma key

declare class EyeDropper { open(): Promise<{ sRGBHex: string }> }

function ChromaSection({ clip }: { clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const k = clip.chroma;
  const set = (patch: Partial<MediaClip['chroma']>) => dispatch(setChroma(clip.id, patch));
  const pick = async () => {
    try {
      const { sRGBHex } = await new EyeDropper().open();
      set({ enabled: true, color: sRGBHex.slice(0, 7).toLowerCase() });
    } catch { /* cancelled with Escape */ }
  };
  return (
    <Section title="Chroma key" actions={
      <label className={styles.numberRow} title="Remove a green or blue screen background">
        <input type="checkbox" className={styles.check} checked={k.enabled} aria-label="Chroma key" onChange={(e) => set({ enabled: e.target.checked })} />
        {k.enabled && <IconButton label="Reset chroma key" size="default" onClick={() => dispatch(setChroma(clip.id, { ...noChroma(), enabled: true }))}><RotateCcw size={14} /></IconButton>}
      </label>
    }>
      {k.enabled ? (
        <>
          <div className={styles.field}>
            <span className={styles.label}>Key colour</span>
            <span className={styles.numberRow}>
              <input type="color" className={styles.color} value={k.color} aria-label="Key colour" onChange={(e) => set({ color: e.target.value })} />
              <IconButton label="Pick the key colour from the screen" size="default" onClick={() => void pick()}><Pipette size={14} /></IconButton>
            </span>
          </div>
          <Slider label="Strength" ariaLabel="Key strength" min={0} max={1} step={0.01} value={k.similarity} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => set({ similarity: v })} />
          <Slider label="Softness" ariaLabel="Key softness" min={0} max={1} step={0.01} value={k.smoothness} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => set({ smoothness: v })} />
          <Slider label="Spill" ariaLabel="Spill removal" min={0} max={1} step={0.01} value={k.spill} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => set({ spill: v })} />
        </>
      ) : <p className={styles.note}>Turn on to make a green or blue background transparent, then pick its colour.</p>}
    </Section>
  );
}

// ---------------------------------------------------------------- blur + vignette

function BlurSection({ clip }: { clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  return (
    <Section title="Effects">
      <Slider label="Blur" min={0} max={1} step={0.01} value={clip.effects.blur} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => dispatch(setEffects(clip.id, { blur: v }))} />
      <Slider label="Vignette" min={0} max={1} step={0.01} value={clip.effects.vignette} format={(v) => `${Math.round(v * 100)}`} onChange={(v) => dispatch(setEffects(clip.id, { vignette: v }))} />
    </Section>
  );
}
