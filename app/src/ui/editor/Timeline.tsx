import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Blend, Eye, EyeOff, Layers, Magnet, Plus, Redo2, Scissors, Trash2, Type, Undo2, Volume2, VolumeX, X, ZoomIn, ZoomOut } from 'lucide-react';
import { addTrack, insertClip, moveClip, removeTrack, setTrackFlag, trimClip } from '@core/commands';
import { execute, redoLabel, undoLabel, type Command } from '@core/history';
import { valueAt } from '@core/animation';
import { sourceSpan } from '@core/clipTime';
import { isMedia, type Asset, type Clip, type Marker, type MediaClip, type Project, type Track, type TransitionType } from '@core/model';
import { editPoints, snapTo } from '@core/renderPlan';
import { rulerTicks } from '@core/timelineScale';
import { clipEnd, displayOrder, findClip, forwardTimeAt, projectDuration, touchingPrevious } from '@core/timeline';
import { secondsToMicros } from '@core/time';
import { Panel } from '../components/Panel';
import { IconButton } from '../components/Button';
import { useEditor, useProject } from '../state/editorStore';
import { useMedia } from '../state/mediaStore';
import { getEngine } from '../state/engineRef';
import { toast } from '../state/toastStore';
import { ASSET_DRAG_TYPE } from './MediaLibrary';
import { TRANSITION_DRAG_TYPE } from './LibraryPanels';
import { applyTransition, clipIdsOf, deleteSelection, markerSelId, splitAtPlayhead, transitionSelId } from './timelineActions';
import { Waveform } from './Waveform';
import styles from './Timeline.module.css';

export { splitAtPlayhead, deleteSelection };

const MIN_PX_PER_SEC = 4;
const MAX_PX_PER_SEC = 600;
const RULER_H = 28;
const HEADER_W = 168;
const SNAP_PX = 8;
const TRACK_H: Record<Track['kind'], number> = { video: 72, audio: 52, caption: 40 };
const PEAKS_PER_SECOND = 100;

const toSlider = (pps: number) => Math.log(pps / MIN_PX_PER_SEC) / Math.log(MAX_PX_PER_SEC / MIN_PX_PER_SEC);
const fromSlider = (v: number) => MIN_PX_PER_SEC * Math.pow(MAX_PX_PER_SEC / MIN_PX_PER_SEC, v);
const clampPps = (p: number) => Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, p));
const newClipId = () => `clip_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;

/** A drag in progress: the project it would produce (or why it's invalid) and where it snapped. */
interface Ghost {
  clipId: string;
  project: Project | null;
  error?: string;
  snapAt?: number;
}

/** Try a command without committing it, so drags preview exactly what the edit will do. */
function tryCommand(p: Project, cmd: Command): { project: Project | null; error?: string } {
  try {
    return { project: execute({ project: p, history: { past: [], future: [] } }, cmd).project };
  } catch (err) {
    return { project: null, error: err instanceof Error ? err.message : String(err) };
  }
}

const isCut = (track: Track, c: Clip): c is MediaClip => {
  const prev = touchingPrevious(track, c);
  return isMedia(c) && !!prev && isMedia(prev);
};

export function Timeline({ height }: { height: number }) {
  const project = useProject();
  const history = useEditor((s) => s.doc!.history);
  const selection = useEditor((s) => s.selection);
  const timeUs = useEditor((s) => s.timeUs);
  const playing = useEditor((s) => s.playing);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const select = useEditor((s) => s.select);
  const dispatch = useEditor((s) => s.dispatch);
  const [pxPerSecond, setPxPerSecond] = useState(40);
  const [snapping, setSnapping] = useState(true);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const [dropCut, setDropCut] = useState<string | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const { fps } = project.settings;

  // While dragging, draw the tentative project so the timeline shows the exact result.
  const shown = ghost?.project ?? project;
  const tracks = displayOrder(shown);
  const duration = projectDuration(project);
  const viewSeconds = Math.max(projectDuration(shown) / 1e6 + 30, 60);
  const contentWidth = viewSeconds * pxPerSecond;
  const ticks = useMemo(() => rulerTicks(0, secondsToMicros(viewSeconds), pxPerSecond, fps), [viewSeconds, pxPerSecond, fps]);
  const slider = toSlider(pxPerSecond);
  const xOf = (us: number) => (us / 1e6) * pxPerSecond;
  const playheadX = xOf(timeUs);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || !playing) return;
    const visibleLeft = el.scrollLeft, visibleRight = el.scrollLeft + el.clientWidth - HEADER_W;
    if (playheadX > visibleRight - 40 || playheadX < visibleLeft) el.scrollLeft = Math.max(0, playheadX - 80);
  }, [playheadX, playing]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key.toLowerCase() === 'n') setSnapping((s) => !s);
      if (e.key === '=' || e.key === '+') setPxPerSecond((p) => clampPps(p * 1.5));
      if (e.key === '-') setPxPerSecond((p) => clampPps(p / 1.5));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const timeAtClientX = (clientX: number) => {
    const rect = contentRef.current!.getBoundingClientRect();
    return Math.max(0, ((clientX - rect.left) / pxPerSecond) * 1e6);
  };
  const trackAtClientY = (clientY: number): Track | undefined => {
    const lanes = contentRef.current!.querySelectorAll<HTMLElement>('[data-track-id]');
    for (const lane of lanes) {
      const r = lane.getBoundingClientRect();
      if (clientY >= r.top && clientY < r.bottom) return project.tracks.find((t) => t.id === lane.dataset.trackId);
    }
    return undefined;
  };

  const scrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    getEngine()?.seek(timeAtClientX(e.clientX));
    const move = (ev: PointerEvent) => getEngine()?.seek(timeAtClientX(ev.clientX));
    const up = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', up); };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
  };

  const onLanePointerDown = (e: React.PointerEvent) => {
    if (e.target !== e.currentTarget) return;
    select([]);
    scrub(e);
  };

  /** Snap a candidate time to edit points / the playhead when snapping is on. */
  const snapTime = (t: number, exclude: Set<string>) =>
    snapping ? snapTo([...editPoints(project, exclude), timeUs], t, (SNAP_PX / pxPerSecond) * 1e6) : null;

  /** Drag the clip body (move, also across tracks) or one of its edges (trim). One undo step on release. */
  const startClipDrag = (e: React.PointerEvent, clip: Clip, mode: 'move' | 'start' | 'end') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (mode === 'move' && (e.shiftKey || e.ctrlKey)) {
      select(selection.includes(clip.id) ? selection.filter((x) => x !== clip.id) : [...selection, clip.id]);
      return;
    }
    if (!selection.includes(clip.id) || selection.length > 1) select([clip.id]);
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const exclude = new Set([clip.id]);
    let moved = false;

    const compute = (ev: PointerEvent): Ghost => {
      const dt = ((ev.clientX - x0) / pxPerSecond) * 1e6;
      if (mode === 'move') {
        let start = Math.max(0, clip.start + dt);
        const sStart = snapTime(start, exclude);
        const sEnd = snapTime(start + clip.duration, exclude);
        let snapAt: number | undefined;
        if (sStart !== null && (sEnd === null || Math.abs(sStart - start) <= Math.abs(sEnd - start - clip.duration))) { start = sStart; snapAt = sStart; }
        else if (sEnd !== null) { start = sEnd - clip.duration; snapAt = sEnd; }
        const track = trackAtClientY(ev.clientY);
        return { clipId: clip.id, snapAt, ...tryCommand(project, moveClip(clip.id, start, track?.id)) };
      }
      let t = (mode === 'start' ? clip.start : clipEnd(clip)) + dt;
      const s = snapTime(t, exclude);
      if (s !== null) t = s;
      return { clipId: clip.id, snapAt: s ?? undefined, ...tryCommand(project, trimClip(clip.id, mode, t)) };
    };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.movementY) < 3) return;
      moved = true;
      setGhost(compute(ev));
    };
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      setGhost(null);
      if (!moved) return;
      const g = compute(ev);
      if (!g.project) { toast.error(g.error ?? "That edit isn't possible"); return; }
      const after = findClip(g.project, clip.id)!;
      if (mode === 'move') {
        if (after.clip.start !== clip.start || after.track.id !== findClip(project, clip.id)!.track.id) dispatch(moveClip(clip.id, after.clip.start, after.track.id));
      } else {
        dispatch(trimClip(clip.id, mode, mode === 'start' ? after.clip.start : clipEnd(after.clip)));
      }
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  // ---------------------------------------------------------------- drops from the library

  /** Clip whose leading cut is nearest to clientX on this track (for transition drops). */
  const cutNear = (track: Track, clientX: number): MediaClip | null => {
    const t = timeAtClientX(clientX);
    const threshold = (40 / pxPerSecond) * 1e6;
    const best = track.clips.filter((c) => isCut(track, c)).sort((a, b) => Math.abs(a.start - t) - Math.abs(b.start - t))[0];
    return best && isMedia(best) && Math.abs(best.start - t) <= threshold ? best : null;
  };

  const onDragOver = (e: React.DragEvent, track: Track) => {
    const types = e.dataTransfer.types;
    if (types.includes(ASSET_DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
    if (types.includes(TRANSITION_DRAG_TYPE)) {
      const cut = cutNear(track, e.clientX);
      setDropCut(cut?.id ?? null);
      if (cut) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
    }
  };

  const onDrop = (e: React.DragEvent, track: Track) => {
    setDropCut(null);
    const transition = e.dataTransfer.getData(TRANSITION_DRAG_TYPE) as TransitionType;
    if (transition) {
      const cut = cutNear(track, e.clientX);
      if (cut) { e.preventDefault(); applyTransition(transition, cut.id); }
      return;
    }
    const assetId = e.dataTransfer.getData(ASSET_DRAG_TYPE);
    if (!assetId) return;
    e.preventDefault();
    const asset = project.assets[assetId];
    if (!asset) return;
    const kindMatches = track.kind !== 'caption' && (asset.kind === 'audio') === (track.kind === 'audio');
    const clipId = newClipId();
    if (dispatch(insertClip(assetId, { trackId: kindMatches ? track.id : undefined, at: timeAtClientX(e.clientX), clipId }))) select([clipId]);
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const el = scrollerRef.current!;
    const anchorSec = timeAtClientX(e.clientX) / 1e6;
    const next = clampPps(pxPerSecond * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    setPxPerSecond(next);
    requestAnimationFrame(() => { el.scrollLeft += anchorSec * (next - pxPerSecond); });
  };

  const undoText = undoLabel(history);
  const redoText = redoLabel(history);
  const selectedClips = clipIdsOf(selection);
  const canRemove = (t: Track) => t.kind === 'caption' || project.tracks.filter((x) => x.kind === t.kind).length > 1;
  const lanesHeight = tracks.reduce((h, t) => h + TRACK_H[t.kind], 0);

  return (
    <Panel className={styles.timeline} bodyClassName={styles.body} aria-label="Timeline">
      <div style={{ height, display: 'flex', flexDirection: 'column' }}>
        <div className={styles.toolbar} role="toolbar" aria-label="Timeline tools">
          <IconButton label={undoText ? `Undo ${undoText} (Ctrl+Z)` : 'Nothing to undo'} disabled={!undoText} onClick={undo}><Undo2 size={16} /></IconButton>
          <IconButton label={redoText ? `Redo ${redoText} (Ctrl+Shift+Z)` : 'Nothing to redo'} disabled={!redoText} onClick={redo}><Redo2 size={16} /></IconButton>
          <span className={styles.divider} />
          <IconButton label="Split at playhead (S)" disabled={!duration} onClick={splitAtPlayhead}><Scissors size={16} /></IconButton>
          <IconButton label="Delete selected (Delete)" disabled={!selection.length} onClick={() => deleteSelection()}><Trash2 size={16} /></IconButton>
          <span className={styles.divider} />
          <IconButton label={snapping ? 'Snapping on (N)' : 'Snapping off (N)'} active={snapping} onClick={() => setSnapping((s) => !s)}><Magnet size={16} /></IconButton>
          <div className={styles.zoom}>
            <IconButton label="Zoom out (-)" onClick={() => setPxPerSecond((p) => clampPps(p / 1.5))}><ZoomOut size={16} /></IconButton>
            <input type="range" className={styles.slider} min={0} max={1} step={0.001} value={slider}
              aria-label="Timeline zoom" style={{ '--fill': `${slider * 100}%` } as React.CSSProperties}
              onChange={(e) => setPxPerSecond(fromSlider(Number(e.target.value)))} />
            <IconButton label="Zoom in (+)" onClick={() => setPxPerSecond((p) => clampPps(p * 1.5))}><ZoomIn size={16} /></IconButton>
          </div>
        </div>

        <div className={styles.scroller} ref={scrollerRef} onWheel={onWheel}>
          <div className={styles.rows} style={{ width: HEADER_W + contentWidth }}>
            <div className={styles.headers} style={{ width: HEADER_W }}>
              <div className={styles.corner}>
                <button type="button" className={styles.addTrack} onClick={() => dispatch(addTrack('video'))} aria-label="Add video track" title="Add video track"><Plus size={12} />Video</button>
                <button type="button" className={styles.addTrack} onClick={() => dispatch(addTrack('audio'))} aria-label="Add audio track" title="Add audio track"><Plus size={12} />Audio</button>
              </div>
              {tracks.map((t) => (
                <div key={t.id} className={styles.trackHeader} style={{ height: TRACK_H[t.kind] }}>
                  <span className={styles.trackSwatch} style={{ background: `var(--ff-clip-${t.kind}-edge)` }} />
                  <span className={styles.trackName}>{t.name}</span>
                  {canRemove(t) && (
                    <IconButton label={`Remove ${t.name}`} className={styles.removeTrack} onClick={() => dispatch(removeTrack(t.id))}><X size={13} /></IconButton>
                  )}
                  {t.kind !== 'audio' && (
                    <IconButton label={t.hidden ? `Show ${t.name}` : `Hide ${t.name}`} active={t.hidden} onClick={() => dispatch(setTrackFlag(t.id, 'hidden', !t.hidden))}>
                      {t.hidden ? <EyeOff size={14} /> : <Eye size={14} />}
                    </IconButton>
                  )}
                  {t.kind !== 'caption' && (
                    <IconButton label={t.muted ? `Unmute ${t.name}` : `Mute ${t.name}`} active={t.muted} onClick={() => dispatch(setTrackFlag(t.id, 'muted', !t.muted))}>
                      {t.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                    </IconButton>
                  )}
                </div>
              ))}
            </div>

            <div ref={contentRef} className={styles.content} style={{ width: contentWidth }}>
              <div className={styles.ruler} onPointerDown={scrub} data-testid="ruler" role="slider" aria-label="Playhead position"
                aria-valuemin={0} aria-valuemax={Math.round(duration / 1000)} aria-valuenow={Math.round(timeUs / 1000)}>
                {ticks.map((t) => (
                  <div key={t.us}>
                    <div className={`${styles.tick} ${t.major ? styles.major : ''}`} style={{ left: t.x }} />
                    {t.label && <span className={styles.tickLabel} style={{ left: t.x }}>{t.label}</span>}
                  </div>
                ))}
                {project.markers.map((m) => {
                  const sel = selection.includes(markerSelId(m.id));
                  return (
                    <button key={m.id} type="button" data-testid="marker" className={`${styles.marker} ${sel ? styles.markerSelected : ''}`}
                      style={{ left: xOf(m.t), '--marker': MARKER_COLOR[m.color] } as React.CSSProperties}
                      aria-label={`Marker ${m.label || 'without a name'} at ${(m.t / 1e6).toFixed(2)} seconds`} aria-pressed={sel}
                      title={m.label ? `${m.label} (select to edit, M to remove)` : 'Marker (select to name it)'}
                      onPointerDown={(e) => { e.stopPropagation(); select([markerSelId(m.id)]); getEngine()?.seek(m.t); }} />
                  );
                })}
              </div>
              {tracks.map((t) => (
                <div key={t.id} className={`${styles.lane} ${t.hidden || t.muted ? styles.dimmed : ''}`} style={{ height: TRACK_H[t.kind] }}
                  data-testid={`lane-${t.id}`} data-track-id={t.id} onPointerDown={onLanePointerDown}
                  onDragOver={(e) => onDragOver(e, t)} onDragLeave={() => setDropCut(null)} onDrop={(e) => onDrop(e, t)}>
                  {t.clips.map((c) => (
                    <ClipView key={c.id} clip={c} track={t} asset={isMedia(c) ? shown.assets[c.assetId] : undefined} pps={pxPerSecond}
                      groupName={c.type === 'compound' ? shown.compounds[c.compoundId]?.name : undefined}
                      selected={selectedClips.includes(c.id)} dragging={ghost?.clipId === c.id}
                      onDragStart={startClipDrag} />
                  ))}
                  {t.clips.filter((c) => isCut(t, c) && (c.transitionIn || dropCut === c.id)).map((c) => {
                    const tr = isMedia(c) ? c.transitionIn : undefined;
                    const sel = selection.includes(transitionSelId(c.id));
                    return (
                      <button key={`tr-${c.id}`} type="button" data-testid="transition"
                        className={`${styles.transition} ${sel ? styles.transitionSelected : ''} ${!tr ? styles.transitionDrop : ''}`}
                        style={{ left: xOf(c.start), width: Math.max(20, xOf(tr?.duration ?? 0)) }}
                        aria-label={tr ? `${tr.type} transition, ${(tr.duration / 1e6).toFixed(1)} seconds` : 'Drop transition here'} aria-pressed={sel}
                        title="Transition (select to edit)"
                        onPointerDown={(e) => { e.stopPropagation(); select([transitionSelId(c.id)]); }}>
                        <Blend size={12} />
                      </button>
                    );
                  })}
                </div>
              ))}
              {ghost && !ghost.project && <div className={styles.invalidNote} style={{ top: RULER_H + 4 }}>{ghost.error}</div>}
              {ghost?.snapAt !== undefined && ghost.project && <div className={styles.snapLine} style={{ left: xOf(ghost.snapAt), height: RULER_H + lanesHeight }} />}
              <div className={styles.playhead} style={{ left: playheadX, height: RULER_H + lanesHeight }} aria-hidden />
              {!duration && (
                <div className={styles.hint} style={{ top: RULER_H + lanesHeight }}>
                  Drag clips here from the Media library, or double-click a clip to add it
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </Panel>
  );
}

interface ClipViewProps {
  clip: Clip;
  track: Track;
  asset: Asset | undefined;
  /** Name of a compound clip's group. */
  groupName?: string;
  pps: number;
  selected: boolean;
  dragging: boolean;
  onDragStart(e: React.PointerEvent, clip: Clip, mode: 'move' | 'start' | 'end'): void;
}

const MARKER_COLOR: Record<Marker['color'], string> = {
  gold: 'var(--ff-warning)', blue: 'var(--ff-clip-video-edge)', green: 'var(--ff-success)', red: 'var(--ff-danger)',
};

/** Where in the forward media a clip's audio range starts (reversed clips draw it mirrored). */
const waveFrom = (clip: MediaClip, asset: Asset) => (clip.reverse ? Math.max(0, asset.media.durationUs - clip.in - sourceSpan(clip)) : clip.in);

const ClipView = memo(function ClipView({ clip, track, asset, groupName, pps, selected, dragging, onDragStart }: ClipViewProps) {
  const rt = useMedia((s) => (isMedia(clip) ? s.byAsset[clip.assetId] : undefined));
  const media = isMedia(clip) ? clip : null;
  if (media && !asset) return null;
  const left = (clip.start / 1e6) * pps;
  const width = Math.max(4, (clip.duration / 1e6) * pps);
  const color = clip.type === 'compound' ? 'compound' : !media ? (track.kind === 'caption' ? 'caption' : 'text') : asset!.kind === 'audio' || track.kind === 'audio' ? 'audio' : asset!.kind === 'image' ? 'image' : 'video';
  const showWave = !!(media && asset!.media.hasAudio && rt?.peaks);
  const thumbH = TRACK_H[track.kind] - 2 - (track.kind === 'video' && showWave ? 16 : 0);
  const slot = !!asset?.placeholder;
  const label = media ? asset!.name : clip.type === 'text' ? clip.text.content.split('\n')[0] || 'Text' : groupName ?? 'Compound clip';
  const keyTimes = selected ? [...new Set(Object.values(clip.transform).flatMap((a) => a.keyframes?.map((k: { t: number }) => k.t) ?? []))] : [];

  return (
    <div
      className={`${styles.clip} ${selected ? styles.selected : ''} ${dragging ? styles.dragging : ''} ${clip.type === 'compound' ? styles.compound : ''} ${slot ? styles.slotClip : ''}`}
      style={{ left, width, '--clip-fill': `var(--ff-clip-${color})`, '--clip-edge': `var(--ff-clip-${color}-edge)` } as React.CSSProperties}
      data-testid="clip" data-clip-id={clip.id} data-clip-type={clip.type} aria-selected={selected} role="option"
      aria-label={`${label}, starts ${(clip.start / 1e6).toFixed(2)} seconds, ${(clip.duration / 1e6).toFixed(2)} seconds long`}
      onPointerDown={(e) => onDragStart(e, clip, 'move')}
    >
      {clip.type === 'compound' && <div className={styles.compoundBody} aria-hidden><Layers size={13} /></div>}
      {media && !slot && track.kind === 'video' && <Thumbs clip={media} asset={asset!} pps={pps} width={width} height={thumbH} strip={rt?.strip} frames={rt?.stripFrames} poster={rt?.poster} />}
      {clip.type === 'text' && <div className={styles.textBody}>{track.kind !== 'caption' && <Type size={13} aria-hidden />}<span>{clip.text.content}</span></div>}
      {showWave && (
        <div className={track.kind === 'audio' ? styles.waveFull : styles.waveStrip}>
          <Waveform peaks={rt!.peaks!} rate={PEAKS_PER_SECOND} from={waveFrom(media!, asset!) / 1e6} to={(waveFrom(media!, asset!) + sourceSpan(media!)) / 1e6}
            gain={media!.muted || media!.ramp ? 0 : media!.volume} mirrored={media!.reverse}
            color={track.kind === 'audio' ? 'var(--ff-clip-audio-edge)' : 'rgba(255,255,255,0.55)'} />
        </div>
      )}
      {media && (media.fadeIn > 0 || media.fadeOut > 0) && (
        <svg className={styles.fades} viewBox={`0 0 ${width} 10`} preserveAspectRatio="none" aria-hidden>
          {media.fadeIn > 0 && <polygon points={`0,10 0,0 ${(media.fadeIn / 1e6) * pps},0`} />}
          {media.fadeOut > 0 && <polygon points={`${width},10 ${width},0 ${width - (media.fadeOut / 1e6) * pps},0`} />}
        </svg>
      )}
      {media?.volumeKeys?.length && <VolumeLine clip={media} width={width} />}
      {clip.type !== 'text' && (
        <span className={styles.clipLabel}>
          {slot && <span className={styles.clipBadge}>Empty slot</span>}
          {media && media.ramp && <span className={styles.clipBadge}>Curve</span>}
          {media && !media.ramp && media.speed !== 1 && <span className={styles.clipBadge}>{media.speed}×</span>}
          {media && media.reverse && <span className={styles.clipBadge}>Reverse</span>}
          {media && media.muted && asset!.media.hasAudio && <span className={styles.clipBadge}>Muted</span>}
          {label}
        </span>
      )}
      {keyTimes.map((t) => <span key={t} className={styles.keyMark} style={{ left: (t / 1e6) * pps }} aria-hidden />)}
      <span className={`${styles.handle} ${styles.handleStart}`} data-testid="trim-start" onPointerDown={(e) => onDragStart(e, clip, 'start')} />
      <span className={`${styles.handle} ${styles.handleEnd}`} data-testid="trim-end" onPointerDown={(e) => onDragStart(e, clip, 'end')} />
    </div>
  );
});

/** Keyframed volume drawn across the clip (top = 200%, bottom = silent). */
function VolumeLine({ clip, width }: { clip: MediaClip; width: number }) {
  const anim = { value: clip.volume, keyframes: clip.volumeKeys };
  const n = Math.max(2, Math.min(200, Math.round(width / 4)));
  const pts = Array.from({ length: n + 1 }, (_, i) => `${((i / n) * width).toFixed(1)},${(100 - (valueAt(anim, (clip.duration * i) / n) / 2) * 100).toFixed(1)}`).join(' ');
  return (
    <svg className={styles.volumeLine} viewBox={`0 0 ${width} 100`} preserveAspectRatio="none" aria-hidden>
      <polyline points={pts} />
    </svg>
  );
}

/** Filmstrip: one thumbnail per tile, each showing the frame at that point of the clip. */
function Thumbs({ clip, asset, pps, width, height, strip, frames, poster }: {
  clip: MediaClip; asset: Asset; pps: number; width: number; height: number; strip?: string; frames?: number; poster?: string;
}) {
  const aspect = (asset.media.width ?? 16) / (asset.media.height ?? 9);
  const tileW = Math.max(16, height * aspect);
  const count = Math.min(300, Math.ceil(width / tileW));
  const src = asset.kind === 'image' ? poster : strip;
  if (!src) return <div className={styles.thumbs} style={{ height }} />;
  const n = asset.kind === 'image' ? 1 : frames ?? 1;
  const srcDur = asset.media.durationUs / 1e6;
  return (
    <div className={styles.thumbs} style={{ height }}>
      {Array.from({ length: count }, (_, i) => {
        const t = forwardTimeAt(clip, asset, clip.start + Math.round((((i + 0.5) * tileW) / pps) * 1e6)) / 1e6;
        const idx = n === 1 ? 0 : Math.min(n - 1, Math.max(0, Math.floor((t / srcDur) * n)));
        return <span key={i} className={styles.tile} style={{
          left: i * tileW, width: tileW, backgroundImage: `url("${src}")`,
          backgroundSize: `${n * tileW}px ${height}px`, backgroundPosition: `${-idx * tileW}px 0`,
        }} />;
      })}
    </div>
  );
}
