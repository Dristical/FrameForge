import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Activity, Camera, Pause, Play, SkipBack, SkipForward, Scan } from 'lucide-react';
import { Scopes } from './Scopes';
import { PreviewEngine } from '@engine/previewEngine';
import { getPreset } from '@core/formats';
import { projectDuration } from '@core/timeline';
import { formatTimecode } from '@core/time';
import { Panel } from '../components/Panel';
import { IconButton } from '../components/Button';
import { useEditor, useProject } from '../state/editorStore';
import { setEngine, getEngine } from '../state/engineRef';
import { tempoUrl, variantFor } from '../media/importer';
import { loadProjectLuts } from '../media/luts';
import { exportFrame } from '../export/exportJob';
import { toast } from '../state/toastStore';
import styles from './Preview.module.css';

/** Fit a w×h frame into the available box, leaving a margin. */
function fit(boxW: number, boxH: number, w: number, h: number, margin = 24) {
  const s = Math.min((boxW - margin * 2) / w, (boxH - margin * 2) / h);
  return { width: Math.max(0, Math.floor(w * s)), height: Math.max(0, Math.floor(h * s)) };
}

export function Preview() {
  const project = useProject();
  const timeUs = useEditor((s) => s.timeUs);
  const playing = useEditor((s) => s.playing);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [showSafe, setShowSafe] = useState(true);
  const { width, height, fps, formatId } = project.settings;
  const duration = projectDuration(project);

  // Create the engine once per mounted canvas.
  useEffect(() => {
    const engine = new PreviewEngine(canvasRef.current!, {
      onTime: (us) => useEditor.getState().setTime(us),
      onPlayingChange: (p) => useEditor.getState().setPlaying(p),
      variantFor,
      tempoUrl,
    });
    setEngine(engine);
    (window as unknown as { ffEngine?: PreviewEngine }).ffEngine = engine; // E2E introspection
    return () => { setEngine(null); engine.dispose(); };
  }, []);

  useEffect(() => { getEngine()?.setProject(project); }, [project]);
  useEffect(() => { loadProjectLuts(project); }, [project]);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => { if (entry) setBox({ w: entry.contentRect.width, h: entry.contentRect.height }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const size = fit(box.w, box.h, width, height);
  // Render at display resolution (capped at project resolution) for speed; export renders full size.
  useEffect(() => {
    const dpr = window.devicePixelRatio || 1;
    const k = Math.min(1, (size.width * dpr) / width);
    getEngine()?.setSize(Math.round(width * k), Math.round(height * k));
  }, [size.width, width, height]);

  const [showScopes, setShowScopes] = useState(false);
  const scopeSource = useCallback(() => canvasRef.current, []);
  const safe = formatId !== 'custom' ? getPreset(formatId).safeArea : null;
  const hasContent = duration > 0;
  const engine = () => getEngine();
  const saveFrame = async () => {
    try {
      const path = await exportFrame(project, getEngine()?.currentTime ?? timeUs);
      if (path) toast.success(`Saved frame to ${path.split(/[\\/]/).pop()}`);
    } catch (err) {
      toast.error(`Couldn't save the frame: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <Panel title="Preview" className={styles.preview} bodyClassName={styles.body}
      actions={<>
        <IconButton label="Save this frame as PNG" disabled={!hasContent} onClick={() => void saveFrame()}><Camera size={16} /></IconButton>
        <IconButton label={showScopes ? 'Hide video scopes' : 'Show video scopes'} active={showScopes} onClick={() => setShowScopes((v) => !v)}><Activity size={16} /></IconButton>
        <IconButton label={showSafe ? 'Hide safe area (G)' : 'Show safe area (G)'} active={showSafe} onClick={() => setShowSafe((v) => !v)}><Scan size={16} /></IconButton>
      </>}>
      <div ref={stageRef} className={styles.stage}>
        <div className={styles.frame} style={size} aria-label={`Preview frame ${width} by ${height}`}>
          <canvas ref={canvasRef} className={styles.canvas} data-testid="preview-canvas" />
          {showSafe && safe && (
            <div className={styles.safe} style={{
              top: `${safe.top * 100}%`, right: `${safe.right * 100}%`, bottom: `${safe.bottom * 100}%`, left: `${safe.left * 100}%`,
            }} />
          )}
        </div>
        {showScopes && <Scopes source={scopeSource} onClose={() => setShowScopes(false)} />}
      </div>
      <div className={styles.transport}>
        <div className={styles.timecode} aria-label="Current time" data-testid="timecode">
          {formatTimecode(timeUs, fps)} <span>/ {formatTimecode(duration, fps)}</span>
        </div>
        <div className={styles.controls}>
          <IconButton label="Go to start (Home)" disabled={!hasContent} onClick={() => engine()?.seek(0)}><SkipBack size={16} /></IconButton>
          <IconButton label={playing ? 'Pause (Space)' : 'Play (Space)'} size="large" disabled={!hasContent} onClick={() => engine()?.toggle()}>
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </IconButton>
          <IconButton label="Go to end (End)" disabled={!hasContent} onClick={() => engine()?.seek(duration)}><SkipForward size={16} /></IconButton>
        </div>
        <div className={styles.right} />
      </div>
    </Panel>
  );
}
