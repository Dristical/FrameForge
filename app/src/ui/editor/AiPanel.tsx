/** AI library tab: the optional local models, auto captions, voice-over and audio sync. */
import { useState } from 'react';
import { AudioLines, Captions, Download, Mic, Trash2, X } from 'lucide-react';
import type { CaptionLength } from '@core/autoCaptions';
import { KOKORO_VOICES, MODELS, SPEECH_LANGUAGES, modelSize, type ModelFeature, type ModelInfo } from '@shared/models';
import { Button } from '../components/Button';
import { useAi } from '../state/aiStore';
import { autoCaptions, cancelModel, downloadModel, removeModel, speakToTimeline, syncSelectedByAudio } from './ai';
import styles from './AiPanel.module.css';
import ins from './Inspector.module.css';

const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;
const pct = (p: number) => `${Math.round(p * 100)}%`;

const LENGTHS: Array<{ value: CaptionLength; label: string; title: string }> = [
  { value: 'single', label: 'Word', title: 'One word at a time' }, { value: 'short', label: 'Short', title: 'Up to three words' },
  { value: 'line', label: 'Line', title: 'One line, up to eight words' }, { value: 'sentence', label: 'Long', title: 'Whole sentences, two lines' },
];

const FEATURES: Array<{ id: ModelFeature; label: string }> = [
  { id: 'captions', label: 'Captions' }, { id: 'tts', label: 'Voice-over' }, { id: 'matte', label: 'Background removal' },
  { id: 'faces', label: 'Smart reframe' }, { id: 'translate', label: 'Caption translation' },
];

export function AiPanel() {
  return (
    <div className={styles.panel}>
      <p className={styles.lead}>Everything here runs on this computer. Nothing is uploaded. Each tool needs a model, downloaded once when you choose.</p>
      <AutoCaptionsTool />
      <VoiceOverTool />
      <SyncTool />
      <ModelManager />
    </div>
  );
}

export function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div className={styles.progress} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
      <span style={{ width: pct(value) }} />
    </div>
  );
}

/** Inline prompt shown in place of a tool's button while its model isn't installed. */
export function NeedsModel({ id }: { id: string }) {
  const m = MODELS.find((x) => x.id === id)!;
  const st = useAi((s) => s.models[id]);
  if (st?.downloading) return <Progress value={st.total ? st.received / st.total : 0} label={`Downloading ${m.label}`} />;
  return (
    <button type="button" className={ins.action} onClick={() => void downloadModel(id)}>
      <Download size={14} /> Get {m.label.toLowerCase()} ({mb(modelSize(m))})
    </button>
  );
}

function AutoCaptionsTool() {
  const models = useAi((s) => s.models);
  const caps = useAi((s) => s.caps);
  const running = useAi((s) => s.tasks.transcribe);
  const [model, setModel] = useState<'whisper-base' | 'whisper-tiny'>('whisper-base');
  const [language, setLanguage] = useState('auto');
  const [toEnglish, setToEnglish] = useState(false);
  const [length, setLength] = useState<CaptionLength>('line');
  const [highlight, setHighlight] = useState(true);
  const [color, setColor] = useState('#ffd23f');
  const installed = models[model]?.installed;
  return (
    <section className={styles.tool} aria-labelledby="ai-captions">
      <h3 id="ai-captions" className={styles.heading}><Captions size={15} /> Auto captions</h3>
      <p className={styles.lead}>Turns the speech on the timeline into captions on a new track, timed word by word.</p>
      <label className={ins.field}>
        <span className={ins.label}>Accuracy</span>
        <select className={ins.select} value={model} aria-label="Speech model" onChange={(e) => setModel(e.target.value as typeof model)}>
          <option value="whisper-base">Standard{models['whisper-base']?.installed ? '' : ' (not downloaded)'}</option>
          <option value="whisper-tiny">Fast{models['whisper-tiny']?.installed ? '' : ' (not downloaded)'}</option>
        </select>
      </label>
      <label className={ins.field}>
        <span className={ins.label}>Spoken in</span>
        <select className={ins.select} value={language} aria-label="Spoken language" onChange={(e) => setLanguage(e.target.value)}>
          {Object.entries(SPEECH_LANGUAGES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <div className={ins.field}>
        <span className={ins.label}>Length</span>
        <span className={ins.segmented} role="group" aria-label="Caption length">
          {LENGTHS.map((l) => <button key={l.value} type="button" aria-pressed={length === l.value} title={l.title} onClick={() => setLength(l.value)}>{l.label}</button>)}
        </span>
      </div>
      <label className={ins.field}>
        <span className={ins.label}>Highlight</span>
        <span className={ins.numberRow}>
          <input type="checkbox" className={ins.check} checked={highlight} aria-label="Highlight the spoken word" onChange={(e) => setHighlight(e.target.checked)} />
          <input type="color" className={ins.color} value={color} disabled={!highlight} aria-label="Highlight colour" onChange={(e) => setColor(e.target.value)} />
          <span className={ins.note}>Spoken word</span>
        </span>
      </label>
      {language !== 'en' && (
        <label className={ins.field}>
          <span className={ins.label}>In English</span>
          <span className={ins.numberRow}>
            <input type="checkbox" className={ins.check} checked={toEnglish} aria-label="Write the captions in English" onChange={(e) => setToEnglish(e.target.checked)} />
            <span className={ins.note}>Translate the speech while transcribing</span>
          </span>
        </label>
      )}
      {caps && !caps.whisper ? <p className={ins.note}>This FFmpeg build has no speech recognition (whisper). Use an FFmpeg 8 build with whisper enabled.</p>
        : !installed ? <NeedsModel id={model} />
          : running !== undefined ? <Progress value={running} label="Recognising speech" />
            : (
              <Button icon={<Captions size={15} />} onClick={() => void autoCaptions({ model, language, toEnglish, length, highlight: highlight ? color : null })}>
                Generate captions
              </Button>
            )}
    </section>
  );
}

function VoiceOverTool() {
  const installed = useAi((s) => s.models.kokoro?.installed);
  const running = useAi((s) => s.tasks.speak);
  const [text, setText] = useState('');
  const [voice, setVoice] = useState(KOKORO_VOICES[0]!.id);
  const [speed, setSpeed] = useState(1);
  return (
    <section className={styles.tool} aria-labelledby="ai-tts">
      <h3 id="ai-tts" className={styles.heading}><Mic size={15} /> Voice-over from text</h3>
      <textarea className={ins.textarea} rows={3} value={text} placeholder="Type what the voice should say" aria-label="Voice-over text" maxLength={5000} onChange={(e) => setText(e.target.value)} />
      <label className={ins.field}>
        <span className={ins.label}>Voice</span>
        <select className={ins.select} value={voice} aria-label="Voice" onChange={(e) => setVoice(e.target.value)}>
          {KOKORO_VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
      </label>
      <label className={ins.field}>
        <span className={ins.label}>Speed</span>
        <span className={ins.sliderRow}>
          <input type="range" className={ins.range} min={0.5} max={2} step={0.05} value={speed} aria-label="Voice speed"
            style={{ '--fill': `${((speed - 0.5) / 1.5) * 100}%` } as React.CSSProperties} onChange={(e) => setSpeed(Number(e.target.value))} />
          <span className={ins.value}>{speed.toFixed(2)}×</span>
        </span>
      </label>
      {!installed ? <NeedsModel id="kokoro" /> : running !== undefined ? <Progress value={running} label="Speaking" /> : (
        <Button icon={<Mic size={15} />} disabled={!text.trim()} title={text.trim() ? 'Adds the voice-over at the playhead on a new audio track' : 'Type some text first'}
          onClick={() => void speakToTimeline(text, voice, speed)}>
          Add voice-over
        </Button>
      )}
      <p className={ins.note}>English voices. The audio is saved with your library so the project can reopen it.</p>
    </section>
  );
}

function SyncTool() {
  const running = useAi((s) => s.tasks.sync);
  return (
    <section className={styles.tool} aria-labelledby="ai-sync">
      <h3 id="ai-sync" className={styles.heading}><AudioLines size={15} /> Sync clips by sound</h3>
      <p className={styles.lead}>Select the clip to keep in place, then Ctrl-click a second recording of the same moment. The second one moves to line up.</p>
      {running !== undefined ? <Progress value={0.5} label="Comparing sound" /> : (
        <button type="button" className={ins.action} onClick={() => void syncSelectedByAudio()}><AudioLines size={14} /> Sync selected clips</button>
      )}
    </section>
  );
}

function ModelManager() {
  const models = useAi((s) => s.models);
  const total = MODELS.filter((m) => models[m.id]?.installed).reduce((n, m) => n + modelSize(m), 0);
  return (
    <section className={styles.tool} aria-labelledby="ai-models">
      <h3 id="ai-models" className={styles.heading}>Models</h3>
      <p className={styles.lead}>{total ? `${mb(total)} downloaded.` : 'None downloaded yet.'} Each file is checked against a pinned checksum before use.</p>
      {FEATURES.map((f) => (
        <div key={f.id} className={styles.group}>
          <h4 className={styles.groupTitle}>{f.label}</h4>
          <ul className={styles.models}>
            {MODELS.filter((m) => m.feature === f.id).map((m) => <ModelRow key={m.id} m={m} />)}
          </ul>
        </div>
      ))}
    </section>
  );
}

function ModelRow({ m }: { m: ModelInfo }) {
  const st = useAi((s) => s.models[m.id]);
  return (
    <li className={styles.model}>
      <div className={styles.modelText}>
        <span className={styles.modelName}>{m.label}</span>
        <span className={styles.modelMeta}>{mb(modelSize(m))} · {m.licence} · {m.credit}</span>
        {st?.error && !st.downloading && <span className={styles.modelError}>{st.error}</span>}
        {st?.downloading && <Progress value={st.total ? st.received / st.total : 0} label={`Downloading ${m.label}`} />}
      </div>
      {st?.downloading ? (
        <button type="button" className={styles.iconAction} onClick={() => cancelModel(m.id)} aria-label={`Cancel downloading ${m.label}`} title="Cancel"><X size={14} /></button>
      ) : st?.installed ? (
        <button type="button" className={styles.iconAction} onClick={() => void removeModel(m.id)} aria-label={`Remove ${m.label}`} title="Remove from this computer"><Trash2 size={14} /></button>
      ) : (
        <button type="button" className={styles.iconAction} onClick={() => void downloadModel(m.id)} aria-label={`Download ${m.label}`} title={`Download (${mb(modelSize(m))})`}><Download size={14} /></button>
      )}
    </li>
  );
}
