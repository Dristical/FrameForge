/** Audio tab: volume (constant or keyframed), fades, mute and detach. */
import { useEffect, useState } from 'react';
import { AudioLines, Music2, Scissors } from 'lucide-react';
import { keyframeAt, valueAt } from '@core/animation';
import { clearKeyframes, setClipMuted, setClipVolume, setDenoise, setEnhance, setFades, setTransform, setVoice, toggleKeyframe } from '@core/commands';
import type { MediaClip, Project, VoiceEffect } from '@core/model';
import { treatmentOf } from '@engine/audioShared';
import { plainAudio, treatmentSlot } from '@shared/ipc';
import { useMedia } from '../../state/mediaStore';
import { tempoUrl } from '../../media/importer';
import { markBeats, removeSilences } from '../tools';
import { frameToMicros } from '@core/time';
import { useEditor } from '../../state/editorStore';
import { getEngine } from '../../state/engineRef';
import { detachSelectedAudio } from '../timelineActions';
import styles from '../Inspector.module.css';
import { Section, Slider } from './controls';
import { KeyButton } from './VideoPanel';
import { KeyframeGraph } from './KeyframeGraph';

const toDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
const formatDb = (v: number) => { const db = toDb(v); return Number.isFinite(db) ? `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB` : 'Silent'; };

const VOICES: Array<{ value: VoiceEffect; label: string }> = [
  { value: 'none', label: 'None' }, { value: 'deep', label: 'Deep' }, { value: 'chipmunk', label: 'Chipmunk' }, { value: 'robot', label: 'Robot' },
  { value: 'echo', label: 'Echo' }, { value: 'hall', label: 'Big hall' }, { value: 'radio', label: 'Radio' }, { value: 'telephone', label: 'Telephone' },
];

export function AudioPanel(props: { project: Project; clip: MediaClip; canDetach: boolean }) {
  return <><VolumeSection {...props} /><VoiceSection clip={props.clip} /><AudioTools clip={props.clip} /></>;
}

/** Noise reduction and voice effects: FFmpeg prepares the processed sound once for preview and export. */
function VoiceSection({ clip }: { clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const t = treatmentOf(clip);
  const slot = treatmentSlot({ ...t, speed: Math.round(t.speed * 100) / 100 });
  const ready = useMedia((s) => plainAudio(t) || !!s.byAsset[clip.assetId]?.tempo?.[slot]);
  // Start processing as soon as the settings change, not when playback first needs it.
  // tempoUrl requests each treatment once, so running on every clip change is cheap.
  useEffect(() => { const tr = treatmentOf(clip); if (!plainAudio(tr)) tempoUrl(clip.assetId, tr); }, [clip]);
  return (
    <Section title="Clean up and voice">
      <label className={styles.field}>
        <span className={styles.label}>Enhance voice</span>
        <span className={styles.numberRow}>
          <input type="checkbox" className={styles.check} checked={clip.enhance} aria-label="Enhance voice" onChange={(e) => dispatch(setEnhance(clip.id, e.target.checked))} />
          <span className={styles.note}>Clearer, fuller speech</span>
        </span>
      </label>
      <Slider label="Noise reduction" min={0} max={1} step={0.1} value={clip.denoise} format={(v) => (v ? `${Math.round(v * 100)}%` : 'Off')}
        onChange={(v) => dispatch(setDenoise(clip.id, v))} />
      <label className={styles.field}>
        <span className={styles.label}>Voice</span>
        <select className={styles.select} value={clip.voice} aria-label="Voice effect" onChange={(e) => dispatch(setVoice(clip.id, e.target.value as VoiceEffect))}>
          {VOICES.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
        </select>
      </label>
      <p className={styles.note} role="status">
        {ready ? 'Enhance cuts rumble and hiss, adds presence and evens out the level. Noise reduction removes steady hum and fans.'
          : 'Processing the sound… the preview plays it as soon as it\'s ready.'}
      </p>
    </Section>
  );
}

function AudioTools({ clip }: { clip: MediaClip }) {
  const [threshold, setThreshold] = useState(-35);
  const [minGap, setMinGap] = useState(0.5);
  return (
    <Section title="Tools">
      <button type="button" className={styles.action} onClick={() => void markBeats(clip.id)} disabled={!!clip.ramp}
        title={clip.ramp ? 'Turn off the speed curve first' : 'Add a marker on every beat of this clip so clips snap to the music'}>
        <Music2 size={14} /> Mark beats
      </button>
      <Slider label="Silence below" min={-60} max={-15} step={1} value={threshold} format={(v) => `${v} dB`} onChange={setThreshold} ariaLabel="Silence threshold" />
      <Slider label="Shortest gap" min={0.2} max={3} step={0.1} value={minGap} format={(v) => `${v.toFixed(1)} s`} onChange={setMinGap} ariaLabel="Shortest silence" />
      <button type="button" className={styles.action} disabled={!!clip.ramp}
        title={clip.ramp ? 'Turn off the speed curve first' : 'Cut out quiet stretches and close the gaps'}
        onClick={() => void removeSilences(clip.id, { thresholdDb: threshold, minSilenceUs: Math.round(minGap * 1e6), padUs: 100_000 })}>
        <Scissors size={14} /> Remove silences
      </button>
    </Section>
  );
}

function VolumeSection({ project, clip, canDetach }: { project: Project; clip: MediaClip; canDetach: boolean }) {
  const dispatch = useEditor((s) => s.dispatch);
  const timeUs = useEditor((s) => s.timeUs);
  const fpsFrame = frameToMicros(1, project.settings.fps);
  const rel = timeUs - clip.start;
  const inside = rel >= 0 && rel <= clip.duration;
  const anim = { value: clip.volume, keyframes: clip.volumeKeys };
  const keyed = !!clip.volumeKeys?.length;
  const volume = valueAt(anim, rel);
  const onKey = !!keyframeAt(anim, rel, fpsFrame / 2);
  const maxFade = Math.min(clip.duration, 10_000_000) / 1e6;
  const silentCurve = !!clip.ramp;
  return (
    <Section title="Audio" actions={
      <label className={styles.numberRow} title="Silence this clip without changing its volume">
        <input type="checkbox" className={styles.check} checked={clip.muted} aria-label="Mute clip" onChange={(e) => dispatch(setClipMuted(clip.id, e.target.checked))} />
        <span className={styles.label}>Mute</span>
      </label>
    }>
      {silentCurve && <p className={styles.note}>This clip has a speed curve, so its sound is silent. Switch Speed back to Constant to hear it.</p>}
      <div className={styles.field}>
        <span className={styles.label}>Volume</span>
        <span className={styles.sliderRow}>
          <input type="range" className={styles.range} min={0} max={2} step={0.01} value={volume} aria-label="Clip volume"
            style={{ '--fill': `${(volume / 2) * 100}%` } as React.CSSProperties}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (keyed) dispatch(setTransform(clip.id, 'volume', v, timeUs));
              else { dispatch(setClipVolume(clip.id, v)); getEngine()?.setClipVolume(clip.id, v); }
            }} />
          <span className={styles.value}>{formatDb(volume)}</span>
          <KeyButton label="Volume" inside={inside} onKey={onKey} hasKeys={keyed}
            onToggle={() => dispatch(toggleKeyframe(clip.id, 'volume', timeUs))} onClear={() => dispatch(clearKeyframes(clip.id, 'volume', timeUs))} />
        </span>
      </div>
      {keyed && <KeyframeGraph clip={clip} props={[{ prop: 'volume', label: 'Volume', anim, toUi: (v) => Math.round(v * 100), unit: '%' }]} />}
      <Slider label="Fade in" min={0} max={maxFade} step={fpsFrame / 1e6} value={clip.fadeIn / 1e6} format={(v) => `${v.toFixed(1)} s`}
        onChange={(v) => dispatch(setFades(clip.id, { fadeIn: Math.round(v * 1e6) }))} />
      <Slider label="Fade out" min={0} max={maxFade} step={fpsFrame / 1e6} value={clip.fadeOut / 1e6} format={(v) => `${v.toFixed(1)} s`}
        onChange={(v) => dispatch(setFades(clip.id, { fadeOut: Math.round(v * 1e6) }))} />
      {canDetach && !clip.muted && !silentCurve && (
        <button type="button" className={styles.action} onClick={detachSelectedAudio} title="Move this clip's sound to its own audio track">
          <AudioLines size={14} /> Detach audio
        </button>
      )}
    </Section>
  );
}
