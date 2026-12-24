import { useState } from 'react';
import { Save, Trash2 } from 'lucide-react';
import { getPreset } from '@core/formats';
import { removeMarker, renameProject, replaceClipMedia, setTransition, updateMarker, updateText } from '@core/commands';
import { isMedia, type Clip, type FontId, type Marker, type MediaClip, type Project, type TextAnimationType, type TextClip, type TransitionType } from '@core/model';
import { FONTS, TRANSITIONS, fontInfo } from '@core/text';
import { saveToLibrary, usePackFonts } from '../state/packStore';
import { NameForm } from '../components/NameForm';
import { findClip } from '@core/timeline';
import { formatTimecode, fpsValue, frameToMicros } from '@core/time';
import { Panel } from '../components/Panel';
import { useEditor, useProject } from '../state/editorStore';
import { clipIdsOf } from './timelineActions';
import { AudioPanel } from './inspector/AudioPanel';
import { ColourPanel } from './inspector/ColourPanel';
import { Row, Section, Slider } from './inspector/controls';
import { SpeedPanel } from './inspector/SpeedPanel';
import { FxPanel, MotionSection } from './inspector/FxPanel';
import { CaptionProps } from './inspector/CaptionPanel';
import { CompoundProps } from './inspector/CompoundPanel';
import { TrackMotionSection, TransformSection, VideoPanel } from './inspector/VideoPanel';
import styles from './Inspector.module.css';

/** Shows the selection's properties: a clip, a transition, or the project when nothing is selected. */
export function Inspector({ width }: { width: number }) {
  const project = useProject();
  const selection = useEditor((s) => s.selection);
  const single = selection.length === 1 ? selection[0]! : null;
  const transitionOf = single?.startsWith('tr:') ? findClip(project, single.slice(3)) : null;
  const marker = single?.startsWith('marker:') ? project.markers.find((m) => m.id === single.slice(7)) : undefined;
  const found = single && !transitionOf && !marker ? findClip(project, single) : null;
  const isCaption = found?.track.kind === 'caption';
  const title = marker ? 'Marker' : transitionOf ? 'Transition' : found ? (isCaption ? 'Caption' : found.clip.type === 'text' ? 'Text' : found.clip.type === 'compound' ? 'Compound clip' : 'Clip') : selection.length > 1 ? `${clipIdsOf(selection).length} clips` : 'Project';

  return (
    <Panel title={title} className={styles.inspector} bodyClassName={styles.body} style={{ width }} aria-label="Inspector">
      {marker ? <MarkerProps project={project} marker={marker} />
        : transitionOf && isMedia(transitionOf.clip) && transitionOf.clip.transitionIn ? <TransitionProps project={project} clip={transitionOf.clip} />
        : found && isCaption ? <CaptionProps project={project} track={found.track} clip={found.clip as TextClip} />
        : found && found.clip.type === 'compound' ? <CompoundProps project={project} clip={found.clip} />
        : found ? <ClipProps project={project} clip={found.clip} onAudioTrack={found.track.kind === 'audio'} />
          : selection.length > 1 ? <p className={styles.hint}>Several clips are selected. Press Delete to remove them or S to split them at the playhead.</p>
            : <ProjectProps project={project} />}
    </Panel>
  );
}

function ProjectProps({ project }: { project: Project }) {
  const dispatch = useEditor((s) => s.dispatch);
  const { settings } = project;
  const preset = settings.formatId === 'custom' ? null : getPreset(settings.formatId);
  return (
    <>
      <Section>
        <label className={styles.field}>
          <span className={styles.label}>Name</span>
          <input className={styles.input} value={project.name} spellCheck={false}
            onChange={(e) => dispatch(renameProject(e.target.value))}
            onBlur={(e) => { if (!e.target.value.trim()) dispatch(renameProject('Untitled project')); }} />
        </label>
      </Section>
      <Section title="Canvas">
        <Row label="Format" value={preset ? `${preset.label} (${preset.ratio})` : 'Custom'} />
        <Row label="Resolution" value={`${settings.width} × ${settings.height}`} />
        <Row label="Frame rate" value={`${fpsValue(settings.fps)} fps`} />
        <Row label="Audio" value={`${settings.sampleRate / 1000} kHz stereo`} />
      </Section>
      <p className={styles.hint}>Select a clip on the timeline to edit its position, look, sound or text.</p>
    </>
  );
}

type Tab = 'video' | 'effects' | 'colour' | 'speed' | 'audio';
const TAB_LABEL: Record<Tab, string> = { video: 'Video', effects: 'Effects', colour: 'Colour', speed: 'Speed', audio: 'Audio' };
/** The last tab picked, so moving between clips keeps you on the same kind of controls. */
let lastTab: Tab = 'video';

function ClipProps({ project, clip, onAudioTrack }: { project: Project; clip: Clip; onAudioTrack: boolean }) {
  const { fps } = project.settings;
  const asset = isMedia(clip) ? project.assets[clip.assetId] : undefined;
  const [picked, setPicked] = useState<Tab>(lastTab);
  if (isMedia(clip) && !asset) return null;
  // A video's sound detached onto an audio track is audio-only there.
  const visual = clip.type === 'text' || (asset!.kind !== 'audio' && !onAudioTrack);
  const info = (
    <Section title={asset ? asset.name : undefined}>
      <Row label="Starts at" value={formatTimecode(clip.start, fps)} />
      <Row label="Length" value={formatTimecode(clip.duration, fps)} />
      {isMedia(clip) && asset!.kind !== 'image' && <Row label="Source in" value={formatTimecode(clip.in, fps)} />}
      {asset?.media.width && <Row label="Size" value={`${asset.media.width} × ${asset.media.height}`} />}
      {isMedia(clip) && <ReplaceMedia project={project} clip={clip} audioOnly={!visual} />}
    </Section>
  );
  if (!isMedia(clip)) {
    return <>{info}<TextProps clip={clip as TextClip} /><MotionSection clip={clip} loopOnly /><TransformSection project={project} clip={clip} /><TrackMotionSection /></>;
  }

  // Audio-only clips lead with their sound controls.
  const tabs: Tab[] = visual
    ? ['video', 'effects', 'colour', ...(asset!.kind !== 'image' ? ['speed'] as const : []), ...(asset!.media.hasAudio ? ['audio'] as const : [])]
    : ['audio', 'speed'];
  const tab = tabs.includes(picked) ? picked : tabs[0]!;
  const choose = (t: Tab) => { lastTab = t; setPicked(t); };
  return (
    <>
      {info}
      {tabs.length > 1 && (
        <div className={styles.tabs} role="tablist" aria-label="Clip settings">
          {tabs.map((t) => (
            <button key={t} type="button" role="tab" id={`insp-tab-${t}`} aria-selected={t === tab} aria-controls="insp-tabpanel"
              tabIndex={t === tab ? 0 : -1} className={styles.tab} onClick={() => choose(t)}
              onKeyDown={(e) => {
                const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                if (!d) return;
                const next = tabs[(tabs.indexOf(t) + d + tabs.length) % tabs.length]!;
                choose(next);
                document.getElementById(`insp-tab-${next}`)?.focus();
              }}>
              {TAB_LABEL[t]}
            </button>
          ))}
        </div>
      )}
      <div id="insp-tabpanel" role={tabs.length > 1 ? 'tabpanel' : undefined} aria-labelledby={tabs.length > 1 ? `insp-tab-${tab}` : undefined}>
        {tab === 'video' && <VideoPanel project={project} clip={clip} />}
        {tab === 'effects' && <FxPanel clip={clip} />}
        {tab === 'colour' && <ColourPanel project={project} clip={clip} />}
        {tab === 'speed' && <SpeedPanel clip={clip} isVideo={visual && asset!.kind === 'video'} />}
        {tab === 'audio' && <AudioPanel project={project} clip={clip} canDetach={visual && asset!.kind === 'video'} />}
      </div>
    </>
  );
}

/** Swap the clip's media for another imported file, keeping its place, length and settings. */
function ReplaceMedia({ project, clip, audioOnly }: { project: Project; clip: MediaClip; audioOnly: boolean }) {
  const dispatch = useEditor((s) => s.dispatch);
  const options = Object.values(project.assets).filter((a) => a.id !== clip.assetId && (audioOnly ? a.kind === 'audio' : a.kind !== 'audio'));
  return (
    <label className={styles.field}>
      <span className={styles.label}>Replace</span>
      <select className={styles.select} aria-label="Replace clip media" value="" disabled={!options.length}
        title={options.length ? 'Swap this clip for another imported file, keeping its place and settings' : 'Import another file to replace this clip with'}
        onChange={(e) => { if (e.target.value) dispatch(replaceClipMedia(clip.id, e.target.value)); }}>
        <option value="">{options.length ? 'Choose media…' : 'No other media'}</option>
        {options.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
  );
}

// ---------------------------------------------------------------- text

const ANIMS: Array<{ value: TextAnimationType; label: string }> = [
  { value: 'none', label: 'None' }, { value: 'fade', label: 'Fade' }, { value: 'pop', label: 'Pop' },
  { value: 'slideUp', label: 'Slide up' }, { value: 'typewriter', label: 'Typewriter' },
];

function TextProps({ clip }: { clip: TextClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const { style, animIn, animOut } = clip.text;
  const set = (patch: Partial<TextClip['text']['style']>) => dispatch(updateText(clip.id, { style: patch }));
  const packFonts = usePackFonts();
  const rgb = (c: string) => c.slice(0, 7);
  const alpha = (c: string) => c.slice(7);
  return (
    <>
      <Section title="Text">
        <textarea className={styles.textarea} value={clip.text.content} rows={3} aria-label="Text content" spellCheck
          onChange={(e) => dispatch(updateText(clip.id, { content: e.target.value }))} />
        <label className={styles.field}>
          <span className={styles.label}>Font</span>
          <select className={styles.select} value={style.font}
            onChange={(e) => { const font = e.target.value as FontId; const w = fontInfo(font).weights; set({ font, weight: w.includes(style.weight) ? style.weight : w[0]! }); }}>
            {Object.entries(FONTS).map(([id, f]) => <option key={id} value={id}>{f.label}</option>)}
            {packFonts.length > 0 && (
              <optgroup label="From your packs">
                {packFonts.map(([id, f]) => <option key={id} value={id}>{f.label}</option>)}
              </optgroup>
            )}
            {fontInfo(style.font).missing && <option value={style.font}>{fontInfo(style.font).label}</option>}
          </select>
        </label>
        {fontInfo(style.font).weights.length > 1 && (
          <label className={styles.field}>
            <span className={styles.label}>Weight</span>
            <select className={styles.select} value={style.weight} onChange={(e) => set({ weight: Number(e.target.value) })}>
              {fontInfo(style.font).weights.map((w) => <option key={w} value={w}>{({ 400: 'Regular', 500: 'Medium', 600: 'Semibold', 700: 'Bold' } as Record<number, string>)[w] ?? w}</option>)}
            </select>
          </label>
        )}
        <Slider label="Size" min={16} max={300} step={1} value={style.size} format={(v) => `${v}px`} onChange={(v) => set({ size: v })} />
        <div className={styles.field}>
          <span className={styles.label}>Colour</span>
          <span className={styles.numberRow}>
            <input type="color" className={styles.color} value={rgb(style.color)} aria-label="Text colour" onChange={(e) => set({ color: e.target.value })} />
            <span className={styles.segmented} role="group" aria-label="Alignment">
              {(['left', 'center', 'right'] as const).map((a) => (
                <button key={a} type="button" aria-pressed={style.align === a} onClick={() => set({ align: a })}>{a === 'center' ? 'Centre' : a[0]!.toUpperCase() + a.slice(1)}</button>
              ))}
            </span>
          </span>
        </div>
      </Section>
      <Section title="Style">
        <div className={styles.field}>
          <span className={styles.label}>Outline</span>
          <span className={styles.numberRow}>
            <input type="color" className={styles.color} value={rgb(style.outlineColor)} aria-label="Outline colour" onChange={(e) => set({ outlineColor: e.target.value })} />
            <input type="range" className={styles.range} min={0} max={20} step={1} value={style.outlineWidth} aria-label="Outline width"
              style={{ '--fill': `${(style.outlineWidth / 20) * 100}%` } as React.CSSProperties} onChange={(e) => set({ outlineWidth: Number(e.target.value) })} />
            <span className={styles.value}>{style.outlineWidth}px</span>
          </span>
        </div>
        <div className={styles.field}>
          <span className={styles.label}>Background</span>
          <span className={styles.numberRow}>
            <input type="checkbox" className={styles.check} checked={style.box} aria-label="Background box" onChange={(e) => set({ box: e.target.checked })} />
            <input type="color" className={styles.color} value={rgb(style.boxColor)} aria-label="Background colour" disabled={!style.box}
              onChange={(e) => set({ boxColor: e.target.value + alpha(style.boxColor) })} />
          </span>
        </div>
        <label className={styles.field}>
          <span className={styles.label}>Shadow</span>
          <span className={styles.numberRow}><input type="checkbox" className={styles.check} checked={style.shadow} onChange={(e) => set({ shadow: e.target.checked })} /></span>
        </label>
      </Section>
      <Section title="Animation">
        {([['In', animIn, 'animIn'], ['Out', animOut, 'animOut']] as const).map(([label, anim, key]) => (
          <div key={key} className={styles.field}>
            <span className={styles.label}>{label}</span>
            <span className={styles.numberRow}>
              <select className={styles.select} value={anim.type} aria-label={`Animation ${label.toLowerCase()}`}
                onChange={(e) => dispatch(updateText(clip.id, { [key]: { type: e.target.value as TextAnimationType } }))}>
                {ANIMS.filter((a) => key === 'animIn' || a.value !== 'typewriter').map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
              </select>
              <input type="number" className={styles.number} min={0.1} max={5} step={0.1} value={(anim.duration / 1e6).toFixed(1)} aria-label={`Animation ${label.toLowerCase()} length`}
                disabled={anim.type === 'none'}
                onChange={(e) => { const n = Number(e.target.value); if (n > 0) dispatch(updateText(clip.id, { [key]: { duration: Math.round(n * 1e6) } })); }} />
              <span className={styles.unit}>s</span>
            </span>
          </div>
        ))}
        <NameForm label="Save this style" field="Style name" icon={<Save size={14} />} title="Save the font, colours and animation to My library"
          onSave={(name) => saveToLibrary({ id: 'style', type: 'textStyle', name, style, animIn, animOut, sample: clip.text.content.slice(0, 60) || undefined })} />
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- marker

const MARKER_COLOURS: Array<{ value: Marker['color']; label: string; swatch: string }> = [
  { value: 'blue', label: 'Blue', swatch: 'var(--ff-clip-video-edge)' }, { value: 'green', label: 'Green', swatch: 'var(--ff-success)' },
  { value: 'gold', label: 'Yellow', swatch: 'var(--ff-warning)' }, { value: 'red', label: 'Red', swatch: 'var(--ff-danger)' },
];

function MarkerProps({ project, marker }: { project: Project; marker: Marker }) {
  const dispatch = useEditor((s) => s.dispatch);
  const select = useEditor((s) => s.select);
  return (
    <>
      <Section>
        <label className={styles.field}>
          <span className={styles.label}>Name</span>
          <input className={styles.input} value={marker.label} placeholder="e.g. Beat drop" spellCheck={false} maxLength={80} aria-label="Marker name"
            onChange={(e) => dispatch(updateMarker(marker.id, { label: e.target.value }))} />
        </label>
        <Row label="At" value={formatTimecode(marker.t, project.settings.fps)} />
        <div className={styles.field}>
          <span className={styles.label}>Colour</span>
          <span className={styles.swatches} role="radiogroup" aria-label="Marker colour">
            {MARKER_COLOURS.map((c) => (
              <button key={c.value} type="button" role="radio" aria-checked={marker.color === c.value} aria-label={c.label} title={c.label}
                className={styles.swatch} style={{ background: c.swatch }} onClick={() => dispatch(updateMarker(marker.id, { color: c.value }))} />
            ))}
          </span>
        </div>
      </Section>
      <p className={styles.hint}>Markers are snap points for moving and trimming clips. Press M at the playhead to add or remove one.</p>
      <Section>
        <button type="button" className={styles.danger} onClick={() => { dispatch(removeMarker(marker.id)); select([]); }}>
          <Trash2 size={14} /> Remove marker
        </button>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- transition

function TransitionProps({ project, clip }: { project: Project; clip: MediaClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const select = useEditor((s) => s.select);
  const tr = clip.transitionIn!;
  const frame = frameToMicros(1, project.settings.fps);
  return (
    <>
      <Section>
        <label className={styles.field}>
          <span className={styles.label}>Type</span>
          <select className={styles.select} value={tr.type} onChange={(e) => dispatch(setTransition(clip.id, { ...tr, type: e.target.value as TransitionType }))}>
            {TRANSITIONS.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
          </select>
        </label>
        <Slider label="Length" min={(frame * 2) / 1e6} max={3} step={frame / 1e6} value={tr.duration / 1e6} format={(v) => `${v.toFixed(2)} s`}
          onChange={(v) => dispatch(setTransition(clip.id, { ...tr, duration: Math.round(v * 1e6) }))} />
      </Section>
      <Section>
        <button type="button" className={styles.danger} onClick={() => { dispatch(setTransition(clip.id, null)); select([]); }}>
          <Trash2 size={14} /> Remove transition
        </button>
      </Section>
    </>
  );
}

