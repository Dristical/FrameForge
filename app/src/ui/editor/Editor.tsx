import { useEffect, useState } from 'react';
import { Download, Save, Upload } from 'lucide-react';
import { fpsValue, frameToMicros } from '@core/time';
import { projectDuration } from '@core/timeline';
import { Button } from '../components/Button';
import { Splitter } from '../components/Splitter';
import { LogoMark } from '../brand/LogoMark';
import { isDirty, useEditor, useProject } from '../state/editorStore';
import { getEngine } from '../state/engineRef';
import { importFromDialog, importPaths } from '../media/importer';
import { closeProject, openProjectDialog, saveProject } from '../project/projectIO';
import { ExportDialog } from '../export/ExportDialog';
import { copySelection, cutSelection, duplicateSelection, freezeFrameAtPlayhead, groupSelection, pasteAtPlayhead, toggleMarkerAtPlayhead, ungroupSelection } from './timelineActions';
import { Library } from './Library';
import { Preview } from './Preview';
import { Inspector } from './Inspector';
import { Timeline, deleteSelection, splitAtPlayhead } from './Timeline';
import styles from './Editor.module.css';

export function Editor() {
  const project = useProject();
  const dirty = useEditor(isDirty);
  const filePath = useEditor((s) => s.filePath);
  const [exporting, setExporting] = useState(false);
  const [libraryW, setLibraryW] = useState(340);
  const [inspectorW, setInspectorW] = useState(300);
  const [timelineH, setTimelineH] = useState(300);
  const [dropping, setDropping] = useState(false);
  const { settings } = project;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => handleShortcut(e, () => setExporting(true));
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Files dragged in from Explorer.
  const isFileDrag = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');
  const onDragOver = (e: React.DragEvent) => { if (isFileDrag(e)) { e.preventDefault(); setDropping(true); } };
  const onDragLeave = (e: React.DragEvent) => { if (e.currentTarget === e.target || !e.relatedTarget) setDropping(false); };
  const onDrop = (e: React.DragEvent) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    setDropping(false);
    const paths = [...e.dataTransfer.files].map((f) => window.frameforge.pathForFile(f)).filter(Boolean);
    if (paths.length) void importPaths(paths);
  };

  return (
    <div className={styles.editor} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      <header className={`${styles.titlebar} drag`}>
        <button type="button" className={`${styles.home} no-drag`} onClick={() => void closeProject()} title="Back to start" aria-label="Back to start">
          <LogoMark size={20} />
        </button>
        <span className={styles.projectName}>{project.name}</span>
        <span className={styles.projectMeta}>{settings.width}×{settings.height} · {fpsValue(settings.fps)} fps</span>
        <span className={styles.saveState} data-testid="save-state" title={filePath ?? 'Not saved yet'}>{dirty ? (filePath ? 'Unsaved changes' : 'Not saved') : 'Saved'}</span>
        <div className={styles.spacer} />
        <Button variant="ghost" className="no-drag" icon={<Save size={15} />} onClick={() => void saveProject()} title="Save project (Ctrl+S)">Save</Button>
        <Button variant="primary" className="no-drag" icon={<Download size={15} />} onClick={() => setExporting(true)} disabled={projectDuration(project) === 0}
          title={projectDuration(project) === 0 ? 'Add clips to the timeline to export' : 'Export video (Ctrl+E)'}>
          Export
        </Button>
      </header>

      <div className={styles.workspace}>
        <div className={styles.top}>
          <Library width={libraryW} />
          <Splitter axis="x" value={libraryW} min={260} max={520} onChange={setLibraryW} label="Resize library" />
          <Preview />
          <Splitter axis="x" value={inspectorW} min={260} max={440} direction={-1} onChange={setInspectorW} label="Resize inspector" />
          <Inspector width={inspectorW} />
        </div>
        <Splitter axis="y" value={timelineH} min={180} max={560} direction={-1} onChange={setTimelineH} label="Resize timeline" />
        <Timeline height={timelineH} />
      </div>

      {dropping && (
        <div className={styles.dropOverlay} aria-hidden>
          <div className={styles.dropCard}><Upload size={26} /><span>Drop to import</span></div>
        </div>
      )}
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
    </div>
  );
}

function handleShortcut(e: KeyboardEvent, openExport: () => void) {
  if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
  if (isTextEntry(e.target as HTMLElement)) return;
  const s = useEditor.getState();
  const engine = getEngine();
  if (!s.doc) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  const fps = s.doc.project.settings.fps;
  const run = (fn: () => void) => { e.preventDefault(); fn(); };

  if (ctrl && key === 'z' && !e.shiftKey) return run(s.undo);
  if ((ctrl && key === 'z' && e.shiftKey) || (ctrl && key === 'y')) return run(s.redo);
  if (ctrl && key === 'i') return run(() => void importFromDialog());
  if (ctrl && key === 's') return run(() => void saveProject(e.shiftKey));
  if (ctrl && key === 'o') return run(() => void openProjectDialog());
  if (ctrl && key === 'e') return run(() => { if (projectDuration(s.doc!.project) > 0) openExport(); });
  if (ctrl && key === 'c') return run(() => void copySelection());
  if (ctrl && key === 'x') return run(cutSelection);
  if (ctrl && key === 'v') return run(pasteAtPlayhead);
  if (ctrl && key === 'd') return run(duplicateSelection);
  if (ctrl && key === 'g') return run(e.shiftKey ? ungroupSelection : groupSelection);
  if (ctrl) return;
  if (key === ' ') return run(() => engine?.toggle());
  // Shuttle: L forward (press again to speed up), J backward, K stop.
  if (key === 'k') return run(() => engine?.shuttle(0));
  if (key === 'l' || key === 'j') {
    const dir = key === 'l' ? 1 : -1;
    const r = engine?.playbackRate ?? 0;
    const next = Math.sign(r) === dir ? Math.min(8, Math.abs(r) * 2) * dir : dir;
    return run(() => engine?.shuttle(next));
  }
  if (key === 'i' || key === 'o') {
    const now = engine?.currentTime ?? s.timeUs;
    const r = s.range;
    return run(() => s.setRange(key === 'i' ? { in: now, out: r.out !== null && r.out > now ? r.out : null } : { in: r.in !== null && r.in < now ? r.in : null, out: now }));
  }
  if (key === 'x' && e.altKey) return run(() => s.setRange({ in: null, out: null }));
  if (key === 'f' && e.shiftKey) return run(() => void freezeFrameAtPlayhead());
  if (key === 's') return run(splitAtPlayhead);
  if (key === 'm') return run(() => toggleMarkerAtPlayhead(engine?.currentTime ?? s.timeUs));
  if (key === 'delete' || key === 'backspace') return run(() => deleteSelection(!e.shiftKey));
  if (key === 'escape') return run(() => s.select([]));
  if (key === 'home') return run(() => engine?.seek(0));
  if (key === 'end') return run(() => engine?.seek(projectDuration(s.doc!.project)));
  if (key === 'arrowleft' || key === 'arrowright') {
    const step = frameToMicros(e.shiftKey ? 10 : 1, fps) * (key === 'arrowleft' ? -1 : 1);
    return run(() => engine?.seek((engine?.currentTime ?? 0) + step));
  }
}

const NON_TEXT_INPUTS = new Set(['range', 'checkbox', 'radio', 'button', 'color']);

/** Typing into these must never trigger editor shortcuts. */
function isTextEntry(el: HTMLElement): boolean {
  if (el.closest('textarea, select, [contenteditable="true"]')) return true;
  return el instanceof HTMLInputElement && !NON_TEXT_INPUTS.has(el.type);
}
