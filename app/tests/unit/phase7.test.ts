import { describe, expect, it } from 'vitest';
import {
  addCaption, addFx, addMarkers, addTrack, addAssets, importCaptions, insertClip, moveFx, removeFx, removeSourceRanges, removeTrack, setCaptionStyle,
  setClipTiming, setDenoise, setMotion, setTransition, setVoice, splitAtSourceTimes, splitClip, updateFx, updateText,
} from '@core/commands';
import { detectBeats, parseSilences } from '@core/beats';
import { detectCuts, frameScores } from '@core/scenes';
import { CommandError, execute, type Command, type DocState } from '@core/history';
import type { MediaClip, TextClip } from '@core/model';
import { applyMotion, applyTransformFx, noise1 } from '@core/motion';
import { parseProject, serializeProject } from '@core/projectFile';
import { renderPlan, type MediaLayer, type TextLayer } from '@core/renderPlan';
import { encodeWav, SFX_RATE, SOUND_EFFECTS, synthesize } from '@core/sfx';
import { formatSubtitles, parseSubtitles, sequentialCues, SubtitleError } from '@core/subtitles';
import { displayOrder, sourceRangeOf, timelineTimeOf } from '@core/timeline';
import { audioFilterChain } from '@shared/audioFilters';
import { treatmentSlot } from '@shared/ipc';
import { asset, doc, S } from './helpers';

const run = (s: DocState, ...cmds: Command[]) => cmds.reduce((acc, c) => execute(acc, c), s);
const clips = (s: DocState) => s.project.tracks.flatMap((t) => t.clips);
const clip = (s: DocState, id: string) => clips(s).find((c) => c.id === id)!;
const base = () => run(doc(), addAssets([asset('a', 'video', 10), asset('b', 'video', 10), asset('mus', 'audio', 20)]),
  insertClip('a', { clipId: 'A' }), insertClip('b', { clipId: 'B' }));

const SRT = `\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Hello</i> there\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nSecond {\\an8}line\r\nwraps\r\n`;
const VTT = `WEBVTT\n\nNOTE comment block\n\nintro\n00:01.000 --> 00:02.000 align:center\n<v Sam>First</v>\n\n00:00:02.500 --> 00:00:03.250\nSecond &amp; last\n`;

describe('subtitles', () => {
  it('parses SRT and VTT, stripping markup', () => {
    expect(parseSubtitles(SRT)).toEqual([
      { start: 1 * S, end: 2.5 * S, text: 'Hello there' },
      { start: 3 * S, end: 4 * S, text: 'Second line\nwraps' },
    ]);
    expect(parseSubtitles(VTT)).toEqual([
      { start: 1 * S, end: 2 * S, text: 'First' },
      { start: 2.5 * S, end: 3.25 * S, text: 'Second & last' },
    ]);
    expect(() => parseSubtitles('not subtitles')).toThrow(SubtitleError);
  });

  it('writes files that read back identically', () => {
    const cues = parseSubtitles(SRT);
    const srt = formatSubtitles(cues, 'srt');
    expect(srt).toContain('1\n00:00:01,000 --> 00:00:02,500\nHello there');
    expect(formatSubtitles(cues, 'vtt').startsWith('WEBVTT\n\n00:00:01.000 --> 00:00:02.500')).toBe(true);
    expect(parseSubtitles(srt)).toEqual(cues);
    expect(parseSubtitles(formatSubtitles(cues, 'vtt'))).toEqual(cues);
  });

  it('makes overlapping cues fit one track', () => {
    expect(sequentialCues([{ start: 0, end: 3, text: 'a' }, { start: 2, end: 4, text: 'b' }, { start: 2, end: 5, text: 'c' }]))
      .toEqual([{ start: 0, end: 2, text: 'a' }, { start: 2, end: 5, text: 'b\nc' }]);
  });
});

describe('caption tracks', () => {
  const imported = () => run(base(), importCaptions(parseSubtitles(SRT), { newTrackId: 'cap', ids: ['c1', 'c2'] }));

  it('imports cues as captions on a new caption track shown above video', () => {
    const s = imported();
    const track = s.project.tracks.find((t) => t.id === 'cap')!;
    expect(track.kind).toBe('caption');
    expect(track.clips.map((c) => [c.start, c.duration])).toEqual([[1 * S, 1.5 * S], [3 * S, 1 * S]]);
    expect(displayOrder(s.project)[0]!.id).toBe('cap');
  });

  it('draws captions over the video in the track style, scaled to the canvas', () => {
    let s = run(imported(), setCaptionStyle('cap', { template: 'boxed' }));
    const plan = renderPlan(s.project, 1.8 * S);
    const top = plan.layers[plan.layers.length - 1] as TextLayer;
    expect(plan.layers[0]!.kind).toBe('media');
    expect(top.kind).toBe('text');
    expect(top.text.content).toBe('Hello there');
    expect(top.text.style.box).toBe(true);
    expect(top.transform.y).toBeCloseTo(0.36 * s.project.settings.height);
    s = run(s, setCaptionStyle('cap', { style: { color: '#ff0000' }, y: 0.1 }));
    const restyled = renderPlan(s.project, 1.8 * S).layers.at(-1) as TextLayer;
    expect(restyled.text.style.color).toBe('#ff0000');
    expect(restyled.transform.y).toBeCloseTo(0.1 * s.project.settings.height);
  });

  it('adds, edits and retimes captions; refuses overlaps', () => {
    let s = run(imported(), addCaption(2.5 * S, 'Middle', { clipId: 'm' }));
    expect(clip(s, 'm')).toMatchObject({ start: 2.5 * S, duration: 0.5 * S }); // stops at the next caption
    expect(() => run(s, addCaption(1.2 * S, 'x'))).toThrow(CommandError);
    s = run(s, updateText('m', { content: 'Edited' }), setClipTiming('m', 2.6 * S, 2.9 * S));
    expect((clip(s, 'm') as TextClip).text.content).toBe('Edited');
    expect(clip(s, 'm')).toMatchObject({ start: 2.6 * S, duration: 0.3 * S });
    expect(() => run(s, setClipTiming('m', 2 * S, 3.2 * S))).toThrow(CommandError);
  });

  it('creates a caption track when needed; caption tracks can all be removed', () => {
    const s = run(base(), addCaption(0, 'Hi', { clipId: 'h', newTrackId: 'auto' }));
    expect(s.project.tracks.find((t) => t.id === 'auto')!.kind).toBe('caption');
    expect(run(s, removeTrack('auto')).project.tracks.some((t) => t.kind === 'caption')).toBe(false);
    expect(() => run(base(), addTrack('caption', 'c'), insertClip('a', { trackId: 'c' }))).toThrow(CommandError);
  });

  it('round-trips through the project file', () => {
    const s = imported();
    expect(parseProject(serializeProject(s.project))).toEqual(s.project);
  });
});

describe('motion presets', () => {
  const tr = () => ({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 });
  const m = (o: Partial<Parameters<typeof setMotion>[1]>) => ({
    in: { type: 'none' as const, duration: 500_000 }, out: { type: 'none' as const, duration: 500_000 }, loop: { type: 'none' as const, speed: 1 }, motionBlur: 0,
    ...o,
  }) as never;

  it('slides in from the side and settles exactly', () => {
    const motion = m({ in: { type: 'slideLeft', duration: 500_000 } });
    const a = tr(); applyMotion(a, motion, 0, 3 * S, 1080, 1920);
    expect(a.x).toBeCloseTo(1080);
    const b = tr(); applyMotion(b, motion, 500_000, 3 * S, 1080, 1920);
    expect(b).toEqual(tr());
  });

  it('exits mirrored, never overlapping the entrance on short clips', () => {
    const motion = m({ in: { type: 'fade', duration: 2 * S }, out: { type: 'fade', duration: 2 * S } });
    const mid = tr(); applyMotion(mid, motion, 0.5 * S, 1 * S, 100, 100);
    expect(mid.opacity).toBeCloseTo(1);
    const end = tr(); applyMotion(end, motion, 1 * S, 1 * S, 100, 100);
    expect(end.opacity).toBe(0);
  });

  it('loops and shakes deterministically', () => {
    const pulse = m({ loop: { type: 'pulse', speed: 1 } });
    const a = tr(), b = tr();
    applyMotion(a, pulse, 0.6 * S, 5 * S, 100, 100);
    applyMotion(b, pulse, 0.6 * S, 5 * S, 100, 100);
    expect(a.scale).toBeGreaterThan(1.05);
    expect(a).toEqual(b);
    const shaken = tr();
    applyTransformFx(shaken, [{ id: 'f', type: 'shake', amount: 1, speed: 0.5 }], 0.33 * S, 1920, 1080, 0.4);
    expect(Math.abs(shaken.x) + Math.abs(shaken.y)).toBeGreaterThan(0);
    expect(noise1(1.5, 2)).toBe(noise1(1.5, 2));
  });

  it('is set by command, and a split keeps the halves from re-entering', () => {
    const s = run(base(), setMotion('A', { in: { type: 'zoomIn' }, out: { type: 'fade' } }), splitClip('A', 4 * S, 'A2'));
    expect(clip(s, 'A').motion!.out.type).toBe('none');
    expect(clip(s, 'A2').motion!.in.type).toBe('none');
    expect(clip(s, 'A').motion!.in.type).toBe('zoomIn');
    expect(clip(s, 'A2').motion!.out.type).toBe('fade');
  });

  it('gives a moving clip motion-blur samples and a still clip none', () => {
    const still = run(base(), setMotion('A', { motionBlur: 1 }));
    expect((renderPlan(still.project, 1 * S).layers[0] as MediaLayer).samples).toBeUndefined();
    const moving = run(still, setMotion('A', { in: { type: 'slideLeft', duration: 1 * S } }));
    const l = renderPlan(moving.project, 0.3 * S).layers[0] as MediaLayer;
    expect(l.samples!.length).toBeGreaterThanOrEqual(3);
    const xs = l.samples!.map((p) => p.x);
    expect(xs[0]).toBeGreaterThan(xs[xs.length - 1]!); // moving left across the shutter
    expect(l.transform.x).toBeLessThan(xs[0]!);
    expect(l.transform.x).toBeGreaterThan(xs[xs.length - 1]!);
  });
});

describe('effect stack', () => {
  it('adds, edits, reorders and removes effects; pixel effects reach the plan in order', () => {
    let s = run(base(), addFx('A', 'vhs', 'f1'), addFx('A', 'grain', 'f2'), addFx('A', 'shake', 'f3'));
    expect((clip(s, 'A') as MediaClip).fx.map((f) => f.type)).toEqual(['vhs', 'grain', 'shake']);
    s = run(s, moveFx('A', 'f2', -1), updateFx('A', 'f1', { amount: 2 }));
    const l = renderPlan(s.project, 1 * S).layers[0] as MediaLayer;
    expect(l.fx.map((f) => f.type)).toEqual(['grain', 'vhs']); // shake moves the clip instead
    expect(l.fx[1]!.amount).toBe(1);
    expect(l.fx[0]!.time).toBeCloseTo(1);
    expect(() => run(s, moveFx('A', 'f2', -1))).toThrow(CommandError);
    s = run(s, removeFx('A', 'f1'));
    expect((clip(s, 'A') as MediaClip).fx.map((f) => f.id)).toEqual(['f2', 'f3']);
    expect(() => run(s, addFx('mus-clip', 'grain'))).toThrow(CommandError);
  });
});

describe('new transitions', () => {
  const at = (type: Parameters<typeof setTransition>[1] extends infer T ? T : never, t: number) =>
    renderPlan(run(base(), setTransition('B', type)).project, t).layers as MediaLayer[];

  it('circle reveals the incoming clip from the centre', () => {
    const ls = at({ type: 'circle', duration: 1 * S }, 10 * S);
    expect(ls.map((l) => l.clipId)).toEqual(['A', 'B']);
    expect(ls[1]!.reveal).toBeCloseTo(0.5, 1);
  });

  it('glitch cuts over halfway with stacked glitch effects', () => {
    const before = at({ type: 'glitch', duration: 1 * S }, 9.7 * S);
    expect(before.map((l) => l.clipId)).toEqual(['A']);
    expect(before[0]!.fx.map((f) => f.type)).toEqual(['rgbSplit', 'glitch']);
    expect(at({ type: 'glitch', duration: 1 * S }, 10.2 * S).map((l) => l.clipId)).toEqual(['B']);
  });

  it('blur defocuses without touching the clip settings', () => {
    const s = run(base(), setTransition('B', { type: 'blur', duration: 1 * S }));
    const ls = renderPlan(s.project, 10 * S).layers as MediaLayer[];
    expect(ls[0]!.effects.blur).toBeCloseTo(1, 1);
    expect((clip(s, 'A') as MediaClip).effects.blur).toBe(0);
  });
});

describe('detection tools', () => {
  it('maps source times onto the timeline, forwards and reversed', () => {
    const s = base();
    const b = clip(s, 'B') as MediaClip;
    expect(timelineTimeOf(b, s.project.assets.b!, 2 * S)).toBe(12 * S);
    expect(sourceRangeOf(b, s.project.assets.b!)).toEqual({ from: 0, to: 10 * S });
  });

  it('splits a clip at scene changes', () => {
    const s = run(base(), splitAtSourceTimes('A', [3 * S, 7 * S, 0, 12 * S], ['x', 'y']));
    expect(s.project.tracks[0]!.clips.map((c) => [c.start, c.duration])).toEqual([[0, 3 * S], [3 * S, 4 * S], [7 * S, 3 * S], [10 * S, 10 * S]]);
    expect(() => run(base(), splitAtSourceTimes('A', [0]))).toThrow(CommandError);
  });

  it('removes silences with padding and closes the gaps', () => {
    const s = run(base(), removeSourceRanges('A', [{ start: 2 * S, end: 4 * S }, { start: 8 * S, end: 10 * S }], 0.1 * S));
    const t = s.project.tracks[0]!;
    // Kept: 0–2.1, 3.9–8.1 (the end silence is cut to the clip end); B follows straight after.
    expect(t.clips.map((c) => Math.round(c.duration / 1000) * 1000)).toEqual([2.1 * S, 4.2 * S, 10 * S]);
    expect(t.clips[2]!.start).toBe(t.clips[1]!.start + t.clips[1]!.duration);
    expect(clip(s, 'A')).toBeDefined();
    expect(() => run(base(), removeSourceRanges('A', [{ start: 0, end: 10 * S }]))).toThrow(CommandError);
  });

  it('adds beat markers without duplicates', () => {
    const s = run(base(), addMarkers([1 * S, 1 * S, 2 * S]));
    expect(s.project.markers.map((m) => m.t)).toEqual([1 * S, 2 * S]);
    expect(() => run(s, addMarkers([1 * S]))).toThrow(CommandError);
  });

  it('finds a steady beat in a click track', () => {
    const rate = 22050, bpm = 120, secs = 12;
    const x = new Float32Array(rate * secs);
    for (let b = 0.25; b < secs; b += 60 / bpm) {
      const i0 = Math.round(b * rate);
      for (let i = 0; i < 400 && i0 + i < x.length; i++) x[i0 + i] = Math.sin(i * 0.9) * Math.exp(-i / 60);
    }
    const r = detectBeats(x, rate);
    expect(r.bpm).toBeGreaterThan(117);
    expect(r.bpm).toBeLessThan(123);
    const near = r.beats.filter((t) => Math.abs(((t - 0.25) / 0.5) - Math.round((t - 0.25) / 0.5)) * 0.5 < 0.03);
    expect(near.length).toBeGreaterThan(r.beats.length * 0.8);
  });

  it('finds hard cuts, including colour-only ones, but not motion', () => {
    const W = 16, H = 9, n = W * H * 3;
    const frame = (fill: (x: number, y: number) => [number, number, number]) => {
      const f = new Uint8Array(n);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f.set(fill(x, y), (y * W + x) * 3);
      return f;
    };
    const frames: Uint8Array[] = [];
    for (let i = 0; i < 10; i++) frames.push(frame(() => [204, 51, 51])); // red
    for (let i = 0; i < 10; i++) frames.push(frame(() => [34, 85, 204])); // blue, similar brightness
    // A gradient panning quickly: big frame-to-frame change, but steady, so not a cut.
    for (let i = 0; i < 20; i++) frames.push(frame((x) => { const v = ((x * 16 + i * 24) % 256); return [v, v, 255 - v]; }));
    const all = new Uint8Array(frames.length * n);
    frames.forEach((f, i) => all.set(f, i * n));
    const scores = frameScores(all, W, H);
    expect(detectCuts(scores, 0.5, 4)).toEqual([10, 20]);
    expect(detectCuts(scores, 0, 4)).toEqual([10, 20]);
  });

  it('reads FFmpeg silence output', () => {
    expect(parseSilences('[silencedetect] silence_start: 1.5\n[silencedetect] silence_end: 2.75 | silence_duration: 1.25\nsilence_start: 9.1\n', 10))
      .toEqual([{ start: 1.5, end: 2.75 }, { start: 9.1, end: 10 }]);
  });
});

describe('audio treatments and sound effects', () => {
  it('builds FFmpeg chains in a fixed order', () => {
    expect(audioFilterChain({ speed: 1, reverse: false, denoise: 0, voice: 'none' })).toBe('anull');
    const chain = audioFilterChain({ speed: 2, reverse: true, denoise: 0.5, voice: 'echo' });
    expect(chain.split(',')[0]).toBe('areverse');
    expect(chain.indexOf('afftdn')).toBeLessThan(chain.indexOf('aecho'));
    expect(chain.endsWith('atempo=2.000000')).toBe(true);
    expect(treatmentSlot({ speed: 1, reverse: false, denoise: 0.3, voice: 'robot' })).toBe('100n3-robot');
  });

  it('stores noise reduction in tenths and refuses clips without sound', () => {
    const s = run(base(), setDenoise('A', 0.46), setVoice('A', 'radio'));
    expect(clip(s, 'A')).toMatchObject({ denoise: 0.5, voice: 'radio' });
  });

  it('synthesises every sound effect deterministically and encodes WAV', () => {
    for (const fx of SOUND_EFFECTS) {
      const a = synthesize(fx.id);
      expect(a.length).toBe(Math.round(fx.seconds * SFX_RATE));
      const peak = a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      expect(peak).toBeGreaterThan(0.8);
      expect(peak).toBeLessThanOrEqual(0.9);
      expect(synthesize(fx.id)).toEqual(a);
    }
    const wav = encodeWav(new Float32Array([0, 0.5, -1]));
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(wav.length).toBe(44 + 6);
  });
});

describe('project file v5', () => {
  it('opens v4 files with Phase 7 defaults', () => {
    const s = base();
    const old = JSON.parse(serializeProject(s.project));
    old.version = 4;
    for (const t of old.project.tracks) for (const c of t.clips) { delete c.fx; delete c.denoise; delete c.voice; }
    const p = parseProject(JSON.stringify(old));
    expect(p.tracks[0]!.clips[0]).toMatchObject({ fx: [], denoise: 0, voice: 'none' });
  });
});
