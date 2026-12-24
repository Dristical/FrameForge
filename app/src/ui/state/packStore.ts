/** Installed asset packs (and the user's own library), with their fonts registered for drawing text. */
import { create } from 'zustand';
import { setPackFonts, packFontFamily, packFontList, type FontInfo } from '@core/text';
import type { FontId } from '@core/model';
import type { InstalledPack, PackItem, UserFileKind } from '../../shared/packs';
import type { PackExportMeta, UserLibraryItem } from '../../shared/ipc';
import { fontsChanged } from '../../engine/textRenderer';
import { toast } from './toastStore';

interface PackState {
  packs: InstalledPack[];
  loaded: boolean;
  /** Bumped when pack fonts change, so font lists re-read. */
  fontsVersion: number;
}

export const usePacks = create<PackState>(() => ({ packs: [], loaded: false, fontsVersion: 0 }));

export type PackItemOf<T extends PackItem['type']> = Extract<PackItem, { type: T }> & { path?: string; packId: string; packName: string };

/** Every item of one type across installed packs (user library first). */
export function itemsOf<T extends PackItem['type']>(packs: InstalledPack[], type: T): Array<PackItemOf<T>> {
  return packs.flatMap((p) => p.items.filter((i) => i.type === type).map((i) => ({ ...(i as Extract<PackItem, { type: T }>), packId: p.id, packName: p.name })));
}

export const usePackItems = <T extends PackItem['type']>(type: T) => {
  const packs = usePacks((s) => s.packs);
  return itemsOf(packs, type);
};

export function usePackFonts(): Array<[FontId, FontInfo]> {
  usePacks((s) => s.fontsVersion);
  return packFontList();
}

const loadedFaces = new Map<string, FontFace>();

async function registerFonts(packs: InstalledPack[]) {
  const fonts = itemsOf(packs, 'font');
  const wanted = new Set<string>();
  for (const f of fonts) {
    const id = `pack:${f.packId}/${f.id}` as FontId;
    const key = `${id}@${f.path}`;
    wanted.add(key);
    if (loadedFaces.has(key)) continue;
    const bytes = await window.frameforge.readPackItem(f.packId, f.id);
    if (!bytes.ok) { console.warn('[packs] font', f.id, bytes.error.message); continue; }
    try {
      const face = new FontFace(packFontFamily(id), bytes.value.slice().buffer, { weight: String(f.weight ?? 400) });
      await face.load();
      document.fonts.add(face);
      loadedFaces.set(key, face);
    } catch (err) {
      console.warn('[packs] font failed', f.id, err);
    }
  }
  for (const [key, face] of loadedFaces) if (!wanted.has(key)) { document.fonts.delete(face); loadedFaces.delete(key); }
  setPackFonts(fonts.filter((f) => [...loadedFaces.keys()].some((k) => k.startsWith(`pack:${f.packId}/${f.id}@`)))
    .map((f) => ({ id: `pack:${f.packId}/${f.id}` as FontId, label: f.name, weights: [f.weight ?? 400] })));
  fontsChanged();
}

let ready: Promise<void> = Promise.resolve();
/** Resolves once installed packs (and their fonts) are loaded; export waits for this. */
export const packsReady = () => ready.catch(() => undefined);

export function loadPacks(): Promise<void> {
  ready = (async () => {
    const r = await window.frameforge.packs();
    if (!r.ok) { toast.error(`Couldn't read your asset packs: ${r.error.message}`); usePacks.setState({ loaded: true }); return; }
    await registerFonts(r.value);
    usePacks.setState((s) => ({ packs: r.value, loaded: true, fontsVersion: s.fontsVersion + 1 }));
  })();
  return ready;
}

async function after<T>(p: Promise<{ ok: true; value: T } | { ok: false; error: { message: string } }>, done?: (v: T) => string | null): Promise<T | null> {
  const r = await p;
  if (!r.ok) { toast.error(r.error.message); return null; }
  await loadPacks();
  const msg = done?.(r.value);
  if (msg) toast.success(msg);
  return r.value;
}

export const installPack = () => after(window.frameforge.installPack(), (p) => (p ? `Installed "${p.name}" (${p.items.length} items)` : null));
export const removePack = (id: string, name: string) => after(window.frameforge.removePack(id), () => `Removed "${name}"`);
export const addToLibrary = (kind: UserFileKind) => after(window.frameforge.addToLibrary(kind), (p) => (p ? 'Added to My library' : null));
export const saveToLibrary = (item: UserLibraryItem) => after(window.frameforge.saveToLibrary(item), () => `Saved "${item.name}" to My library`);
export const removeFromLibrary = (itemId: string) => after(window.frameforge.removeFromLibrary(itemId), () => 'Removed from My library');
export const exportPack = (id: string, meta: PackExportMeta) => after(window.frameforge.exportPack(id, meta), (path) => (path ? `Saved ${path.split(/[\\/]/).pop()}` : null));
