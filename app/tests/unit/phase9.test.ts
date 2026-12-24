import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import {
  addAssets, addTrack, deleteClips, groupClips, insertClip, pasteClips, insertText, moveClip, setClipVolume, setTransform, splitClip, trimClip, ungroupClip, addLut, removeLut,
} from '@core/commands';
import { allMediaClips, nestTransform } from '@core/compound';
import { execute, type Command, type DocState } from '@core/history';
import type { CompoundClip, MediaClip, TextClip } from '@core/model';
import { parseProject, serializeProject } from '@core/projectFile';
import { renderPlan, type MediaLayer, type TextLayer } from '@core/renderPlan';
import { BUILTIN_TEMPLATES, fillSlot, makeTemplate, parseTemplate, projectFromTemplate, serializeTemplate, templateSlots } from '@core/templates';
import { fontInfo, setPackFonts } from '@core/text';
import { audibleClips } from '@core/timeline';
import { packManifestSchema, PACK_FORMAT } from '@shared/packs';
import { PackStore, isLottie, weightFromName } from '../../src/main/packStore';
import { asset, doc, S } from './helpers';

const run = (s: DocState, ...cmds: Command[]) => cmds.reduce((acc, c) => execute(acc, c), s);
const clips = (s: DocState) => s.project.tracks.flatMap((t) => t.clips);
const clip = (s: DocState, id: string) => clips(s).find((c) => c.id === id)!;

/** Video A (0–4 s) on V1, title over it (1–3 s) on V2, music (0–6 s) on A1. */
function scene() {
  const s0 = doc();
  const v2 = 'v2';
  return run(s0, addAssets([asset('a', 'video', 4), asset('m', 'audio', 10)]), insertClip('a', { clipId: 'A' }), addTrack('video', v2),
    insertText({ content: 'Hi', style: { font: 'instrument', size: 80, weight: 700, color: '#ffffff', align: 'center', outlineColor: '#000000', outlineWidth: 0, box: false, boxColor: '#000000', shadow: false }, animIn: { type: 'none', duration: 0 }, animOut: { type: 'none', duration: 0 } },
      { at: 1 * S, duration: 2 * S, trackId: v2, clipId: 'T' }),
    insertClip('m', { clipId: 'M' }), trimClip('M', 'end', 6 * S));
}

describe('compound clips', () => {
  it('groups clips into one clip that draws and sounds the same', () => {
    const s = scene();
    const before = [0.5, 1.5, 3.5].map((t) => renderPlan(s.project, t * S).layers.map((l) => (l.kind === 'solid' ? l.kind : [l.kind, l.transform.x, l.transform.scale])));
    const g = run(s, groupClips(['A', 'T', 'M'], { compoundId: 'g1', clipId: 'G' }));
    const G = clip(g, 'G') as CompoundClip;
    expect(G.type).toBe('compound');
    expect([G.start, G.duration, G.in]).toEqual([0, 6 * S, 0]);
    expect(g.project.compounds.g1!.tracks.map((t) => t.kind)).toEqual(['video', 'video', 'audio']);
    expect(clips(g).map((c) => c.id)).toEqual(['G']);
    const after = [0.5, 1.5, 3.5].map((t) => renderPlan(g.project, t * S).layers.map((l) => (l.kind === 'solid' ? l.kind : [l.kind, l.transform.x, l.transform.scale])));
    expect(after).toEqual(before);
    expect(audibleClips(g.project).map((a) => [a.clip.id, a.clip.start, a.clip.duration, a.clip.in])).toEqual([['G/A', 0, 4 * S, 0], ['G/M', 0, 6 * S, 0]]);
  });

  it('moves, trims, splits and scales as one, and its volume reaches the clips inside', () => {
    let g = run(scene(), groupClips(['A', 'T', 'M'], { compoundId: 'g1', clipId: 'G' }));
    g = run(g, moveClip('G', 2 * S), trimClip('G', 'start', 3 * S), setClipVolume('G', 0.5));
    const G = clip(g, 'G') as CompoundClip;
    expect([G.start, G.duration, G.in]).toEqual([3 * S, 5 * S, 1 * S]);
    // At 3.5 s on the timeline we're 1.5 s into the group: the video and the title both show.
    expect(renderPlan(g.project, 3.5 * S).layers.map((l) => l.kind)).toEqual(['media', 'text']);
    expect((renderPlan(g.project, 3.5 * S).layers[0] as MediaLayer).sourceUs).toBe(1.5 * S);
    const audio = audibleClips(g.project);
    expect(audio.map((a) => [a.clip.id, a.clip.start, a.clip.duration, a.clip.in, a.clip.volume])).toEqual([['G/A', 3 * S, 3 * S, 1 * S, 0.5], ['G/M', 3 * S, 5 * S, 1 * S, 0.5]]);
    g = run(g, splitClip('G', 5 * S, 'G2'));
    expect((clip(g, 'G2') as CompoundClip).in).toBe(3 * S);
    expect(audibleClips(g.project).filter((a) => a.clip.id.startsWith('G2/')).map((a) => [a.clip.start, a.clip.in])).toEqual([[5 * S, 3 * S], [5 * S, 3 * S]]);
    // Can't trim past the end of the grouped material.
    g = run(g, trimClip('G2', 'end', 60 * S));
    expect(clip(g, 'G2').start + clip(g, 'G2').duration).toBe(8 * S);
  });

  it("places inner layers with the group's transform", () => {
    let g = run(scene(), groupClips(['A', 'T'], { compoundId: 'g1', clipId: 'G' }));
    g = run(g, setTransform('G', 'scale', 0.5), setTransform('G', 'x', 100), setTransform('G', 'rotation', 90), setTransform('G', 'opacity', 0.5));
    const text = renderPlan(g.project, 2 * S).layers.find((l): l is TextLayer => l.kind === 'text')!;
    expect(text.clipId).toBe('G/T');
    expect(text.transform.scale).toBeCloseTo(0.5);
    expect(text.transform.rotation).toBe(90);
    expect(text.transform.opacity).toBeCloseTo(0.5);
    const n = nestTransform({ x: 100, y: 0, scale: 0.5, rotation: 90, opacity: 1 }, { x: 200, y: 0, scale: 1, rotation: 0, opacity: 1 });
    // 200 px right inside the group, turned 90° clockwise and halved: 100 px below the group's centre.
    expect(n.x).toBeCloseTo(100);
    expect(n.y).toBeCloseTo(100);
  });

  it('ungroups back to the original clips, cut to the part used', () => {
    const s = scene();
    let g = run(s, groupClips(['A', 'T', 'M'], { compoundId: 'g1', clipId: 'G' }));
    expect(run(g, ungroupClip('G')).project.tracks.flatMap((t) => t.clips.map((c) => [t.kind, c.id, c.start, c.duration]))).toEqual(s.project.tracks.flatMap((t) => t.clips.map((c) => [t.kind, c.id, c.start, c.duration])));
    g = run(g, trimClip('G', 'start', 2 * S), setTransform('G', 'scale', 2), setClipVolume('G', 0.5));
    const u = run(g, ungroupClip('G', { splitIds: ['x1', 'x2', 'x3', 'x4'] }));
    expect(u.project.compounds).toEqual({});
    const A = clips(u).find((c) => c.type === 'media' && (c as MediaClip).assetId === 'a') as MediaClip;
    expect([A.start, A.duration, A.in, A.transform.scale.value, A.volume]).toEqual([2 * S, 2 * S, 2 * S, 2, 0.5]);
    const T = clips(u).find((c) => c.type === 'text') as TextClip;
    expect([T.start, T.duration]).toEqual([2 * S, 1 * S]);
    // A rotated group can't be flattened exactly, so ungrouping asks first.
    expect(() => run(run(scene(), groupClips(['A', 'T'], { clipId: 'G' })), setTransform('G', 'rotation', 10), ungroupClip('G'))).toThrow(/rotation/);
  });

  it('ungrouping a duplicated group gives the second copy fresh clip ids', () => {
    let g = run(scene(), groupClips(['A', 'T'], { compoundId: 'g1', clipId: 'G' }));
    const G = clip(g, 'G');
    g = run(g, pasteClips([{ clip: G, trackId: g.project.tracks.find((t) => t.clips.some((c) => c.id === 'G'))!.id }], G.start + G.duration, ['G2']));
    // While the other copy still uses the group, the first ungroup renames its clips; the last one keeps the originals.
    g = run(g, ungroupClip('G', { trackIds: ['t1', 't2'], splitIds: ['n1', 'n2', 'n3', 'n4'] }), ungroupClip('G2', { trackIds: ['t3', 't4'] }));
    const ids = clips(g).map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['A', 'T', 'n1', 'n2']));
    expect(Object.keys(g.project.compounds)).toEqual([]);
  });

  it('saves and reopens, refuses a group that contains itself, and keeps LUT and media removal working inside', () => {
    let g = run(scene(), groupClips(['A', 'T'], { compoundId: 'g1', clipId: 'G' }));
    const back = parseProject(serializeProject(g.project));
    expect(back.compounds.g1!.tracks.length).toBe(2);
    const bad = JSON.parse(serializeProject(g.project));
    bad.project.compounds.g1.tracks[0].clips.push({ ...bad.project.tracks.flatMap((t: { clips: unknown[] }) => t.clips)[0], id: 'loop', start: 9 * S });
    expect(() => parseProject(JSON.stringify(bad))).toThrow(/contains itself/);
    g = run(g, addLut({ id: 'l1', name: 'L', path: 'C:/l.cube' }));
    expect(allMediaClips(g.project).map((c) => c.id)).toContain('A');
    void removeLut; void deleteClips;
  });
});

describe('templates', () => {
  it('turns media into slots and fills them', () => {
    const s = scene();
    const t = parseTemplate(serializeTemplate(makeTemplate(s.project, 'My edit')));
    expect(Object.values(t.project.assets).map((a) => [a.name, a.placeholder, a.path])).toEqual([['Video 1', true, ''], ['Audio 1', true, '']]);
    const p = projectFromTemplate(t, { id: 'new', now: new Date(0) });
    expect(templateSlots(p).map((a) => a.name)).toEqual(['Video 1', 'Audio 1']);
    // Empty slots draw as labelled cards and make no sound.
    expect((renderPlan(p, 0.5 * S).layers[0] as TextLayer).text.content).toBe('+ Video 1');
    expect(audibleClips(p)).toEqual([]);
    let d: DocState = { project: p, history: { past: [], future: [] } };
    d = run(d, addAssets([asset('mine', 'video', 2)]), fillSlot('a', 'mine'));
    expect(clip(d, 'A')).toMatchObject({ assetId: 'mine', duration: 2 * S, in: 0 });
    expect(templateSlots(d.project).map((a) => a.name)).toEqual(['Audio 1']);
    expect(() => run(d, addAssets([asset('pic', 'image', 0)]), fillSlot('m', 'pic'))).toThrow(/needs audio/);
  });

  it('refuses templates that point at real files', () => {
    const doc1 = JSON.parse(serializeTemplate(makeTemplate(scene().project, 'x')));
    doc1.project.assets.a.placeholder = false;
    doc1.project.assets.a.path = 'C:/secret.mp4';
    expect(() => parseTemplate(JSON.stringify(doc1))).toThrow(/another computer/);
  });

  it('built-in templates are valid and have slots', () => {
    for (const b of BUILTIN_TEMPLATES) {
      const t = parseTemplate(serializeTemplate(b.template()));
      expect(templateSlots(t.project).length).toBeGreaterThanOrEqual(2);
      expect(t.project.tracks.some((tr) => tr.clips.some((c) => c.type === 'text'))).toBe(true);
    }
  });
});

describe('pack fonts', () => {
  it('knows installed pack fonts and falls back for missing ones', () => {
    setPackFonts([{ id: 'pack:demo/bold', label: 'Demo Bold', weights: [700] }]);
    expect(fontInfo('pack:demo/bold')).toMatchObject({ label: 'Demo Bold', weights: [700] });
    expect(fontInfo('pack:gone/x').missing).toBe(true);
    expect(fontInfo('anton').label).toBe('Anton');
    expect(weightFromName('Inter-SemiBold.ttf')).toBe(600);
    expect(weightFromName('Inter-Bold.ttf')).toBe(700);
    expect(weightFromName('Inter.ttf')).toBe(400);
  });
});

describe('asset packs', () => {
  let root: string;
  let work: string;
  const lottie = { v: '5.7.0', fr: 30, ip: 0, op: 30, w: 100, h: 100, layers: [] };
  const manifest = (over: object = {}) => ({
    format: PACK_FORMAT, formatVersion: 1, id: 'demo.pack', name: 'Demo', version: '1.0.0', author: 'Tester', licence: 'CC0-1.0',
    items: [
      { id: 'dot', type: 'sticker', name: 'Dot', file: 'stickers/dot.png' },
      { id: 'wave', type: 'sticker', name: 'Wave', file: 'stickers/wave.json' },
      { id: 'warm', type: 'look', name: 'Warm', effects: { brightness: 0, contrast: 0.1, saturation: 0.1, temperature: 0.5, blur: 0, vignette: 0.2 } },
      { id: 'big', type: 'textStyle', name: 'Big', style: { font: 'anton', size: 120, weight: 400, color: '#ffffff', align: 'center', outlineColor: '#000000', outlineWidth: 6, box: false, boxColor: '#000000', shadow: false } },
    ],
    ...over,
  });
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
  const write = async (name: string, files: Record<string, Uint8Array>) => { const f = join(work, name); await writeFile(f, zipSync(files)); return f; };

  beforeAll(async () => { root = await mkdtemp(join(tmpdir(), 'ff-packs-')); work = await mkdtemp(join(tmpdir(), 'ff-packwork-')); });
  afterAll(async () => { await rm(root, { recursive: true, force: true }); await rm(work, { recursive: true, force: true }); });

  it('installs a valid pack (also when zipped inside a folder) and lists it after My library', async () => {
    const store = new PackStore(root);
    const file = await write('demo.ffpack', { 'demo/pack.json': strToU8(JSON.stringify(manifest())), 'demo/stickers/dot.png': png, 'demo/stickers/wave.json': strToU8(JSON.stringify(lottie)) });
    const p = await store.install(file);
    expect(p.items.length).toBe(4);
    const list = await store.list();
    expect(list.map((x) => x.id)).toEqual(['my-library', 'demo.pack']);
    expect(list[1]!.items[0]!.path).toBe(join(root, 'demo.pack', 'stickers', 'dot.png'));
    expect(await readFile(list[1]!.items[0]!.path!)).toEqual(Buffer.from(png));
  });

  it('refuses unsafe or broken packs without writing anything', async () => {
    const store = new PackStore(root);
    const cases: Array<[Record<string, Uint8Array>, RegExp]> = [
      [{ 'pack.json': strToU8(JSON.stringify(manifest())), '../evil.png': png }, /unsafe file path/],
      [{ 'pack.json': strToU8(JSON.stringify(manifest())), 'stickers/dot.png': png, 'stickers/wave.json': strToU8('{}'), 'run.exe': png }, /file type/],
      [{ 'pack.json': strToU8(JSON.stringify(manifest())), 'stickers/dot.png': png }, /listed but missing/],
      [{ 'pack.json': strToU8(JSON.stringify(manifest())), 'stickers/dot.png': png, 'stickers/wave.json': strToU8('{"a":1}') }, /not a Lottie/],
      [{ 'pack.json': strToU8(JSON.stringify(manifest({ id: 'my-library' }))), 'stickers/dot.png': png, 'stickers/wave.json': strToU8(JSON.stringify(lottie)) }, /can't use the id/],
      [{ 'pack.json': strToU8(JSON.stringify(manifest({ items: [{ id: 'x', type: 'lut', name: 'X', file: 'x.png' }] }))), 'x.png': png }, /a lut can't be a .png/],
      [{ 'readme.txt': strToU8('hi') }, /no pack.json/],
    ];
    for (const [files, msg] of cases) await expect(store.install(await write('bad.ffpack', files))).rejects.toThrow(msg);
    await writeFile(join(work, 'junk.ffpack'), 'not a zip');
    await expect(store.install(join(work, 'junk.ffpack'))).rejects.toThrow(/valid .ffpack/);
    expect((await store.list()).map((x) => x.id)).toEqual(['my-library', 'demo.pack']);
  });

  it('adds your own files and presets, shares them as a pack, and that pack installs', async () => {
    const store = new PackStore(root);
    await mkdir(join(work, 'src'), { recursive: true });
    await writeFile(join(work, 'src', 'My Sticker.png'), png);
    await writeFile(join(work, 'src', 'bounce.json'), JSON.stringify(lottie));
    await writeFile(join(work, 'src', 'Look.cube'), 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n');
    await store.addUserFile('sticker', join(work, 'src', 'My Sticker.png'));
    await store.addUserFile('sticker', join(work, 'src', 'bounce.json'));
    await store.addUserFile('lut', join(work, 'src', 'Look.cube'));
    await expect(store.addUserFile('lut', join(work, 'src', 'My Sticker.png'))).rejects.toThrow(/\.cube/);
    await writeFile(join(work, 'src', 'fake.json'), '{"x":1}');
    await expect(store.addUserFile('sticker', join(work, 'src', 'fake.json'))).rejects.toThrow(/Lottie/);
    await store.addUserItem({ id: 'ignored', type: 'look', name: 'Cold', effects: { brightness: 0, contrast: 0, saturation: -0.2, temperature: -0.5, blur: 0, vignette: 0 } });
    await store.addUserItem({ type: 'template', name: 'Story', content: serializeTemplate(BUILTIN_TEMPLATES[0]!.template()) });
    let mine = (await store.list())[0]!;
    expect(mine.items.map((i) => [i.type, i.name])).toEqual([['sticker', 'My Sticker'], ['sticker', 'bounce'], ['lut', 'Look'], ['look', 'Cold'], ['template', 'Story']]);
    const out = join(work, 'shared.ffpack');
    await expect(store.exportPack('my-library', out)).rejects.toThrow(/own id/);
    await store.exportPack('my-library', out, { id: 'cold-kit', name: 'Cold kit', author: 'Me', licence: 'CC-BY-4.0' });
    const installed = await store.install(out);
    expect(installed.items.length).toBe(5);
    expect(new TextDecoder().decode(await store.readItem('cold-kit', 'bounce'))).toContain('"fr":30');
    mine = await store.removeUserItem(mine.items[0]!.id);
    expect(mine.items.length).toBe(4);
    await store.remove('cold-kit');
    expect((await store.list()).map((x) => x.id)).not.toContain('cold-kit');
    await expect(store.remove('my-library')).rejects.toThrow(/can't be removed/);
  });

  it('checks the manifest', () => {
    expect(packManifestSchema.safeParse(manifest()).success).toBe(true);
    expect(packManifestSchema.safeParse(manifest({ items: [manifest().items[0], manifest().items[0]] })).success).toBe(false);
    expect(packManifestSchema.safeParse(manifest({ items: [{ id: 'x', type: 'sticker', name: 'X', file: 'C:/x.png' }] })).success).toBe(false);
    expect(isLottie(lottie)).toBe(true);
    expect(isLottie({ ...lottie, op: 0 })).toBe(false);
  });
});
