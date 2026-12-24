import { useState, type ReactNode } from 'react';
import { Clapperboard, Type, Blend, Sparkles, AudioLines, Plus, Sticker, WandSparkles, Package } from 'lucide-react';
import { IconButton } from '../components/Button';
import { importFromDialog } from '../media/importer';
import { MediaLibrary } from './MediaLibrary';
import { AiPanel } from './AiPanel';
import { PacksPanel } from './PacksPanel';
import { AudioLibraryPanel, EffectsPanel, StickersPanel, TextPanel, TransitionsPanel } from './LibraryPanels';
import { Panel } from '../components/Panel';
import styles from './Library.module.css';

type TabId = 'media' | 'text' | 'stickers' | 'transitions' | 'effects' | 'audio' | 'ai' | 'packs';

const TABS: Array<{ id: TabId; label: string; icon: ReactNode; emptyTitle: string; emptyText: string }> = [
  { id: 'media', label: 'Media', icon: <Clapperboard size={18} />, emptyTitle: '', emptyText: '' },
  { id: 'text', label: 'Text', icon: <Type size={18} />, emptyTitle: 'Text styles', emptyText: 'Titles and caption styles you can drop onto the timeline.' },
  { id: 'stickers', label: 'Stickers', icon: <Sticker size={18} />, emptyTitle: '', emptyText: '' },
  { id: 'transitions', label: 'Transitions', icon: <Blend size={18} />, emptyTitle: 'Transitions', emptyText: 'Dissolves, slides and wipes to place between clips.' },
  { id: 'effects', label: 'Effects', icon: <Sparkles size={18} />, emptyTitle: 'Effects', emptyText: 'Colour adjustments, blur and vignette for any clip.' },
  { id: 'audio', label: 'Audio', icon: <AudioLines size={18} />, emptyTitle: 'Audio tools', emptyText: 'Import music or voice-over in Media. Select an audio clip to set its volume and fades in the Inspector.' },
  { id: 'ai', label: 'AI', icon: <WandSparkles size={18} />, emptyTitle: '', emptyText: '' },
  { id: 'packs', label: 'Packs', icon: <Package size={18} />, emptyTitle: '', emptyText: '' },
];

export function Library({ width }: { width: number }) {
  const [tab, setTab] = useState<TabId>('media');
  const current = TABS.find((t) => t.id === tab)!;
  return (
    <div className={styles.library} style={{ width }}>
      <nav className={styles.rail} role="tablist" aria-label="Library" aria-orientation="vertical">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" id={`lib-tab-${t.id}`} aria-selected={t.id === tab}
            aria-controls="lib-panel" className={styles.tab} onClick={() => setTab(t.id)}>
            {t.icon}
            {t.label}
          </button>
        ))}
      </nav>
      <Panel title={current.label} className={styles.panel} aria-label={`${current.label} library`}
        actions={tab === 'media' && <IconButton label="Import media (Ctrl+I)" onClick={() => void importFromDialog()}><Plus size={16} /></IconButton>}>
        <div id="lib-panel" role="tabpanel" aria-labelledby={`lib-tab-${tab}`} style={{ height: '100%' }}>
          {tab === 'media' ? <MediaLibrary /> : tab === 'text' ? <TextPanel /> : tab === 'stickers' ? <StickersPanel /> : tab === 'transitions' ? <TransitionsPanel />
            : tab === 'effects' ? <EffectsPanel /> : tab === 'audio' ? <AudioLibraryPanel /> : tab === 'ai' ? <AiPanel /> : <PacksPanel />}
        </div>
      </Panel>
    </div>
  );
}
