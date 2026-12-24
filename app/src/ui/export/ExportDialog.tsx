import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FolderOpen, X } from 'lucide-react';
import {
  CODECS, EXPORT_FRAME_RATES, EXPORT_PRESETS, RESOLUTIONS, aspectWarning, estimateBytes, formatBytes, outputSize,
  type ExportCodec, type ExportPreset, type ExportQuality,
} from '@core/exportPresets';
import { projectDuration } from '@core/timeline';
import { fpsValue, formatTimecode } from '@core/time';
import { Button, IconButton } from '../components/Button';
import { useEditor } from '../state/editorStore';
import { unfilledSlots } from '@core/templates';
import { MP3_BITRATE, chooseDestination, encodeSettings, exportMethod, runExport, type ExportMethod, type ExportProgress, type ExportRequest, type ExportResult } from './exportJob';
import styles from './ExportDialog.module.css';

type Stage =
  | { kind: 'setup' }
  | { kind: 'running'; progress: ExportProgress; etaSeconds: number | null }
  | { kind: 'done'; result: ExportResult; seconds: number }
  | { kind: 'error'; message: string };

const QUALITIES: Array<{ id: ExportQuality; label: string }> = [
  { id: 'standard', label: 'Standard' }, { id: 'high', label: 'High' }, { id: 'max', label: 'Maximum' },
];

export function ExportDialog({ onClose }: { onClose(): void }) {
  const project = useEditor((s) => s.doc!.project);
  const range = useEditor((s) => s.range);
  const projectFps = Math.round(fpsValue(project.settings.fps));
  const duration = projectDuration(project);
  const hasRange = range.in !== null && range.out !== null && range.out > range.in;

  const [preset, setPreset] = useState<ExportPreset>(() => EXPORT_PRESETS.find((p) => p.aspect && Math.abs(p.aspect - project.settings.width / project.settings.height) < 0.02) ?? EXPORT_PRESETS[0]!);
  const [kind, setKind] = useState<'video' | 'audio'>('video');
  const [audioFormat, setAudioFormat] = useState<'wav' | 'mp3'>('wav');
  const emptySlots = unfilledSlots(project);
  const [fileName, setFileName] = useState(project.name);
  const [shortSide, setShortSide] = useState(preset.shortSide);
  const [fps, setFps] = useState(preset.fps ?? projectFps);
  const [codec, setCodec] = useState<ExportCodec>(preset.codec);
  const [quality, setQuality] = useState<ExportQuality>(preset.quality);
  const [useRange, setUseRange] = useState(hasRange);
  // Encoder check result, tagged with the settings it was computed for.
  const [checked, setChecked] = useState<{ key: string; method: ExportMethod } | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: 'setup' });
  const abortRef = useRef<AbortController | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const applyPreset = (p: ExportPreset) => {
    setPreset(p);
    setShortSide(p.shortSide);
    setFps(p.fps ?? projectFps);
    setCodec(p.codec);
    setQuality(p.quality);
  };

  const request: ExportRequest = useMemo(() => ({
    project, fileName, kind, audioFormat, shortSide, fps, codec, quality,
    start: useRange && hasRange ? range.in! : 0, end: useRange && hasRange ? range.out! : duration,
  }), [project, fileName, kind, audioFormat, shortSide, fps, codec, quality, useRange, hasRange, range, duration]);

  const settings = encodeSettings(request);
  const size = outputSize(project.settings.width, project.settings.height, shortSide);
  const estimate = estimateBytes(request.end - request.start, kind === 'audio' ? 0 : settings.videoBitrate, kind === 'audio' ? (audioFormat === 'mp3' ? MP3_BITRATE[quality] : 1536000) : settings.audioBitrate);
  const warning = kind === 'video' ? aspectWarning(preset, project.settings.width, project.settings.height) : null;
  const running = stage.kind === 'running';

  const methodKey = `${codec}|${size.width}x${size.height}|${fps}|${quality}`;
  const method = checked?.key === methodKey ? checked.method : null;
  useEffect(() => {
    let live = true;
    void exportMethod(codec, size.width, size.height, fps, quality).then((m) => { if (live) setChecked({ key: methodKey, method: m }); });
    return () => { live = false; };
  }, [methodKey, codec, size.width, size.height, fps, quality]);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape' && stage.kind !== 'running') onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); prev?.focus(); };
  }, [onClose, stage.kind]);

  const start = async () => {
    let path: string | null;
    try { path = await chooseDestination(request); } catch (err) { setStage({ kind: 'error', message: String(err instanceof Error ? err.message : err) }); return; }
    if (!path) return;
    const ac = new AbortController();
    abortRef.current = ac;
    const startedAt = performance.now();
    setStage({ kind: 'running', progress: { phase: 'preparing', fraction: 0 }, etaSeconds: null });
    try {
      const result = await runExport(request, path, ac.signal, (progress) => {
        const elapsed = (performance.now() - startedAt) / 1000;
        setStage({ kind: 'running', progress, etaSeconds: progress.fraction > 0.03 ? elapsed * (1 / progress.fraction - 1) : null });
      });
      setStage({ kind: 'done', result, seconds: (performance.now() - startedAt) / 1000 });
    } catch (err) {
      if (ac.signal.aborted) setStage({ kind: 'setup' });
      else setStage({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      abortRef.current = null;
    }
  };

  return (
    <div className={styles.backdrop}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="export-title">
        <header className={styles.header}>
          <h2 id="export-title" className={styles.title}>Export</h2>
          {!running && <IconButton label="Close export" onClick={onClose}><X size={16} /></IconButton>}
        </header>

        {stage.kind === 'setup' && (
          <div className={styles.body}>
            <div className={styles.kinds} role="radiogroup" aria-label="What to export">
              <button type="button" role="radio" aria-checked={kind === 'video'} onClick={() => setKind('video')} data-autofocus>Video</button>
              <button type="button" role="radio" aria-checked={kind === 'audio'} onClick={() => setKind('audio')}>Audio only</button>
            </div>

            {kind === 'video' && (
              <div className={styles.presets} role="radiogroup" aria-label="Preset">
                {EXPORT_PRESETS.map((p) => (
                  <button key={p.id} type="button" role="radio" aria-checked={preset.id === p.id} className={styles.preset} onClick={() => applyPreset(p)}>
                    <span className={styles.presetName}>{p.label}</span>
                    <span className={styles.presetDesc}>{p.description}</span>
                  </button>
                ))}
              </div>
            )}

            <div className={styles.grid}>
              <label className={styles.field}>
                <span>File name</span>
                <input className={styles.input} value={fileName} onChange={(e) => setFileName(e.target.value)} spellCheck={false} />
              </label>
              {kind === 'audio' && (
                <>
                  <div className={styles.field}>
                    <span id="audio-format-label">Format</span>
                    <div className={styles.segmented} role="radiogroup" aria-labelledby="audio-format-label">
                      <button type="button" role="radio" aria-checked={audioFormat === 'wav'} onClick={() => setAudioFormat('wav')}>WAV</button>
                      <button type="button" role="radio" aria-checked={audioFormat === 'mp3'} onClick={() => setAudioFormat('mp3')}>MP3</button>
                    </div>
                  </div>
                  {audioFormat === 'mp3' && (
                    <div className={styles.field}>
                      <span id="mp3-quality-label">Quality</span>
                      <div className={styles.segmented} role="radiogroup" aria-labelledby="mp3-quality-label">
                        {QUALITIES.map((q) => (
                          <button key={q.id} type="button" role="radio" aria-checked={quality === q.id} onClick={() => setQuality(q.id)}>{MP3_BITRATE[q.id] / 1000} kbps</button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
              {kind === 'video' && (
                <>
                  <label className={styles.field}>
                    <span>Resolution</span>
                    <select className={styles.input} value={shortSide} onChange={(e) => { setShortSide(Number(e.target.value)); setPreset(EXPORT_PRESETS.at(-1)!); }}>
                      {RESOLUTIONS.map((r) => {
                        const o = outputSize(project.settings.width, project.settings.height, r);
                        return <option key={r} value={r}>{r === 2160 ? '4K' : `${r}p`} · {o.width} × {o.height}</option>;
                      })}
                    </select>
                  </label>
                  <label className={styles.field}>
                    <span>Frame rate</span>
                    <select className={styles.input} value={fps} onChange={(e) => { setFps(Number(e.target.value)); setPreset(EXPORT_PRESETS.at(-1)!); }}>
                      {EXPORT_FRAME_RATES.map((f) => <option key={f} value={f}>{f} fps{f === projectFps ? ' (project)' : ''}</option>)}
                    </select>
                  </label>
                  <label className={styles.field}>
                    <span>Format</span>
                    <select className={styles.input} value={codec} onChange={(e) => { setCodec(e.target.value as ExportCodec); setPreset(EXPORT_PRESETS.at(-1)!); }}>
                      {(Object.keys(CODECS) as ExportCodec[]).map((c) => <option key={c} value={c}>{CODECS[c].label}</option>)}
                    </select>
                  </label>
                  <div className={styles.field}>
                    <span id="quality-label">Quality</span>
                    <div className={styles.segmented} role="radiogroup" aria-labelledby="quality-label">
                      {QUALITIES.map((q) => (
                        <button key={q.id} type="button" role="radio" aria-checked={quality === q.id} onClick={() => { setQuality(q.id); setPreset(EXPORT_PRESETS.at(-1)!); }}>{q.label}</button>
                      ))}
                    </div>
                  </div>
                </>
              )}
              <div className={styles.field}>
                <span id="range-label">Range</span>
                <div className={styles.segmented} role="radiogroup" aria-labelledby="range-label">
                  <button type="button" role="radio" aria-checked={!useRange || !hasRange} onClick={() => setUseRange(false)}>Whole timeline</button>
                  <button type="button" role="radio" aria-checked={useRange && hasRange} disabled={!hasRange} onClick={() => setUseRange(true)}
                    title={hasRange ? undefined : 'Set in and out points with I and O on the timeline'}>In to out</button>
                </div>
              </div>
            </div>

            <div className={styles.summary} aria-live="polite">
              {kind === 'video' && <span>{size.width} × {size.height} · {fps} fps · {CODECS[codec].label}</span>}
              {kind === 'audio' && <span>{audioFormat === 'mp3' ? `48 kHz stereo MP3 · ${MP3_BITRATE[quality] / 1000} kbps` : '48 kHz stereo WAV'}</span>}
              <span>{formatTimecode(request.end - request.start, project.settings.fps)} · about {formatBytes(estimate)}</span>
              {kind === 'video' && <span className={styles.note}>{CODECS[codec].note}</span>}
              {kind === 'video' && method === 'ffmpeg' && <span className={styles.note}>This computer can't encode {CODECS[codec].label} directly, so FrameForge renders first and then converts with FFmpeg. It takes longer.</span>}
              {kind === 'video' && method === 'unavailable' && <span className={styles.warn}>{CODECS[codec].label} can't be encoded on this computer. Choose H.264.</span>}
              {warning && <span className={styles.warn}>{warning}</span>}
              {emptySlots > 0 && <span className={styles.warn}>{emptySlots === 1 ? 'This template has an empty slot.' : `This template has ${emptySlots} empty slots.`} Fill {emptySlots === 1 ? 'it' : 'them'} in the Media tab before exporting.</span>}
              <span className={styles.note}>No watermark, no length limit.</span>
            </div>

            <footer className={styles.footer}>
              <Button variant="ghost" onClick={onClose}>Cancel</Button>
              <Button variant="primary" onClick={() => void start()} disabled={!duration || emptySlots > 0 || (kind === 'video' && method !== 'direct' && method !== 'ffmpeg')}>
                {kind === 'video' && method === null ? 'Checking encoder…' : 'Export'}
              </Button>
            </footer>
          </div>
        )}

        {stage.kind === 'running' && (
          <div className={styles.body}>
            <p className={styles.status}>
              {stage.progress.phase === 'preparing' ? 'Preparing audio…' : stage.progress.phase === 'encoding' ? 'Converting with FFmpeg…' : 'Rendering…'}
            </p>
            <div className={styles.bar} role="progressbar" aria-label="Export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(stage.progress.fraction * 100)}>
              <span style={{ width: `${stage.progress.fraction * 100}%` }} />
            </div>
            <p className={styles.meta}>
              {Math.round(stage.progress.fraction * 100)}%
              {stage.etaSeconds !== null && <> · about {formatEta(stage.etaSeconds)} left</>}
            </p>
            <footer className={styles.footer}>
              <Button variant="secondary" onClick={() => abortRef.current?.abort()} data-autofocus>Cancel export</Button>
            </footer>
          </div>
        )}

        {stage.kind === 'done' && (
          <div className={styles.body}>
            <p className={styles.done}><Check size={18} /> Export finished in {formatEta(stage.seconds)}</p>
            <p className={styles.path} title={stage.result.path}>{stage.result.path}</p>
            {stage.result.size > 0 && <p className={styles.meta}>{formatBytes(stage.result.size)}</p>}
            <footer className={styles.footer}>
              <Button variant="secondary" icon={<FolderOpen size={14} />} onClick={() => window.frameforge.showInFolder(stage.result.path)}>Show in folder</Button>
              <Button variant="primary" onClick={onClose} data-autofocus>Done</Button>
            </footer>
          </div>
        )}

        {stage.kind === 'error' && (
          <div className={styles.body}>
            <p className={styles.warn} role="alert">Export failed: {stage.message}</p>
            <footer className={styles.footer}>
              <Button variant="ghost" onClick={onClose}>Close</Button>
              <Button variant="primary" onClick={() => setStage({ kind: 'setup' })} data-autofocus>Back to settings</Button>
            </footer>
          </div>
        )}
      </div>
    </div>
  );
}

function formatEta(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  const m = Math.floor(seconds / 60);
  return `${m} min ${Math.round(seconds - m * 60)} s`;
}
