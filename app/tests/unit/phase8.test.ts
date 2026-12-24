import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { groupWords, tidyWords, wordCount, type Word } from '@core/autoCaptions';
import {
  addAssets, addAutoCaptions, addTranslatedTrack, applyReframe, applyTrackedPath, insertClip, insertText, setCaptionStyle, setClipTiming,
  setEnhance, setRemoveBg, setReverse, setStabilize, splitClip, syncClips, trimClip, updateText,
} from '@core/commands';
import { CommandError, execute, type Command, type DocState } from '@core/history';
import { clipProcessKey, type MediaClip, type TextClip } from '@core/model';
import { parseProject, serializeProject } from '@core/projectFile';
import { cameraPath, reframeKeyframes } from '@core/reframe';
import { activeWordIndex, renderPlan, type MediaLayer, type TextLayer } from '@core/renderPlan';
import { findOffset, SYNC_RATE } from '@core/sync';
import { trackPatch } from '@core/track';
import { audioFilterChain, ENHANCE_FILTER } from '@shared/audioFilters';
import { processKey, treatmentSlot } from '@shared/ipc';
import { MODELS, modelById } from '@shared/models';
import { ModelStore } from '../../src/main/modelStore';
import { filterPath, parseWhisperJson } from '../../src/main/whisper';
import { asset, doc, S } from './helpers';

const run = (s: DocState, ...cmds: Command[]) => cmds.reduce((acc, c) => execute(acc, c), s);
const clips = (s: DocState) => s.project.tracks.flatMap((t) => t.clips);
const clip = (s: DocState, id: string) => clips(s).find((c) => c.id === id)!;
const ms = (n: number) => n * 1000;
const w = (text: string, a: number, b: number): Word => ({ text, start: ms(a), end: ms(b) });

describe('auto captions: grouping words', () => {
  it('merges stray punctuation and keeps times increasing', () => {
    expect(tidyWords([w(' Hello', 0, 300), w(',', 300, 320), w('there ', 250, 600), w('', 600, 700)]))
      .toEqual([w('Hello,', 0, 320), w('there', 320, 600)]);
  });
  it('breaks at sentence ends, pauses and the length limit', () => {
    const words = [w('Welcome', 0, 400), w('to', 400, 500), w('FrameForge.', 500, 1100), w('It', 1200, 1300), w('runs', 1300, 1600),
      w('locally', 1600, 2100), w('later', 3200, 3600)];
    const cues = groupWords(words, 'line');
    expect(cues.map((c) => c.text)).toEqual(['Welcome to FrameForge.', 'It runs locally', 'later']);
    // Each caption holds until the next starts (up to 400 ms), and keeps its words.
    expect(cues[0]!.end).toBe(ms(1200));
    expect(cues[1]!.end).toBe(ms(2500));
    expect(cues[1]!.words.map((x) => x.text)).toEqual(['It', 'runs', 'locally']);
    expect(groupWords(words, 'single')).toHaveLength(7);
    expect(groupWords(words, 'short').map((c) => c.text)[0]).toBe('Welcome to FrameForge.');
  });
  it('counts words like the renderer does', () => {
    expect(wordCount('  two\nwords ')).toBe(2);
  });
});

describe('whisper output', () => {
  it('parses JSON lines into source-time words and skips non-speech', () => {
    const text = '{"start":0,"end":420,"text":" Welcome","language":"en"}\n{"start":420,"end":900,"text":" [MUSIC]"}\n{"start":900,"end":1500,"text":" home."}\n{"start":1500';
    expect(parseWhisperJson(text, 2 * S)).toEqual([
      { text: 'Welcome', start: 2 * S, end: 2.42 * S },
      { text: 'home.', start: 2.9 * S, end: 3.5 * S },
    ]);
  });
  it('quotes Windows paths for filter options', () => {
    expect(filterPath('C:\\Users\\a b\\m.bin')).toBe("'C\\:/Users/a b/m.bin'");
  });
});

describe('auto caption commands', () => {
  const cues = groupWords([w('Hello', 1000, 1400), w('big', 1400, 1700), w('world.', 1700, 2300), w('Next one', 3000, 3600)], 'line');
  const base = () => run(doc(), addAutoCaptions(cues, { newTrackId: 'cap', ids: ['c1', 'c2'], highlight: '#ffd400' }));

  it('creates a caption track whose clips keep clip-relative word times', () => {
    const s = base();
    const track = s.project.tracks.find((t) => t.id === 'cap')!;
    expect(track.name).toBe('Auto captions');
    expect(track.caption?.highlight).toBe('#ffd400');
    const c1 = clip(s, 'c1') as TextClip;
    expect(c1.text.content).toBe('Hello big world.');
    expect(c1.start).toBe(S);
    expect(c1.text.words![0]).toEqual({ start: 0, end: ms(400) });
    // A word holding two tokens is split so every whitespace-separated token has a time.
    const c2 = clip(s, 'c2') as TextClip;
    expect(c2.text.content).toBe('Next one');
    expect(c2.text.words).toHaveLength(2);
    expect(c2.text.words![1]!.start).toBe(ms(300));
  });

  it('highlights the word being spoken in the render plan', () => {
    const s = base();
    const at = (t: number) => renderPlan(s.project, t).layers.find((l): l is TextLayer => l.kind === 'text')!;
    expect(at(1.1 * S).highlight).toEqual({ word: 0, color: '#ffd400' });
    expect(at(1.5 * S).highlight?.word).toBe(1);
    expect(at(2.2 * S).highlight?.word).toBe(2);
    const off = run(s, setCaptionStyle('cap', { highlight: null }));
    expect(renderPlan(off.project, 1.5 * S).layers.find((l): l is TextLayer => l.kind === 'text')!.highlight).toBeUndefined();
    expect(activeWordIndex([{ start: 0, end: 100 }], 1_000_000)).toBe(-1);
    expect(activeWordIndex([{ start: 50, end: 100 }], 10)).toBe(-1);
  });

  it('keeps word times valid through edits', () => {
    let s = base();
    // Same number of words: kept. Different number: dropped.
    s = run(s, updateText('c1', { content: 'Hello BIG world.' }));
    expect((clip(s, 'c1') as TextClip).text.words).toHaveLength(3);
    s = run(s, updateText('c1', { content: 'Hello world' }));
    expect((clip(s, 'c1') as TextClip).text.words).toBeUndefined();
    // Moving the start shifts words so they stay on the same moments.
    let t = run(base(), setClipTiming('c1', 1.1 * S, 2.6 * S));
    expect((clip(t, 'c1') as TextClip).text.words![1]!.start).toBe(ms(300));
    t = run(base(), trimClip('c1', 'start', 1.4 * S));
    expect((clip(t, 'c1') as TextClip).text.words![1]!.start).toBe(0);
  });

  it('splits a timed caption between its words', () => {
    const s = run(base(), splitClip('c1', 1.5 * S, 'c1b'));
    const l = clip(s, 'c1') as TextClip, r = clip(s, 'c1b') as TextClip;
    expect(l.text.content).toBe('Hello big');
    expect(r.text.content).toBe('world.');
    expect(r.text.words).toEqual([{ start: ms(200), end: ms(800) }]);
  });

  it('adds a translated copy of a caption track', () => {
    const s = run(base(), addTranslatedTrack('cap', ['Hola gran mundo.', 'Siguiente'], { newTrackId: 'es', ids: ['e1', 'e2'], name: 'Captions (Spanish)' }));
    const es = s.project.tracks.find((t) => t.id === 'es')!;
    expect(es.name).toBe('Captions (Spanish)');
    expect(es.caption?.highlight).toBeNull();
    expect((clip(s, 'e1') as TextClip).text.content).toBe('Hola gran mundo.');
    expect(clip(s, 'e1').start).toBe(clip(s, 'c1').start);
    expect((clip(s, 'e1') as TextClip).text.words).toBeUndefined();
    expect(() => run(base(), addTranslatedTrack('cap', ['only one']))).toThrow(CommandError);
  });

  it('round-trips through the project file', () => {
    const s = base();
    const back = parseProject(serializeProject(s.project));
    expect((back.tracks.find((t) => t.id === 'cap')!.clips[0] as TextClip).text.words).toHaveLength(3);
    expect(back.tracks.find((t) => t.id === 'cap')!.caption?.highlight).toBe('#ffd400');
  });
});

describe('video processing and voice enhance', () => {
  const base = () => run(doc(), addAssets([asset('v', 'video', 10), asset('i', 'image', 0), asset('m', 'audio', 10)]),
    insertClip('v', { clipId: 'V' }), insertClip('i', { clipId: 'I' }), insertClip('m', { clipId: 'M' }));

  it('names prepared files by settings', () => {
    expect(clipProcessKey({ stabilize: 0.5, removeBg: true })).toBe('s5m');
    expect(clipProcessKey({ stabilize: 0, removeBg: false })).toBe('');
    expect(clipProcessKey({ stabilize: 0.5, removeBg: true, reverse: true })).toBe('');
    expect(processKey({ stabilize: 0.04, removeBg: false })).toBe('s1');
  });

  it('stabilise / remove background put a process key on the layer', () => {
    let s = run(base(), setStabilize('V', 0.47), setRemoveBg('V', true));
    expect((clip(s, 'V') as MediaClip).stabilize).toBe(0.5);
    const layer = renderPlan(s.project, 0.5 * S).layers.find((l): l is MediaLayer => l.kind === 'media')!;
    expect(layer.process).toBe('s5m');
    expect(() => run(s, setReverse('V', true))).toThrow(CommandError);
    expect(() => run(s, setStabilize('I', 0.5))).toThrow(CommandError);
    s = run(s, setStabilize('V', 0), setRemoveBg('V', false), setReverse('V', true));
    expect(() => run(s, setRemoveBg('V', true))).toThrow(CommandError);
  });

  it('enhance changes the prepared audio and its filter chain', () => {
    const s = run(base(), setEnhance('M', true));
    expect((clip(s, 'M') as MediaClip).enhance).toBe(true);
    const t = { speed: 1, reverse: false, denoise: 0, voice: 'none' as const, enhance: true };
    expect(treatmentSlot(t)).toBe('100e');
    expect(audioFilterChain(t)).toBe(ENHANCE_FILTER);
    expect(() => run(base(), setEnhance('I', true))).toThrow(CommandError);
  });

  it('older projects open with processing off', () => {
    const p = JSON.parse(serializeProject(base().project));
    p.version = 5;
    for (const tr of p.project.tracks) for (const c of tr.clips) { delete c.stabilize; delete c.removeBg; delete c.enhance; }
    const back = parseProject(JSON.stringify(p));
    const v = back.tracks.flatMap((x) => x.clips).find((c) => c.id === 'V') as MediaClip;
    expect([v.stabilize, v.removeBg, v.enhance]).toEqual([0, false, false]);
  });
});

describe('smart reframe', () => {
  it('follows the subject smoothly, ignoring small wobble and holding through misses', () => {
    const wobble = cameraPath([0, 0.2, 0.4, 0.6].map((t, i) => ({ t, x: 0.3 + (i % 2) * 0.02, y: 0.5 })));
    expect(wobble.every((p) => Math.abs(p.cx - 0.3) < 1e-9)).toBe(true);   // inside the dead zone: camera stays
    const samples = [0, 0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4].map((t, i) => ({ t, x: i < 3 ? 0.3 : i === 5 ? null : 0.7, y: 0.5 }));
    const path = cameraPath(samples);
    expect(path).toHaveLength(8);
    // Eases from one spot to the other without trailing: moving already before the jump, nearly there after.
    for (let i = 1; i < 8; i++) expect(path[i]!.cx).toBeGreaterThanOrEqual(path[i - 1]!.cx);
    expect(path[0]!.cx).toBeLessThan(0.42);
    expect(path[2]!.cx).toBeGreaterThan(0.35);
    expect(path[7]!.cx).toBeGreaterThan(0.62);
    expect(path[7]!.cx).toBeLessThanOrEqual(0.7);
    expect(cameraPath([{ t: 0, x: null, y: null }])).toEqual([]);
  });

  it('turns the path into fill-scale keyframes clamped to the frame', () => {
    // 16:9 source on a 9:16 canvas: fills by height, can pan horizontally.
    const r = reframeKeyframes([{ t: 0, cx: 0, cy: 0.5 }, { t: 1, cx: 0.5, cy: 0.5 }, { t: 2, cx: 1, cy: 0.5 }], 1920, 1080, 1080, 1920, 0, 400_000);
    expect(r.scale).toBeCloseTo((1920 / 1080) / (1080 / 1920), 5);
    const maxX = (1920 * (1920 / 1080) - 1080) / 2;
    expect(r.x.map((k) => k.value)).toEqual([Math.round(maxX), 0, -Math.round(maxX)]);
    expect(r.y.every((k) => k.value === 0)).toBe(true);
  });

  it('applies as an undoable command', () => {
    let s = run(doc(), addAssets([asset('v', 'video', 10)]), insertClip('v', { clipId: 'V' }));
    s = run(s, applyReframe('V', { scale: 3.16, x: [{ t: 0, value: 200, easing: 'easeInOut' }, { t: S, value: -100, easing: 'easeInOut' }], y: [{ t: 0, value: 0, easing: 'easeInOut' }] }));
    const v = clip(s, 'V') as MediaClip;
    expect(v.transform.scale.value).toBeCloseTo(3.16);
    expect(v.transform.x.keyframes).toHaveLength(2);
    expect(v.transform.y.keyframes).toBeUndefined();
    expect(() => run(s, applyReframe('V', { scale: 2, x: [], y: [] }))).toThrow(CommandError);
  });
});

/** A synthetic sequence: a bright square moving over textured noise. */
function movingSquare(n: number, width: number, h: number, path: (i: number) => { x: number; y: number }) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const bg = new Uint8Array(width * h).map(() => 40 + rnd() * 60);
  return Array.from({ length: n }, (_, i) => {
    const f = bg.slice();
    const { x, y } = path(i);
    for (let yy = -6; yy <= 6; yy++) for (let xx = -6; xx <= 6; xx++) {
      const px = Math.round(x) + xx, py = Math.round(y) + yy;
      if (px >= 0 && py >= 0 && px < width && py < h) f[py * width + px] = 200 + ((xx * 7 + yy * 3) & 31);
    }
    return f;
  });
}

describe('motion tracking', () => {
  it('follows a moving patch', () => {
    const frames = movingSquare(30, 160, 90, (i) => ({ x: 20 + i * 3, y: 30 + i * 1.2 }));
    const pts = trackPatch(frames, 160, 90, { x: 20, y: 30 }, { half: 8, search: 10 });
    expect(pts).toHaveLength(30);
    expect(pts[29]!.x).toBeCloseTo(20 + 29 * 3, -0.5);
    expect(pts[29]!.y).toBeCloseTo(30 + 29 * 1.2, -0.5);
  });
  it('stops when the target disappears', () => {
    const frames = movingSquare(20, 160, 90, (i) => (i < 10 ? { x: 40 + i * 2, y: 40 } : { x: -100, y: -100 }));
    const pts = trackPatch(frames, 160, 90, { x: 40, y: 40 }, { half: 8, search: 10, minScore: 0.6 });
    expect(pts.length).toBeLessThan(20);
    expect(pts.length).toBeGreaterThanOrEqual(10);
  });
  it('applies a tracked path as position keyframes', () => {
    let s = run(doc(), insertText({ content: 'Tag', style: { font: 'instrument', size: 64, weight: 700, color: '#fff', align: 'center', outlineColor: '#000', outlineWidth: 0, box: false, boxColor: '#000', shadow: false }, animIn: { type: 'none', duration: 0 }, animOut: { type: 'none', duration: 0 } }, { at: 0, clipId: 'T', duration: 3 * S }));
    const pts = Array.from({ length: 40 }, (_, i) => ({ t: Math.round(i * S / 30), x: i * 10, y: -i * 5 }));
    s = run(s, applyTrackedPath('T', pts));
    const t = clip(s, 'T');
    expect(t.transform.x.keyframes!.length).toBeGreaterThan(5);
    expect(t.transform.x.keyframes!.at(-1)!.value).toBe(390);
    expect(t.transform.y.keyframes![0]!.value).toBe(0);
  });
});

describe('audio sync', () => {
  it('finds the offset between two recordings of the same sound', () => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) - 0.5;
    // Bursts of noise at irregular times = claps / syllables.
    const events = [0.5, 1.3, 1.7, 2.9, 3.4, 4.8, 5.1, 6.6];
    const make = (len: number, shift: number, noise: number) => {
      const x = new Float32Array(Math.round(len * SYNC_RATE));
      for (let i = 0; i < x.length; i++) x[i] = rnd() * noise;
      for (const e of events) {
        const at = Math.round((e + shift) * SYNC_RATE);
        for (let i = 0; i < 400 && at + i < x.length; i++) if (at + i >= 0) x[at + i]! += rnd() * 2 * Math.exp(-i / 120);
      }
      return x;
    };
    const a = make(9, 2, 0.02);     // the sound happens 2 s later in A
    const b = make(9, 0, 0.05);
    const r = findOffset(a, b, 5);
    expect(r.offsetSec).toBeCloseTo(2, 1);
    expect(r.confidence).toBeGreaterThan(1.5);
  });
  it('moves the second clip into line, onto a new track if it would overlap', () => {
    const base = run(doc(), addAssets([asset('a', 'audio', 9), asset('b', 'audio', 9)]), insertClip('a', { clipId: 'A' }), insertClip('b', { clipId: 'B' }));
    let s = run(base, syncClips('A', 'B', 1.5 * S, 'tB'));
    expect(clip(s, 'B').start).toBe(1.5 * S);
    expect(s.project.tracks.find((t) => t.id === 'tB')!.clips.map((c) => c.id)).toEqual(['B']);
    // Negative offset: the reference moves instead.
    s = run(base, syncClips('A', 'B', -2 * S, 'tB'));
    expect(clip(s, 'A').start).toBe(2 * S);
    expect(clip(s, 'B').start).toBe(0);
  });
});

describe('model registry', () => {
  it('pins every model to a commit and gives every weights file a checksum', () => {
    for (const m of MODELS) {
      expect(m.revision).toMatch(/^[0-9a-f]{40}$/);
      // Config and tokenizer files are pinned by commit and size; model weights also by SHA-256.
      for (const f of m.files) if (/\.(bin|onnx)$/.test(f.path)) expect(f.sha256, `${m.id}/${f.path}`).toMatch(/^[0-9a-f]{64}$/);
      expect(['MIT', 'Apache-2.0', 'CC-BY-4.0']).toContain(m.licence);
    }
  });
});

describe('model store', () => {
  let server: Server;
  let dir: string;
  let body: (path: string) => Buffer | null = () => null;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ff-models-'));
    server = createServer((req, res) => {
      const b = body(decodeURIComponent(req.url ?? ''));
      if (!b) { res.statusCode = 404; res.end(); return; }
      res.setHeader('content-length', b.length);
      res.end(b);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  });
  afterAll(async () => { server.close(); await rm(dir, { recursive: true, force: true }); });
  const store = () => new ModelStore(dir, (_m, p) => `http://127.0.0.1:${(server.address() as { port: number }).port}/${p}`);

  it('rejects a file whose checksum is wrong and leaves nothing that looks complete', async () => {
    const yunet = modelById('yunet')!;
    body = () => Buffer.alloc(yunet.files[0]!.size, 1);
    await expect(store().download('yunet', () => undefined)).rejects.toThrow(/checksum/i);
    expect(await store().installed('yunet')).toBe(false);
    const files = await readdir(join(dir, 'opencv', 'face_detection_yunet')).catch(() => []);
    expect(files.filter((f) => !f.endsWith('.part'))).toEqual([]);
  });

  it('rejects a truncated download', async () => {
    body = () => Buffer.alloc(1000, 1);
    await expect(store().download('whisper-vad', () => undefined)).rejects.toThrow();
    expect(await store().installed('whisper-vad')).toBe(false);
  });

  const real = 'D:/frameforge-cache/models/opencv/face_detection_yunet/face_detection_yunet_2023mar.onnx';
  it.skipIf(!existsSync(real))('installs a verified model, reports progress, and removes it', async () => {
    const bytes = readFileSync(real);
    body = () => bytes;
    const seen: number[] = [];
    await store().download('yunet', (p) => seen.push(p.received));
    expect(await store().installed('yunet')).toBe(true);
    expect(seen.at(-1)).toBe(bytes.length);
    await store().remove('yunet');
    expect(await store().installed('yunet')).toBe(false);
  });
});
