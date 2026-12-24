import { Blend, Clapperboard, Columns3, Film, FileUp, Flame, Play, Plus, Save, ScanLine, Sparkles, Sun, Tv, Type, Vibrate, Zap, ZoomIn } from 'lucide-react';
import { addFx, insertText, setEffects, setGrade } from '@core/commands';
import { isMedia, type FxType } from '@core/model';
import { FX_INFO } from '@core/motion';
import { SOUND_EFFECTS } from '@core/sfx';
import { STICKERS } from '@core/stickers';
import { addCaptionAtPlayhead, importSubtitleFile } from './captions';
import { addPackSound, addPackSticker, addSoundEffect, addSticker, packFileUrl, previewPackSound, previewSoundEffect } from './libraryItems';
import { addToLibrary, saveToLibrary, usePackItems, type PackItemOf } from '../state/packStore';
import { resolveSelfFont } from '../../shared/packs';
import { NameForm } from '../components/NameForm';
import type { FontId, TextSpec } from '@core/model';
import { LOOKS, TEXT_PRESETS, TRANSITIONS, fontFamilyCss, type TextPreset } from '@core/text';
import { useEditor, useProject } from '../state/editorStore';
import { toast } from '../state/toastStore';
import { applyTransition, clipIdsOf } from './timelineActions';
import styles from './LibraryPanels.module.css';

export const TRANSITION_DRAG_TYPE = 'application/x-frameforge-transition';

const newId = () => `clip_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;

/** Add a text preset at the playhead and select it so the inspector opens on it. */
export function addTextPreset(preset: TextPreset) {
  const { timeUs, dispatch, select } = useEditor.getState();
  const clipId = newId();
  if (dispatch(insertText(preset.spec, { at: timeUs, y: preset.y, clipId }))) select([clipId]);
}

/** Add a pack text style at the playhead. */
function addPackTextStyle(item: PackItemOf<'textStyle'>) {
  const spec: TextSpec = {
    content: item.sample ?? item.name,
    style: { ...item.style, font: resolveSelfFont(item.style.font, item.packId) as FontId },
    animIn: item.animIn ?? { type: 'fade', duration: 300_000 }, animOut: item.animOut ?? { type: 'fade', duration: 300_000 },
  };
  addTextPreset({ id: 'pack', label: item.name, description: '', y: 0, spec });
}

export function TextPanel() {
  const packStyles = usePackItems('textStyle');
  return (
    <div className={styles.panel}>
      <p className={styles.lead}>Click a style to add it at the playhead. Edit the words in the Inspector.</p>
      <div className={styles.grid} role="group" aria-label="Text styles">
        {TEXT_PRESETS.map((p) => {
          const s = p.spec.style;
          return (
            <button key={p.id} type="button" className={styles.card} onClick={() => addTextPreset(p)}
              aria-label={`Add ${p.label} text`} title={p.description}>
              <span className={styles.sample} style={{
                fontFamily: fontFamilyCss(s.font), fontWeight: s.weight, color: s.color,
                WebkitTextStroke: s.outlineWidth ? `${Math.min(2, s.outlineWidth / 4)}px ${s.outlineColor}` : undefined,
                background: s.box ? s.boxColor : undefined,
              }}>{p.id === 'caption' ? 'LOUD' : p.id === 'subtitle' ? 'Subtitle' : p.id === 'note' ? 'note' : p.id === 'typewriter' ? 'Once…' : 'Title'}</span>
              <span className={styles.name}>{p.label}</span>
            </button>
          );
        })}
      </div>
      {packStyles.length > 0 && (
        <>
          <h3 className={styles.heading}>From your packs</h3>
          <div className={styles.grid} role="group" aria-label="Pack text styles">
            {packStyles.map((t) => {
              const font = resolveSelfFont(t.style.font, t.packId) as FontId;
              return (
                <button key={`${t.packId}/${t.id}`} type="button" className={styles.card} onClick={() => addPackTextStyle(t)} aria-label={`Add ${t.name} text`} title={`${t.name} (${t.packName})`}>
                  <span className={styles.sample} style={{ fontFamily: fontFamilyCss(font), fontWeight: t.style.weight, color: t.style.color, WebkitTextStroke: t.style.outlineWidth ? `1px ${t.style.outlineColor}` : undefined }}>{(t.sample ?? t.name).slice(0, 10)}</span>
                  <span className={styles.name}>{t.name}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
      <h3 className={styles.heading}>Captions</h3>
      <p className={styles.lead}>Captions sit on their own track above the video, all in one style you can change at once.</p>
      <div className={styles.buttons}>
        <button type="button" className={styles.wide} onClick={() => void importSubtitleFile()}><FileUp size={14} /> Import .srt or .vtt</button>
        <button type="button" className={styles.wide} onClick={() => addCaptionAtPlayhead()}><Plus size={14} /> Add caption at playhead</button>
      </div>
    </div>
  );
}

export function StickersPanel() {
  const packStickers = usePackItems('sticker');
  const byPack = new Map<string, typeof packStickers>();
  for (const s of packStickers) byPack.set(s.packName, [...(byPack.get(s.packName) ?? []), s]);
  return (
    <div className={styles.panel}>
      <p className={styles.lead}>Click a sticker to add it at the playhead. Each one arrives with its own animation, which you can change on the Effects tab.</p>
      <div className={styles.stickerGrid} role="group" aria-label="Stickers">
        {STICKERS.map((s) => (
          <button key={s.id} type="button" className={styles.sticker} onClick={() => void addSticker(s.id)} aria-label={`Add ${s.label} sticker`} title={s.label}>
            <svg viewBox="-3 -3 106 106" aria-hidden>
              {s.layers.map((l, i) => <path key={i} d={l.d} fill={l.fill ?? 'none'} stroke={l.stroke} strokeWidth={l.width} strokeLinejoin="round" strokeLinecap="round" />)}
            </svg>
          </button>
        ))}
      </div>
      {[...byPack].map(([packName, items]) => (
        <div key={packName} className={styles.packGroup}>
          <h3 className={styles.heading}>{packName}</h3>
          <div className={styles.stickerGrid} role="group" aria-label={`${packName} stickers`}>
            {items.map((s) => (
              <button key={`${s.packId}/${s.id}`} type="button" className={styles.sticker} onClick={() => void addPackSticker(s)} aria-label={`Add ${s.name} sticker`} title={/\.json$/i.test(s.file) ? `${s.name} (animated)` : s.name}>
                {/\.json$/i.test(s.file)
                  ? <span className={styles.animated}><Film size={18} aria-hidden /><span>{s.name}</span></span>
                  : <img src={packFileUrl(s.packId, s.file)} alt="" draggable={false} />}
              </button>
            ))}
          </div>
        </div>
      ))}
      <button type="button" className={styles.wide} onClick={() => void addToLibrary('sticker')}><Plus size={14} /> Add your own sticker (PNG, WebP or Lottie)…</button>
    </div>
  );
}

export function AudioLibraryPanel() {
  const packSounds = usePackItems('sound');
  return (
    <div className={styles.panel}>
      <p className={styles.lead}>Sound effects made for FrameForge, free to use anywhere. Play to listen, add to place at the playhead.</p>
      <ul className={styles.sfxList} aria-label="Sound effects">
        {SOUND_EFFECTS.map((s) => (
          <li key={s.id} className={styles.sfx}>
            <button type="button" className={styles.sfxPlay} onClick={() => previewSoundEffect(s.id)} aria-label={`Play ${s.label}`}><Play size={13} /></button>
            <span className={styles.sfxText}><span className={styles.name}>{s.label}</span><span className={styles.sfxDesc}>{s.description}</span></span>
            <button type="button" className={styles.sfxAdd} onClick={() => void addSoundEffect(s.id)} aria-label={`Add ${s.label} sound`}><Plus size={14} /></button>
          </li>
        ))}
      </ul>
      {packSounds.length > 0 && (
        <>
          <h3 className={styles.heading}>From your packs</h3>
          <ul className={styles.sfxList} aria-label="Pack sounds">
            {packSounds.map((s) => (
              <li key={`${s.packId}/${s.id}`} className={styles.sfx}>
                <button type="button" className={styles.sfxPlay} onClick={() => previewPackSound(s.packId, s.file)} aria-label={`Play ${s.name}`}><Play size={13} /></button>
                <span className={styles.sfxText}><span className={styles.name}>{s.name}</span><span className={styles.sfxDesc}>{s.packName}</span></span>
                <button type="button" className={styles.sfxAdd} onClick={() => void addPackSound(s.path)} aria-label={`Add ${s.name} sound`}><Plus size={14} /></button>
              </li>
            ))}
          </ul>
        </>
      )}
      <button type="button" className={styles.wide} onClick={() => void addToLibrary('sound')}><Plus size={14} /> Add your own sound…</button>
      <p className={styles.lead}>Select an audio clip to clean up noise, change the voice, mark beats or remove silences in the Inspector.</p>
    </div>
  );
}

/** Small looping diagram of each transition (CSS only; reduced motion shows a still). */
export function TransitionsPanel() {
  return (
    <div className={styles.panel}>
      <p className={styles.lead}>Drag onto a cut between two clips, or click to apply to the selected cut.</p>
      <div className={styles.grid} role="group" aria-label="Transitions">
        {TRANSITIONS.map((t) => (
          <button key={t.type} type="button" className={styles.card} draggable title={t.description}
            aria-label={`Apply ${t.label} transition`}
            onDragStart={(e) => { e.dataTransfer.setData(TRANSITION_DRAG_TYPE, t.type); e.dataTransfer.effectAllowed = 'copy'; }}
            onClick={() => applyTransition(t.type)}>
            <span className={`${styles.demo} ${styles[`demo_${t.type}`]}`} aria-hidden><span className={styles.demoA} /><span className={styles.demoB} /></span>
            <span className={styles.name}>{t.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function EffectsPanel() {
  const project = useProject();
  const selection = useEditor((s) => s.selection);
  const dispatch = useEditor((s) => s.dispatch);
  const clips = project.tracks.flatMap((t) => t.clips).filter((c) => clipIdsOf(selection).includes(c.id) && isMedia(c));
  const target = clips.filter((c) => isMedia(c) && project.assets[c.assetId]?.kind !== 'audio');
  const addEffect = (type: FxType) => target.forEach((c) => dispatch(addFx(c.id, type)));
  const packLooks = usePackItems('look');
  const apply = (effects: (typeof LOOKS)[number]['effects'], grade?: Parameters<typeof setGrade>[1]) => {
    if (!target.length) { toast.info('Select a video or image clip on the timeline first'); return; }
    target.forEach((c) => { dispatch(setEffects(c.id, effects)); if (grade) dispatch(setGrade(c.id, grade)); });
  };
  const one = target.length === 1 && isMedia(target[0]!) ? target[0] : null;
  return (
    <div className={styles.panel}>
      <p className={styles.lead}>
        {target.length ? `Apply a look to ${target.length === 1 ? 'the selected clip' : `${target.length} clips`}. Fine-tune it in the Inspector.` : 'Select a video or image clip, then pick a look.'}
      </p>
      <div className={styles.grid} role="group" aria-label="Looks">
        {LOOKS.map((l) => (
          <button key={l.id} type="button" className={styles.card} onClick={() => apply(l.effects)} aria-label={`Apply ${l.label} look`}
            disabled={!target.length} title={target.length ? l.label : 'Select a video or image clip first'}>
            <span className={styles.swatch} style={{ filter: cssFilter(l.effects) }} aria-hidden />
            <span className={styles.name}>{l.label}</span>
          </button>
        ))}
      </div>
      {packLooks.length > 0 && <h3 className={styles.heading}>From your packs</h3>}
      {packLooks.length > 0 && (
        <div className={styles.grid} role="group" aria-label="Pack looks">
          {packLooks.map((l) => (
            <button key={`${l.packId}/${l.id}`} type="button" className={styles.card} onClick={() => apply(l.effects, l.grade)} aria-label={`Apply ${l.name} look`}
              disabled={!target.length} title={target.length ? `${l.name} (${l.packName})` : 'Select a video or image clip first'}>
              <span className={styles.swatch} style={{ filter: cssFilter(l.effects) }} aria-hidden />
              <span className={styles.name}>{l.name}</span>
            </button>
          ))}
        </div>
      )}
      <NameForm label="Save this clip's look" field="Look name" icon={<Save size={14} />} disabled={!one}
        title={one ? 'Saves its colour and effect settings (not its LUT) to My library' : 'Select one video or image clip'}
        onSave={(name) => { if (!one || !isMedia(one)) return; const g = one.grade; return saveToLibrary({ id: 'look', type: 'look', name, effects: one.effects, grade: { exposure: g.exposure, tint: g.tint, highlights: g.highlights, shadows: g.shadows, lift: g.lift, gamma: g.gamma, gain: g.gain } }); }} />
      <h3 className={styles.heading}>Effects</h3>
      <div className={styles.grid} role="group" aria-label="Effects">
        {FX_INFO.map((f) => (
          <button key={f.type} type="button" className={styles.card} disabled={!target.length} aria-label={`Add ${f.label} effect`}
            title={target.length ? f.description : 'Select a video or image clip first'} onClick={() => addEffect(f.type)}>
            <span className={styles.fxIcon} aria-hidden>{FX_ICONS[f.type]}</span>
            <span className={styles.name}>{f.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Approximation for the swatch only; the clip itself is rendered by the engine's shader. */
function cssFilter(e: (typeof LOOKS)[number]['effects']) {
  return `brightness(${1 + e.brightness * 0.3}) contrast(${1 + e.contrast}) saturate(${1 + e.saturation}) sepia(${Math.max(0, e.temperature) * 0.35}) hue-rotate(${Math.min(0, e.temperature) * -20}deg) blur(${e.blur * 2}px)`;
}

const FX_ICONS: Record<FxType, React.ReactNode> = {
  shake: <Vibrate size={20} />, zoomPulse: <ZoomIn size={20} />, flash: <Zap size={20} />, rgbSplit: <Columns3 size={20} />, glitch: <ScanLine size={20} />,
  vhs: <Tv size={20} />, grain: <Film size={20} />, lightLeak: <Flame size={20} />, flare: <Sun size={20} />, bars: <Clapperboard size={20} />,
};

export const PANEL_ICONS = { text: <Type size={18} />, transitions: <Blend size={18} />, effects: <Sparkles size={18} /> };
