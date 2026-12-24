/** The Packs tab: installed asset packs, your own library, templates and sharing a pack. */
import { useState } from 'react';
import { FileDown, LayoutTemplate, Package, PackagePlus, Plus, Trash2 } from 'lucide-react';
import { makeTemplate, serializeTemplate } from '@core/templates';
import type { InstalledPack, PackItem, UserFileKind } from '../../shared/packs';
import { NameForm } from '../components/NameForm';
import { useEditor, useProject } from '../state/editorStore';
import { addToLibrary, exportPack, installPack, removeFromLibrary, removePack, saveToLibrary, usePacks } from '../state/packStore';
import { toast } from '../state/toastStore';
import styles from './PacksPanel.module.css';

const TYPE_WORDS: Record<PackItem['type'], [string, string]> = {
  sticker: ['sticker', 'stickers'], lut: ['LUT', 'LUTs'], font: ['font', 'fonts'], sound: ['sound', 'sounds'],
  textStyle: ['text style', 'text styles'], look: ['look', 'looks'], template: ['template', 'templates'],
};

/** "3 stickers, 1 font" */
export function describeItems(items: PackItem[]): string {
  const counts = new Map<PackItem['type'], number>();
  for (const i of items) counts.set(i.type, (counts.get(i.type) ?? 0) + 1);
  return [...counts].map(([t, n]) => `${n} ${TYPE_WORDS[t][n === 1 ? 0 : 1]}`).join(', ') || 'Empty';
}

const ADD: Array<{ kind: UserFileKind; label: string }> = [
  { kind: 'sticker', label: 'Sticker' }, { kind: 'font', label: 'Font' }, { kind: 'lut', label: 'LUT' }, { kind: 'sound', label: 'Sound' },
];

export function PacksPanel() {
  const packs = usePacks((s) => s.packs);
  const mine = packs.find((p) => p.user);
  const installed = packs.filter((p) => !p.user);
  return (
    <div className={styles.panel}>
      <p className={styles.lead}>Asset packs add stickers, fonts, LUTs, sounds, text styles, looks and templates. They show up in the other tabs. Packs are files you install from disk; nothing is downloaded.</p>
      <button type="button" className={styles.primary} onClick={() => void installPack()}><PackagePlus size={15} /> Install a pack (.ffpack)…</button>

      <section className={styles.section} aria-labelledby="packs-installed">
        <h3 id="packs-installed" className={styles.heading}><Package size={14} /> Installed packs</h3>
        {installed.length === 0 ? <p className={styles.note}>No packs installed yet.</p> : (
          <ul className={styles.list} aria-label="Installed packs">
            {installed.map((p) => <PackRow key={p.id} pack={p} />)}
          </ul>
        )}
      </section>

      {mine && <MyLibrary pack={mine} />}
    </div>
  );
}

function PackRow({ pack }: { pack: InstalledPack }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <li className={styles.row}>
      <span className={styles.rowText}>
        <span className={styles.rowName}>{pack.name} <span className={styles.version}>{pack.version}</span></span>
        <span className={styles.meta}>{pack.author} · {pack.licence} · {describeItems(pack.items)}</span>
        {pack.description && <span className={styles.meta}>{pack.description}</span>}
      </span>
      {confirm ? (
        <span className={styles.confirm}>
          <button type="button" className={styles.danger} onClick={() => void removePack(pack.id, pack.name)}>Remove</button>
          <button type="button" className={styles.ghost} onClick={() => setConfirm(false)}>Keep</button>
        </span>
      ) : (
        <button type="button" className={styles.icon} aria-label={`Remove ${pack.name}`} title="Remove this pack (clips already in projects keep working only while their files exist)" onClick={() => setConfirm(true)}><Trash2 size={14} /></button>
      )}
    </li>
  );
}

function MyLibrary({ pack }: { pack: InstalledPack }) {
  const project = useProject();
  const hasEdit = useEditor((s) => !!s.doc && s.doc.project.tracks.some((t) => t.clips.length > 0));
  const [sharing, setSharing] = useState(false);
  return (
    <section className={styles.section} aria-labelledby="packs-mine">
      <h3 id="packs-mine" className={styles.heading}>My library</h3>
      <p className={styles.note}>Your own files and saved styles, available in every project.</p>
      <div className={styles.addRow} role="group" aria-label="Add to my library">
        {ADD.map((a) => (
          <button key={a.kind} type="button" className={styles.add} onClick={() => void addToLibrary(a.kind)} aria-label={`Add a ${a.label.toLowerCase()} to my library`}><Plus size={13} /> {a.label}</button>
        ))}
      </div>
      <NameForm label="Save this edit as a template" field="Template name" icon={<LayoutTemplate size={14} />} disabled={!hasEdit}
        title={hasEdit ? 'Keeps the timing, text, transitions and effects; each media file becomes a slot to fill' : 'Add some clips first'}
        onSave={(name) => saveToLibrary({ type: 'template', name, content: serializeTemplate(makeTemplate(project, name)) })} />
      {pack.items.length === 0 ? <p className={styles.note}>Nothing here yet. Save a text style from the Inspector or a look from the Effects tab, or add files above.</p> : (
        <ul className={styles.list} aria-label="My library items">
          {pack.items.map((i) => (
            <li key={i.id} className={styles.row}>
              <span className={styles.rowText}><span className={styles.rowName}>{i.name}</span><span className={styles.meta}>{TYPE_WORDS[i.type][0]}</span></span>
              <button type="button" className={styles.icon} aria-label={`Remove ${i.name} from my library`} onClick={() => void removeFromLibrary(i.id)}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      {pack.items.length > 0 && (sharing ? <ShareForm onDone={() => setSharing(false)} /> : (
        <button type="button" className={styles.add} onClick={() => setSharing(true)}><FileDown size={13} /> Share my library as a pack…</button>
      ))}
    </section>
  );
}

const LICENCES = ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'OFL-1.1', 'MIT'];

function ShareForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [author, setAuthor] = useState('');
  const [licence, setLicence] = useState('CC0-1.0');
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  const ready = name.trim() && author.trim() && id && id !== 'my-library';
  return (
    <form className={styles.share} aria-label="Share my library as a pack" onSubmit={(e) => {
      e.preventDefault();
      if (!ready) { toast.info('Give the pack a name and an author'); return; }
      void exportPack('my-library', { id, name: name.trim(), author: author.trim(), licence, version: '1.0.0' }).then((r) => { if (r) onDone(); });
    }}>
      <label className={styles.field}><span>Pack name</span><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
      <label className={styles.field}><span>Author</span><input value={author} maxLength={80} onChange={(e) => setAuthor(e.target.value)} /></label>
      <label className={styles.field}><span>Licence</span>
        <select value={licence} onChange={(e) => setLicence(e.target.value)}>{LICENCES.map((l) => <option key={l}>{l}</option>)}</select>
      </label>
      <p className={styles.note}>Only share files you made or have the right to share under this licence.</p>
      <span className={styles.confirm}>
        <button type="submit" className={styles.primary} disabled={!ready}>Save .ffpack…</button>
        <button type="button" className={styles.ghost} onClick={onDone}>Cancel</button>
      </span>
    </form>
  );
}
