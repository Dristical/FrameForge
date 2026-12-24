/** Inspector for a compound clip: its name, sound, place on screen, and ungrouping it. */
import { Ungroup } from 'lucide-react';
import { renameCompound, setClipMuted, setClipVolume } from '@core/commands';
import type { CompoundClip, Project } from '@core/model';
import { formatTimecode } from '@core/time';
import { useEditor } from '../../state/editorStore';
import { ungroupSelection } from '../timelineActions';
import { MotionSection } from './FxPanel';
import { Row, Section, Slider } from './controls';
import { TransformSection } from './VideoPanel';
import styles from '../Inspector.module.css';

export function CompoundProps({ project, clip }: { project: Project; clip: CompoundClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const group = project.compounds[clip.compoundId];
  if (!group) return null;
  const { fps } = project.settings;
  const users = project.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'compound' && c.compoundId === group.id).length;
  const clips = group.tracks.reduce((n, t) => n + t.clips.length, 0);
  return (
    <>
      <Section>
        <label className={styles.field}>
          <span className={styles.label}>Name</span>
          <input className={styles.input} value={group.name} spellCheck={false} aria-label="Compound clip name"
            onChange={(e) => dispatch(renameCompound(group.id, e.target.value))}
            onBlur={(e) => { if (!e.target.value.trim()) dispatch(renameCompound(group.id, 'Compound clip')); }} />
        </label>
        <Row label="Contains" value={`${clips} clip${clips === 1 ? '' : 's'} on ${group.tracks.length} track${group.tracks.length === 1 ? '' : 's'}`} />
        <Row label="Starts at" value={formatTimecode(clip.start, fps)} />
        <Row label="Length" value={formatTimecode(clip.duration, fps)} />
        {users > 1 && <Row label="Copies" value={`Used ${users} times`} />}
      </Section>
      <TransformSection project={project} clip={clip} />
      <MotionSection clip={clip} />
      <Section title="Audio">
        <Slider label="Volume" ariaLabel="Compound clip volume" min={0} max={2} step={0.01} value={clip.volume} format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => dispatch(setClipVolume(clip.id, v))} />
        <label className={styles.field}>
          <span className={styles.label}>Mute</span>
          <input type="checkbox" checked={clip.muted} onChange={(e) => dispatch(setClipMuted(clip.id, e.target.checked))} aria-label="Mute compound clip" />
        </label>
      </Section>
      <Section title="Contents">
        <p className={styles.note}>To change the clips inside, ungroup it (Ctrl+Shift+G). Effects and speed apply to the clips inside, not to the group.</p>
        <button type="button" className={styles.wideButton} onClick={ungroupSelection}><Ungroup size={14} /> Ungroup</button>
      </Section>
    </>
  );
}
