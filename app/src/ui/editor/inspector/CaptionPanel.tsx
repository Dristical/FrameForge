/** Caption inspector: this caption's words and timing, the track's look, and every caption in a list. */
import { useState } from 'react';
import { Download, Languages, Plus } from 'lucide-react';
import { setCaptionStyle, setClipTiming, updateText } from '@core/commands';
import type { Project, TextAnimationType, TextClip, Track } from '@core/model';
import { CAPTION_TEMPLATES, fontFamilyCss } from '@core/text';
import { formatTimecode } from '@core/time';
import { useEditor } from '../../state/editorStore';
import { getEngine } from '../../state/engineRef';
import { addCaptionAtPlayhead, exportCaptions } from '../captions';
import { translateTrack } from '../ai';
import { NeedsModel, Progress } from '../AiPanel';
import { useAi } from '../../state/aiStore';
import { LANGUAGE_NAMES, MODELS } from '@shared/models';
import styles from '../Inspector.module.css';
import { Section, Slider } from './controls';

const ANIMS: Array<{ value: TextAnimationType; label: string }> = [
  { value: 'none', label: 'None' }, { value: 'fade', label: 'Fade' }, { value: 'pop', label: 'Pop' },
  { value: 'slideUp', label: 'Slide up' }, { value: 'typewriter', label: 'Typewriter' },
];

export function CaptionProps({ project, track, clip }: { project: Project; track: Track; clip: TextClip }) {
  const dispatch = useEditor((s) => s.dispatch);
  const select = useEditor((s) => s.select);
  const cap = track.caption!;
  const fps = project.settings.fps;
  const sec = (us: number) => (us / 1e6).toFixed(2);
  const retime = (start: number, end: number) => dispatch(setClipTiming(clip.id, Math.round(start * 1e6), Math.round(end * 1e6)));
  const seek = (c: TextClip) => { select([c.id]); getEngine()?.seek(c.start); };
  return (
    <>
      <Section title="Text and timing">
        <textarea className={styles.textarea} rows={2} value={clip.text.content} aria-label="Caption text" spellCheck
          onChange={(e) => dispatch(updateText(clip.id, { content: e.target.value }))} />
        <div className={styles.stack}>
          <span className={styles.label}>Shown from</span>
          <span className={styles.numberRow}>
            <input type="number" className={`${styles.number} ${styles.grow}`} step={0.05} min={0} value={sec(clip.start)} aria-label="Caption start"
              onChange={(e) => retime(Number(e.target.value), (clip.start + clip.duration) / 1e6)} />
            <span className={styles.unit} aria-hidden>to</span>
            <input type="number" className={`${styles.number} ${styles.grow}`} step={0.05} min={0} value={sec(clip.start + clip.duration)} aria-label="Caption end"
              onChange={(e) => retime(clip.start / 1e6, Number(e.target.value))} />
            <span className={styles.unit}>s</span>
          </span>
        </div>
      </Section>

      <Section title="Look" actions={<span className={styles.note}>Applies to every caption on this track</span>}>
        <div className={styles.templateGrid} role="group" aria-label="Caption templates">
          {CAPTION_TEMPLATES.map((t) => (
            <button key={t.id} type="button" className={styles.template} aria-pressed={cap.template === t.id} title={t.description}
              aria-label={`${t.label} caption style`} onClick={() => dispatch(setCaptionStyle(track.id, { template: t.id }))}>
              <span style={{
                fontFamily: fontFamilyCss(t.style.font), fontWeight: t.style.weight, color: t.style.color, fontSize: 15,
                background: t.style.box ? t.style.boxColor : undefined, padding: t.style.box ? '1px 6px' : undefined, borderRadius: 3,
                WebkitTextStroke: t.style.outlineWidth ? `1px ${t.style.outlineColor}` : undefined,
                textShadow: t.style.shadow ? '0 1px 3px rgba(0,0,0,0.8)' : undefined,
              }}>{t.label}</span>
            </button>
          ))}
        </div>
        <Slider label="Size" min={24} max={160} step={1} value={cap.style.size} format={(v) => `${v}`} onChange={(v) => dispatch(setCaptionStyle(track.id, { style: { size: v } }))} ariaLabel="Caption size" />
        <Slider label="Position" min={-0.45} max={0.45} step={0.01} value={cap.y} format={(v) => (Math.abs(v) < 0.01 ? 'Centre' : v > 0 ? `${Math.round(v * 100)}% down` : `${Math.round(-v * 100)}% up`)}
          onChange={(v) => dispatch(setCaptionStyle(track.id, { y: v }))} ariaLabel="Caption position" />
        <label className={styles.field}>
          <span className={styles.label}>Colour</span>
          <input type="color" className={styles.color} value={cap.style.color.slice(0, 7)} aria-label="Caption colour"
            onChange={(e) => dispatch(setCaptionStyle(track.id, { style: { color: e.target.value } }))} />
        </label>
        {track.clips.some((c) => c.type === 'text' && c.text.words?.length) && (
          <label className={styles.field}>
            <span className={styles.label}>Spoken word</span>
            <span className={styles.numberRow}>
              <input type="checkbox" className={styles.check} checked={!!cap.highlight} aria-label="Highlight the spoken word"
                onChange={(e) => dispatch(setCaptionStyle(track.id, { highlight: e.target.checked ? '#ffd23f' : null }))} />
              <input type="color" className={styles.color} value={(cap.highlight ?? '#ffd23f').slice(0, 7)} disabled={!cap.highlight} aria-label="Highlight colour"
                onChange={(e) => dispatch(setCaptionStyle(track.id, { highlight: e.target.value }))} />
            </span>
          </label>
        )}
        <label className={styles.field}>
          <span className={styles.label}>Animation</span>
          <select className={styles.select} value={cap.anim} aria-label="Caption animation" onChange={(e) => dispatch(setCaptionStyle(track.id, { anim: e.target.value as TextAnimationType }))}>
            {ANIMS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
          </select>
        </label>
      </Section>

      <TranslateSection trackId={track.id} />

      <Section title={`Captions (${track.clips.length})`} actions={
        <button type="button" className={styles.action} onClick={() => addCaptionAtPlayhead(track.id)} title="Add a caption at the playhead"><Plus size={13} /> Add</button>
      }>
        <ol className={styles.capList} aria-label="All captions">
          {track.clips.map((c) => c.type === 'text' && (
            <li key={c.id} className={styles.capItem} aria-current={c.id === clip.id}>
              <button type="button" className={styles.capTime} onClick={() => seek(c)} aria-label={`Go to caption at ${formatTimecode(c.start, fps)}`}>
                {formatTimecode(c.start, fps)}
              </button>
              <span className={styles.capText}>{c.text.content || '—'}</span>
            </li>
          ))}
        </ol>
        <div className={styles.timing}>
          <button type="button" className={styles.action} onClick={() => void exportCaptions(project, track, 'srt')}><Download size={13} /> Export .srt</button>
          <button type="button" className={styles.action} onClick={() => void exportCaptions(project, track, 'vtt')}><Download size={13} /> Export .vtt</button>
        </div>
      </Section>
    </>
  );
}

/** Translate this caption track into another language on a new track (local translation models). */
function TranslateSection({ trackId }: { trackId: string }) {
  const models = useAi((s) => s.models);
  const running = useAi((s) => s.tasks.translate);
  const pairs = MODELS.filter((m) => m.feature === 'translate');
  const [modelId, setModelId] = useState(pairs[0]!.id);
  const installed = models[modelId]?.installed;
  return (
    <Section title="Translate">
      <label className={styles.field}>
        <span className={styles.label}>Languages</span>
        <select className={styles.select} value={modelId} aria-label="Translate from and to" onChange={(e) => setModelId(e.target.value)}>
          {pairs.map((m) => <option key={m.id} value={m.id}>{LANGUAGE_NAMES[m.pair![0]]} to {LANGUAGE_NAMES[m.pair![1]]}{models[m.id]?.installed ? '' : ' (not downloaded)'}</option>)}
        </select>
      </label>
      {!installed ? <NeedsModel id={modelId} /> : running !== undefined ? <Progress value={running} label="Translating" /> : (
        <button type="button" className={styles.action} onClick={() => void translateTrack(trackId, modelId)}><Languages size={14} /> Add translated track</button>
      )}
      <p className={styles.note}>Makes a copy of this track with the same timing, in the new language. Machine translation: read it through before publishing.</p>
    </Section>
  );
}
