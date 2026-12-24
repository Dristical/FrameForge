import { useEffect, useState } from 'react';
import { FolderOpen, History, LayoutTemplate } from 'lucide-react';
import type { RecentProject, RecoveryEntry } from '@shared/ipc';
import { FORMAT_PRESETS, FRAME_RATES, type FormatPreset } from '@core/formats';
import { createProject } from '@core/project';
import { BUILTIN_TEMPLATES, parseTemplate, projectFromTemplate, templateSlots, type Template } from '@core/templates';
import { usePackItems } from '../state/packStore';
import { toast } from '../state/toastStore';
import { fpsValue, type Rational } from '@core/time';
import { LogoMark } from '../brand/LogoMark';
import { useEditor } from '../state/editorStore';
import { Button } from '../components/Button';
import { discardRecovery, openProjectDialog, openProjectPath, recoverProject } from '../project/projectIO';
import styles from './StartScreen.module.css';

const FRAME_HEIGHT = 168; // px height of the tallest frame preview

function frameSize(p: FormatPreset) {
  const scale = FRAME_HEIGHT / Math.max(p.height, p.width * 0.56);
  return { width: Math.round(p.width * scale), height: Math.round(p.height * scale) };
}

function startTemplate(t: Template) {
  useEditor.getState().openProject(projectFromTemplate(t));
  const n = templateSlots(useEditor.getState().doc!.project).length;
  toast.info(`${t.name}: fill ${n === 1 ? 'the empty slot' : `the ${n} empty slots`} in the Media tab with your own clips.`);
}

async function startPackTemplate(packId: string, itemId: string) {
  const res = await window.frameforge.readPackItem(packId, itemId);
  if (!res.ok) { toast.error(`Couldn't open the template: ${res.error.message}`); return; }
  try { startTemplate(parseTemplate(new TextDecoder().decode(res.value))); } catch (err) {
    toast.error(`Couldn't open the template: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function Templates() {
  const packTemplates = usePackItems('template');
  return (
    <nav className={styles.templates} aria-label="Start from a template">
      <span className={styles.recentLabel}><LayoutTemplate size={14} aria-hidden /> Templates</span>
      {BUILTIN_TEMPLATES.map((t) => (
        <button key={t.id} type="button" className={styles.template} title={t.description} onClick={() => startTemplate(t.template())}>{t.name}</button>
      ))}
      {packTemplates.map((t) => (
        <button key={`${t.packId}/${t.id}`} type="button" className={styles.template} title={`${t.description ?? t.name} (${t.packName})`}
          onClick={() => void startPackTemplate(t.packId, t.id)}>{t.name}</button>
      ))}
    </nav>
  );
}

export function StartScreen() {
  const openProject = useEditor((s) => s.openProject);
  const [fps, setFps] = useState<Rational>({ num: 30, den: 1 });
  const [recent, setRecent] = useState<RecentProject[]>([]);
  const [recovery, setRecovery] = useState<RecoveryEntry[]>([]);

  useEffect(() => {
    void window.frameforge.recentProjects().then((r) => { if (r.ok) setRecent(r.value); });
    void window.frameforge.listRecovery().then((r) => { if (r.ok) setRecovery(r.value); });
  }, []);

  return (
    <div className={styles.screen}>
      <div className={`${styles.titlebar} drag`}>
        <LogoMark size={18} />
        <span>FrameForge</span>
      </div>
      <main className={styles.main}>
        {recovery.length > 0 && (
          <section className={styles.recovery} aria-label="Unsaved work found" data-testid="recovery">
            {recovery.map((r) => (
              <div key={r.projectId} className={styles.recoveryRow}>
                <History size={16} aria-hidden />
                <span className={styles.recoveryText}>
                  <strong>{r.name}</strong>{r.path && <> ({r.path.split(/[\\/]/).pop()})</>} has unsaved changes from {new Date(r.savedAt).toLocaleString()} (FrameForge closed before they were saved).
                </span>
                <Button variant="primary" onClick={() => void recoverProject(r.projectId, r.path)}>Recover</Button>
                <Button variant="ghost" onClick={() => { void discardRecovery(r.projectId); setRecovery((xs) => xs.filter((x) => x.projectId !== r.projectId)); }}>Discard</Button>
              </div>
            ))}
          </section>
        )}
        <div className={styles.intro}>
          <h1 className={styles.heading}>What are you making?</h1>
          <p className={styles.sub}>Pick a format. You can change it later without losing your edit.</p>
        </div>

        <ul className={styles.formats} aria-label="Video formats">
          {FORMAT_PRESETS.map((p) => {
            const size = frameSize(p);
            const safe = {
              '--safe-top': `${p.safeArea.top * 100}%`, '--safe-right': `${p.safeArea.right * 100}%`,
              '--safe-bottom': `${p.safeArea.bottom * 100}%`, '--safe-left': `${p.safeArea.left * 100}%`,
            } as React.CSSProperties;
            return (
              <li key={p.id}>
                <button
                  type="button"
                  className={styles.format}
                  onClick={() => openProject(createProject(p.id, { fps }))}
                  aria-label={`New ${p.label} project, ${p.ratio}, ${p.width} by ${p.height}, for ${p.usedFor}`}
                >
                  <span className={styles.frame} style={{ ...size, ...safe }}>
                    <span className={styles.ratio}>{p.ratio}</span>
                  </span>
                  <span className={styles.label}>
                    <span className={styles.name}>{p.label}</span>
                    <span className={styles.use}>{p.usedFor}</span>
                    <span className={styles.dims}>{p.width} × {p.height}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        <div className={styles.footer}>
          <Button variant="secondary" icon={<FolderOpen size={14} />} onClick={() => void openProjectDialog()}>Open project…</Button>
          <div className={styles.fpsGroup} role="radiogroup" aria-label="Frame rate">
            <span>Frame rate</span>
            {FRAME_RATES.map((r) => (
              <button
                key={r.num}
                type="button"
                role="radio"
                aria-checked={fpsValue(r) === fpsValue(fps)}
                className={styles.fps}
                onClick={() => setFps(r)}
              >
                {fpsValue(r)}
              </button>
            ))}
          </div>
        </div>
        <Templates />
        {recent.length > 0 && (
          <nav className={styles.recent} aria-label="Recent projects">
            <span className={styles.recentLabel}>Recent</span>
            {recent.slice(0, 5).map((r) => (
              <button key={r.path} type="button" className={styles.recentItem} title={r.path} onClick={() => void openProjectPath(r.path)}>{r.name}</button>
            ))}
          </nav>
        )}
      </main>
    </div>
  );
}
