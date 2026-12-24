import { describe, expect, it } from 'vitest';
import {
  addAssets, addLut, addMarker, insertClip, moveKeyframe, removeLut, removeMarker, replaceClipMedia, resetGrade, setBlend, setChroma, setCrop, setGrade,
  setKeyframeEasing, setMask, setRamp, setReverse, setTransform, splitClip, toggleKeyframe, trimClip, updateMarker,
} from '@core/commands';
import { averageSpeed, normalizeRamp, rampIntegral, rampSpeedAt, sliceRamp, sourceOffset, sourceSpan } from '@core/clipTime';
import { applyLut, curveTable, isNeutralGrade, LutError, parseCube, sampleCurve, wheelVector } from '@core/color';
import { CommandError, execute, type Command, type DocState } from '@core/history';
import { neutralGrade, type MediaClip } from '@core/model';
import { parseProject, serializeProject } from '@core/projectFile';
import { editPoints, renderPlan, type MediaLayer } from '@core/renderPlan';
import { audibleClips, projectDuration } from '@core/timeline';
import { asset, doc, S } from './helpers';

const run = (s: DocState, ...cmds: Command[]) => cmds.reduce((acc, c) => execute(acc, c), s);
const clip = (s: DocState, id: string) => s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id) as MediaClip;
const base = () => run(doc(), addAssets([asset('a', 'video', 10), asset('b', 'video', 10), asset('img', 'image', 0), asset('mus', 'audio', 20)]),
  insertClip('a', { clipId: 'A' }), insertClip('b', { clipId: 'B' }));
const layer = (s: DocState, t: number) => renderPlan(s.project, t).layers[0] as MediaLayer;

describe('speed curves', () => {
  const ramp = [{ u: 0, speed: 1 }, { u: 1, speed: 3 }];
  it('integrates piecewise-linear speed exactly', () => {
    expect(rampSpeedAt(ramp, 0.5)).toBe(2);
    expect(rampIntegral(ramp, 1)).toBeCloseTo(2);
    expect(rampIntegral(ramp, 0.5)).toBeCloseTo(0.75);
    expect(rampIntegral(ramp, 1.5)).toBeCloseTo(3.5); // continues at the end speed
    expect(averageSpeed({ speed: 1, ramp })).toBeCloseTo(2);
  });

  it('slices and renormalises', () => {
    const left = sliceRamp(ramp, 0, 0.5);
    expect(left).toEqual([{ u: 0, speed: 1 }, { u: 1, speed: 2 }]);
    expect(sliceRamp([{ u: 0, speed: 1 }, { u: 0.5, speed: 4 }, { u: 1, speed: 1 }], 0.25, 0.75).map((p) => p.u)).toEqual([0, 0.5, 1]);
    expect(normalizeRamp([{ u: 0.5, speed: 50 }])).toEqual([{ u: 0, speed: 8 }, { u: 0.5, speed: 8 }, { u: 1, speed: 8 }]);
  });

  it('keeps the source range, ripples, and drives the render plan', () => {
    const s = run(base(), setRamp('A', ramp)); // 10 s of source at average 2× → 5 s
    expect(clip(s, 'A').duration).toBe(5 * S);
    expect(clip(s, 'B').start).toBe(5 * S);
    expect(sourceSpan(clip(s, 'A'))).toBe(10 * S);
    // Halfway through the clip the source is at 0.75 × 5 s × ... = 3.75 s.
    expect(layer(s, 2.5 * S).sourceUs).toBe(3_750_000);
    // Removing the curve goes back to the average constant speed.
    const flat = run(s, setRamp('A', null));
    expect(clip(flat, 'A')).toMatchObject({ ramp: null, speed: 2, duration: 5 * S });
  });

  it('splits without moving any frame, and silences audio', () => {
    const s = run(base(), setRamp('A', ramp), splitClip('A', 2 * S, 'A2'));
    const a = clip(s, 'A'), b = clip(s, 'A2');
    const before = run(base(), setRamp('A', ramp));
    for (const t of [1 * S, 2.5 * S, 4 * S]) expect(layer(s, t).sourceUs).toBe(layer(before, t).sourceUs);
    expect(sourceSpan(a) + sourceSpan(b)).toBeCloseTo(10 * S, -1);
    expect(audibleClips(s.project).some((x) => x.clip.id === 'A')).toBe(false);
  });

  it('trims with the curve: the end extends at the end speed', () => {
    const s = run(base(), setRamp('A', ramp), trimClip('A', 'end', 3 * S));
    expect(clip(s, 'A').duration).toBe(3 * S);
    expect(layer(s, 1 * S).sourceUs).toBe(layer(run(base(), setRamp('A', ramp)), 1 * S).sourceUs);
  });
});

describe('reverse', () => {
  it('plays the same range backwards and keeps its length', () => {
    const s = run(base(), trimClip('A', 'end', 4 * S), setReverse('A', true));
    expect(clip(s, 'A')).toMatchObject({ reverse: true, in: 6 * S, duration: 4 * S });
    const first = layer(s, 0), last = layer(s, 4 * S - 33_334);
    expect(first.reverse).toBe(true);
    expect(first.sourceUs).toBeGreaterThan(last.sourceUs);
    expect(first.sourceUs).toBeCloseTo(4 * S - 33_333, -4); // the forward clip's last frame
    expect(last.sourceUs).toBeLessThan(40_000);
    expect(clip(run(s, setReverse('A', false)), 'A').in).toBe(0);
  });

  it('refuses photos', () => {
    expect(() => run(base(), insertClip('img', { clipId: 'I' }), setReverse('I', true))).toThrow(CommandError);
  });
});

describe('volume keyframes and the graph editor', () => {
  it('keyframes volume like any other property', () => {
    let s = run(base(), toggleKeyframe('A', 'volume', 0), setTransform('A', 'volume', 0, 0), toggleKeyframe('A', 'volume', 2 * S));
    s = run(s, setTransform('A', 'volume', 1.5, 2 * S));
    expect(clip(s, 'A').volumeKeys).toEqual([{ t: 0, value: 0, easing: 'easeInOut' }, { t: 2 * S, value: 1.5, easing: 'easeInOut' }]);
    s = run(s, toggleKeyframe('A', 'volume', 0), toggleKeyframe('A', 'volume', 2 * S));
    expect(clip(s, 'A').volumeKeys).toBeUndefined();
    expect(clip(s, 'A').volume).toBe(1.5);
  });

  it('moves keyframes within their neighbours and sets easing', () => {
    let s = run(base(), toggleKeyframe('A', 'scale', 1 * S), toggleKeyframe('A', 'scale', 3 * S));
    s = run(s, moveKeyframe('A', 'scale', 1 * S, 5 * S, 2));
    const keys = clip(s, 'A').transform.scale.keyframes!;
    expect(keys[0]!.t).toBeLessThan(3 * S);
    expect(keys[0]!.value).toBe(2);
    s = run(s, setKeyframeEasing('A', 'scale', 3 * S, 'linear'));
    expect(clip(s, 'A').transform.scale.keyframes![1]!.easing).toBe('linear');
    expect(() => run(s, moveKeyframe('A', 'scale', 7 * S, 1, 1))).toThrow(CommandError);
  });

  it('splits move volume keyframes with the clip', () => {
    const s = run(base(), toggleKeyframe('A', 'volume', 6 * S), splitClip('A', 4 * S, 'A2'));
    expect(clip(s, 'A2').volumeKeys![0]!.t).toBe(2 * S);
  });
});

describe('colour', () => {
  it('samples curves monotonically and builds the channel table', () => {
    const id = sampleCurve([[0, 0], [1, 1]]);
    expect(id[128]).toBeCloseTo(128 / 255, 5);
    const s = sampleCurve([[0, 0], [0.5, 0.7], [1, 1]]);
    for (let i = 1; i < 256; i++) expect(s[i]!).toBeGreaterThanOrEqual(s[i - 1]!);
    expect(s[128]!).toBeGreaterThan(0.65);
    const table = curveTable({ ...neutralGrade().curves, red: [[0, 0.2], [1, 1]] });
    expect(table[0]).toBe(51); // red lifted
    expect(table[1]).toBe(0);  // green untouched
    expect(table[255 * 4 + 2]).toBe(255);
  });

  it('wheels shift hue without changing brightness', () => {
    const [r, g, b] = wheelVector({ x: 1, y: 0, level: 0 });
    expect(r).toBeGreaterThan(0);
    expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(0, 6);
    expect(wheelVector({ x: 0, y: 0, level: 0.4 })).toEqual([0.2, 0.2, 0.2]);
  });

  it('parses .cube LUTs and applies them trilinearly', () => {
    const lines = ['TITLE "invert"', 'LUT_3D_SIZE 2'];
    for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) lines.push(`${1 - r} ${1 - g} ${1 - b}`);
    const lut = parseCube(lines.join('\n'));
    expect(lut).toMatchObject({ title: 'invert', size: 2 });
    const out = applyLut(lut, [0.25, 0.5, 1]);
    expect(out[0]).toBeCloseTo(0.75);
    expect(out[1]).toBeCloseTo(0.5);
    expect(out[2]).toBeCloseTo(0);
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0')).toThrow(LutError);
    expect(() => parseCube('LUT_1D_SIZE 4')).toThrow(/1D/);
  });

  it('grade commands clamp, validate and reset', () => {
    let s = run(base(), setGrade('A', { exposure: 3, lift: { x: 3, y: 4 }, hsl: { blue: { s: -0.5 } }, curves: { master: [[0, 0], [0.5, 0.6], [1, 1]] } }));
    const g = clip(s, 'A').grade;
    expect(g.exposure).toBe(1);
    expect(Math.hypot(g.lift.x, g.lift.y)).toBeCloseTo(1);
    expect(g.hsl.blue.s).toBe(-0.5);
    expect(g.curves.master).toHaveLength(3);
    expect(() => run(s, setGrade('A', { curves: { red: [[0.2, 0], [1, 1]] } }))).toThrow(CommandError);
    expect(() => run(s, setGrade('A', { lut: { id: 'nope', intensity: 1 } }))).toThrow(CommandError);
    s = run(s, resetGrade('A', 'hsl'));
    expect(clip(s, 'A').grade.hsl.blue.s).toBe(0);
    expect(isNeutralGrade(clip(run(s, resetGrade('A')), 'A').grade)).toBe(true);
  });

  it('LUTs belong to the project; removing one clears clips that use it', () => {
    let s = run(base(), addLut({ id: 'L', name: 'Film', path: 'C:/luts/film.cube' }), setGrade('A', { lut: { id: 'L', intensity: 0.5 } }));
    expect(clip(s, 'A').grade.lut).toEqual({ id: 'L', intensity: 0.5 });
    s = run(s, removeLut('L'));
    expect(clip(s, 'A').grade.lut).toBeNull();
  });
});

describe('crop, mask, chroma key, blend', () => {
  it('clamps and keeps something visible', () => {
    const s = run(base(), setCrop('A', { left: 0.6 }), setCrop('A', { right: 0.6 }));
    const c = clip(s, 'A').crop;
    expect(c.left + c.right).toBeLessThanOrEqual(0.95 + 1e-9);
    expect(c.right).toBeCloseTo(0.35);
    const m = run(base(), setMask('A', { shape: 'ellipse', feather: 4, width: 0 }));
    expect(clip(m, 'A').mask).toMatchObject({ shape: 'ellipse', feather: 1, width: 0.01 });
    expect(() => run(base(), setChroma('A', { color: 'green' }))).toThrow(CommandError);
    const k = run(base(), setChroma('A', { enabled: true, color: '#00ff00', similarity: 2 }));
    expect(clip(k, 'A').chroma).toMatchObject({ enabled: true, similarity: 1 });
    expect(clip(run(base(), setBlend('A', 'screen')), 'A').blend).toBe('screen');
  });

  it('flows into the render plan', () => {
    const s = run(base(), setBlend('A', 'multiply'), setCrop('A', { top: 0.1 }));
    expect(layer(s, S)).toMatchObject({ blend: 'multiply', crop: { top: 0.1 } });
  });

  it('is refused for audio clips', () => {
    expect(() => run(base(), insertClip('mus', { clipId: 'M' }), setCrop('M', { left: 0.1 }))).toThrow(CommandError);
  });
});

describe('replace clip and markers', () => {
  it('replaces media in place, shortening if needed', () => {
    let s = run(base(), addAssets([asset('short', 'video', 3)]), replaceClipMedia('A', 'short'));
    expect(clip(s, 'A')).toMatchObject({ assetId: 'short', in: 0, duration: 3 * S, start: 0 });
    s = run(s, replaceClipMedia('B', 'img'));
    expect(clip(s, 'B')).toMatchObject({ assetId: 'img', duration: 10 * S });
    expect(() => run(s, replaceClipMedia('A', 'mus'))).toThrow(CommandError);
  });

  it('adds, edits and removes markers; they are snap points', () => {
    let s = run(base(), addMarker(2 * S + 10, 'm1'), addMarker(5 * S, 'm2', 'Drop'));
    expect(s.project.markers.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(editPoints(s.project)).toContain(2 * S);
    expect(() => run(s, addMarker(5 * S))).toThrow(CommandError);
    s = run(s, updateMarker('m1', { t: 8 * S, label: 'Outro' }), removeMarker('m2'));
    expect(s.project.markers).toEqual([{ id: 'm1', t: 8 * S, label: 'Outro', color: 'blue' }]);
    expect(projectDuration(s.project)).toBe(20 * S);
  });
});

describe('project files', () => {
  it('round-trips Phase 6 fields', () => {
    const s = run(base(), setRamp('A', [{ u: 0, speed: 1 }, { u: 1, speed: 2 }]), setReverse('B', true), addMarker(S),
      setGrade('A', { tint: 0.2 }), toggleKeyframe('A', 'volume', 0));
    expect(parseProject(serializeProject(s.project))).toEqual(s.project);
  });

  it('opens version 3 files with neutral defaults', () => {
    const s = base();
    const v3 = JSON.parse(serializeProject(s.project));
    v3.version = 3;
    delete v3.project.markers;
    delete v3.project.luts;
    for (const t of v3.project.tracks) for (const c of t.clips) for (const k of ['grade', 'crop', 'mask', 'chroma', 'blend', 'reverse', 'ramp']) delete c[k];
    const p = parseProject(JSON.stringify(v3));
    expect(p.markers).toEqual([]);
    expect(p.tracks[0]!.clips[0]).toMatchObject({ blend: 'normal', reverse: false, ramp: null });
    expect(isNeutralGrade((p.tracks[0]!.clips[0] as MediaClip).grade)).toBe(true);
  });
});

it('sourceOffset matches constant speed when there is no curve', () => {
  expect(sourceOffset({ speed: 1.5, ramp: null, duration: 4 * S }, 2 * S)).toBe(3 * S);
});
