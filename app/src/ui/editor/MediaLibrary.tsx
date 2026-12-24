import { Film, Image as ImageIcon, Music, Plus, Upload } from 'lucide-react';
import { fillSlot } from '@core/templates';
import { insertClip } from '@core/commands';
import type { Asset } from '@core/model';
import { formatDuration } from '@core/time';
import { Button } from '../components/Button';
import { importFromDialog } from '../media/importer';
import { useEditor, useProject } from '../state/editorStore';
import { useMedia } from '../state/mediaStore';
import { Waveform } from './Waveform';
import styles from './MediaLibrary.module.css';

export const ASSET_DRAG_TYPE = 'application/x-frameforge-asset';

export function MediaLibrary() {
  const project = useProject();
  const assets = Object.values(project.assets);

  if (!assets.length) {
    return (
      <div className={styles.dropHint}>
        <Upload size={22} />
        <span className={styles.dropTitle}>Bring in your footage</span>
        <p>Drop video, images or audio anywhere in the window, or pick files from your PC.</p>
        <Button variant="primary" onClick={() => void importFromDialog()} icon={<Plus size={15} />}>Import media</Button>
      </div>
    );
  }
  const slots = assets.filter((a) => a.placeholder);
  const media = assets.filter((a) => !a.placeholder);
  return (
    <>
      {slots.length > 0 && (
        <div className={styles.slots}>
          <p className={styles.slotLead}>Template slots: fill each one with your own {slots.some((s) => s.kind === 'audio') ? 'clips and audio' : 'clips'}. Its timing, text and effects stay.</p>
          <div className={styles.grid} role="list" aria-label="Empty template slots">
            {slots.map((a) => <SlotCard key={a.id} slot={a} />)}
          </div>
        </div>
      )}
      {media.length > 0 && (
        <div className={styles.grid} role="list" aria-label="Imported media">
          {media.map((a) => <AssetCard key={a.id} asset={a} />)}
        </div>
      )}
    </>
  );
}

const fits = (slot: Asset, a: Asset) => (slot.kind === 'audio') === (a.kind === 'audio');

/** An empty template slot: pick a file for it, or drop one of your imported clips on it. */
function SlotCard({ slot }: { slot: Asset }) {
  const dispatch = useEditor((s) => s.dispatch);
  const fill = async () => {
    const imported = await importFromDialog();
    const pick = imported.find((a) => fits(slot, a)) ?? imported[0];
    if (pick) dispatch(fillSlot(slot.id, pick.id));
  };
  const Icon = slot.kind === 'audio' ? Music : Film;
  return (
    <div className={styles.slot} role="listitem"
      onDragOver={(e) => { if (e.dataTransfer.types.includes(ASSET_DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={(e) => { const id = e.dataTransfer.getData(ASSET_DRAG_TYPE); if (id) { e.preventDefault(); e.stopPropagation(); dispatch(fillSlot(slot.id, id)); } }}>
      <button type="button" className={styles.slotThumb} onClick={() => void fill()} aria-label={`Fill ${slot.name} with a file from your PC`}
        title={`Pick a ${slot.kind === 'audio' ? 'sound' : 'video or photo'} for this slot, or drag one of your imported clips here`}>
        <Icon size={20} aria-hidden />
        <span>Fill…</span>
        <span className={styles.duration}>{formatDuration(slot.media.durationUs)}</span>
      </button>
      <span className={styles.name}>{slot.name}</span>
      <span className={styles.status}>{slot.kind === 'audio' ? 'Audio slot' : 'Video or photo slot'}</span>
    </div>
  );
}

function AssetCard({ asset }: { asset: Asset }) {
  const rt = useMedia((s) => s.byAsset[asset.id]);
  const dispatch = useEditor((s) => s.dispatch);
  const select = useEditor((s) => s.select);
  const add = () => {
    const clipId = `clip_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    if (dispatch(insertClip(asset.id, { clipId }))) select([clipId]);
  };
  const Icon = asset.kind === 'video' ? Film : asset.kind === 'image' ? ImageIcon : Music;
  const proxyRunning = rt?.proxy?.status === 'running';
  const status = proxyRunning
    ? `Optimizing for preview ${Math.round((rt.proxy!.progress) * 100)}%`
    : rt?.decodable === false && rt?.proxy?.status === 'failed'
      ? "Can't preview this file"
      : asset.kind === 'image' ? `${asset.media.width} × ${asset.media.height}` : asset.media.height ? `${asset.media.width} × ${asset.media.height}` : [asset.media.channels === 1 ? 'Mono' : asset.media.channels ? 'Stereo' : null, asset.media.sampleRate ? `${asset.media.sampleRate / 1000} kHz` : null].filter(Boolean).join(' · ');

  return (
    <div
      className={styles.card}
      role="listitem"
      tabIndex={0}
      draggable
      aria-label={`${asset.name}, ${asset.kind}${asset.kind !== 'image' ? `, ${formatDuration(asset.media.durationUs)}` : ''}. Press Enter to add to timeline.`}
      title={`${asset.name}\nDouble-click to add to the timeline`}
      onDragStart={(e) => { e.dataTransfer.setData(ASSET_DRAG_TYPE, asset.id); e.dataTransfer.effectAllowed = 'copy'; }}
      onDoubleClick={add}
      onKeyDown={(e) => { if (e.key === 'Enter') add(); }}
    >
      <div className={styles.thumb}>
        {rt?.poster ? <img src={rt.poster} alt="" draggable={false} /> :
          asset.kind === 'audio' && rt?.peaks ? (
            <div className={styles.wave}><Waveform peaks={rt.peaks} rate={100} from={0} to={asset.media.durationUs / 1e6} color="var(--ff-clip-audio-edge)" /></div>
          ) : <Icon size={22} />}
        <span className={styles.kind}><Icon size={13} /></span>
        {asset.kind !== 'image' && <span className={styles.duration}>{formatDuration(asset.media.durationUs)}</span>}
        <button type="button" className={styles.add} aria-label={`Add ${asset.name} to timeline`} title="Add to timeline" onClick={add}>
          <Plus size={15} />
        </button>
        {proxyRunning && <div className={styles.progress}><span style={{ width: `${rt.proxy!.progress * 100}%` }} /></div>}
      </div>
      <span className={styles.name}>{asset.name}</span>
      {status && <span className={styles.status}>{status}</span>}
    </div>
  );
}
