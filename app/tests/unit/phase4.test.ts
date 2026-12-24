import { describe, expect, it } from 'vitest';
import { ease, valueAt } from '@core/animation';
import {
  addAssets, addTrack, clearKeyframes, deleteClips, insertClip, insertText, moveClip, removeTrack, setEffects, setFades,
  setPosition, setTransform, setTransition, splitClip, toggleKeyframe, trimClip, updateText,
} from '@core/commands';
import { CommandError, execute, type Command, type DocState } from '@core/history';
import type { MediaClip, TextClip } from '@core/model';
import { editPoints, renderPlan, snapTo, transitionAt, type MediaLayer, type TextLayer } from '@core/renderPlan';
import { TEXT_PRESETS } from '@core/text';
import { displayOrder, fadeGain } from '@core/timeline';
import { asset, doc, S } from './helpers';

const run = (s: DocState, ...cmds: Command[]) => cmds.reduce((acc, c) => execute(acc, c), s);
const clip = (s: DocState, id: string) => s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id)!;
const media = (s: DocState, id: string) => clip(s, id) as MediaClip;
const title = TEXT_PRESETS.find((p) => p.id === 'title')!;

function twoClips() {
  return run(doc(), addAssets([asset('a', 'video', 10), asset('b', 'video', 10), asset('img', 'image', 0)]),
    insertClip('a', { clipId: 'A' }), insertClip('b', { clipId: 'B' }));
}

describe('easing and keyframes', () => {
  it('eases between keyframes', () => {
    expect(ease('linear', 0.25)).toBe(0.25);
    expect(ease('easeInOut', 0.5)).toBeCloseTo(0.5);
    expect(ease('easeIn', 0.5)).toBeLessThan(0.5);
    expect(ease('easeOut', 0.5)).toBeGreaterThan(0.5);
    const a = { value: 0, keyframes: [{ t: 0, value: 0, easing: 'linear' as const }, { t: 100, value: 10, easing: 'hold' as const }, { t: 200, value: 20, easing: 'linear' as const }] };
    expect(valueAt(a, -5)).toBe(0);
    expect(valueAt(a, 50)).toBe(5);
    expect(valueAt(a, 150)).toBe(10); // hold
    expect(valueAt(a, 999)).toBe(20);
  });

  it('toggleKeyframe adds at the playhead and setTransform then edits that keyframe', () => {
    let s = run(twoClips(), toggleKeyframe('A', 'scale', 0), toggleKeyframe('A', 'scale', 2 * S), setTransform('A', 'scale', 2, 2 * S));
    expect(media(s, 'A').transform.scale.keyframes).toEqual([{ t: 0, value: 1, easing: 'easeInOut' }, { t: 2 * S, value: 2, easing: 'easeInOut' }]);
    const plan = (t: number) => (renderPlan(s.project, t).layers[0] as MediaLayer).transform.scale;
    expect(plan(S)).toBeCloseTo(1.5);
    expect(plan(5 * S)).toBe(2);
    // Setting a value at a new time on a keyframed property adds a keyframe there.
    s = run(s, setTransform('A', 'scale', 3, 4 * S));
    expect(media(s, 'A').transform.scale.keyframes).toHaveLength(3);
    // Removing every keyframe keeps the last value as the constant.
    s = run(s, toggleKeyframe('A', 'scale', 0), toggleKeyframe('A', 'scale', 2 * S), toggleKeyframe('A', 'scale', 4 * S));
    expect(media(s, 'A').transform.scale).toEqual({ value: 3 });
  });

  it('keyframes move with trims and splits', () => {
    let s = run(twoClips(), toggleKeyframe('A', 'x', 4 * S), trimClip('A', 'start', 1 * S));
    expect(media(s, 'A').transform.x.keyframes![0]!.t).toBe(3 * S);
    s = run(s, splitClip('A', 2 * S, 'A2'));
    expect(media(s, 'A2').transform.x.keyframes![0]!.t).toBe(2 * S);
  });

  it('clearKeyframes keeps the value at the playhead', () => {
    const s = run(twoClips(), toggleKeyframe('A', 'opacity', 0), setTransform('A', 'opacity', 0, 0), toggleKeyframe('A', 'opacity', 2 * S),
      setTransform('A', 'opacity', 1, 2 * S), clearKeyframes('A', 'opacity', S));
    expect(media(s, 'A').transform.opacity.value).toBeCloseTo(0.5);
    expect(media(s, 'A').transform.opacity.keyframes).toBeUndefined();
  });

  it('rejects keyframes outside the clip and clamps values', () => {
    expect(() => run(twoClips(), toggleKeyframe('A', 'x', 15 * S))).toThrow(CommandError);
    expect(media(run(twoClips(), setTransform('A', 'opacity', 5)), 'A').transform.opacity.value).toBe(1);
  });

  it('setPosition sets x and y in one undo step', () => {
    const s = run(twoClips(), setPosition('A', 100, -50));
    expect(media(s, 'A').transform.x.value).toBe(100);
    expect(media(s, 'A').transform.y.value).toBe(-50);
  });
});

describe('transitions', () => {
  it('only sit between touching clips and are clamped', () => {
    let s = run(twoClips(), setTransition('B', { type: 'dissolve', duration: 99 * S }));
    expect(media(s, 'B').transitionIn).toEqual({ type: 'dissolve', duration: 10 * S });
    expect(() => run(twoClips(), setTransition('A', { type: 'dissolve', duration: S }))).toThrow(/touching/);
    s = run(s, deleteClips(['A']));
    expect(media(s, 'B').transitionIn).toBeUndefined(); // pruned when the cut disappears
  });

  it('dissolve blends across a window centred on the cut', () => {
    const s = run(twoClips(), setTransition('B', { type: 'dissolve', duration: S }));
    const at = (t: number) => renderPlan(s.project, t).layers as MediaLayer[];
    expect(at(9.4 * S)).toHaveLength(1);
    const mid = at(10 * S);
    expect(mid.map((l) => l.clipId)).toEqual(['A', 'B']);
    expect(mid[1]!.transform.opacity).toBeCloseTo(0.5);
    // Outgoing clip runs past its out-point into its handle; incoming is clamped at 0 (no handle).
    expect(mid[0]!.sourceUs).toBeGreaterThanOrEqual(9.9 * S);
    expect(at(9.6 * S)[1]!.sourceUs).toBe(0);
    expect(transitionAt(s.project.tracks[0]!, 10.6 * S)).toBeNull();
  });

  it('dip, slide, zoom and wipe produce the expected layers', () => {
    const plan = (type: Parameters<typeof setTransition>[1] extends infer T ? T extends { type: infer U } ? U : never : never) =>
      renderPlan(run(twoClips(), setTransition('B', { type, duration: S })).project, 10.25 * S).layers;
    expect(plan('dipBlack').map((l) => l.kind)).toEqual(['media', 'solid']);
    expect((plan('dipWhite')[1] as { color: number[] }).color).toEqual([1, 1, 1]);
    const slide = plan('slideLeft') as MediaLayer[];
    expect(slide[0]!.transform.x).toBeLessThan(0);
    expect(slide[1]!.transform.x).toBeGreaterThan(0);
    expect((plan('zoomIn') as MediaLayer[])[1]!.transform.scale).toBeGreaterThan(1);
    expect((plan('wipeLeft') as MediaLayer[])[1]!.wipe).toBeGreaterThan(0.5);
  });
});

describe('text', () => {
  it('goes on an overlay track, creating one when needed', () => {
    let s = run(twoClips(), insertText(title.spec, { at: S, clipId: 'T1', newTrackId: 'tv2', y: 0.25 }));
    expect(s.project.tracks.map((t) => t.id)).toEqual(['track_v1', 'tv2', 'track_a1']);
    expect((clip(s, 'T1') as TextClip).transform.y.value).toBe(270);
    s = run(s, insertText(title.spec, { at: 2 * S, clipId: 'T2', newTrackId: 'tv3' })); // overlaps T1 → new track
    expect(s.project.tracks).toHaveLength(4);
    s = run(s, insertText(title.spec, { at: 10 * S, clipId: 'T3' })); // free space on an existing overlay
    expect(s.project.tracks).toHaveLength(4);
    expect(displayOrder(s.project).map((t) => t.id)).toEqual(['tv3', 'tv2', 'track_v1', 'track_a1']);
  });

  it('draws above the video and animates in', () => {
    const s = run(twoClips(), insertText(title.spec, { at: 0, clipId: 'T' }), updateText('T', { content: 'Hello', animIn: { type: 'typewriter', duration: S } }));
    const layers = renderPlan(s.project, 0.5 * S).layers;
    expect(layers.map((l) => l.kind)).toEqual(['media', 'text']);
    expect((layers[1] as TextLayer).visibleChars).toBe(2);
    const fade = run(s, updateText('T', { animIn: { type: 'fade' } }));
    expect((renderPlan(fade.project, 0.25 * S).layers[1] as TextLayer).transform.opacity).toBeCloseTo(0.25);
    const pop = run(s, updateText('T', { animIn: { type: 'pop' } }));
    expect((renderPlan(pop.project, 0.1 * S).layers[1] as TextLayer).transform.scale).toBeLessThan(1);
  });

  it('can move between video tracks but never to audio', () => {
    const s = run(twoClips(), insertText(title.spec, { at: 0, clipId: 'T', newTrackId: 'tv2' }));
    expect(() => run(s, moveClip('T', 0, 'track_a1'))).toThrow(CommandError);
    expect(run(s, moveClip('T', 25 * S, 'track_v1')).project.tracks[0]!.clips.at(-1)!.id).toBe('T');
  });

  it('text can be trimmed freely and keeps animations sensible when split', () => {
    let s = run(twoClips(), insertText(title.spec, { at: 0, clipId: 'T' }), trimClip('T', 'end', 30 * S));
    expect(clip(s, 'T').duration).toBe(30 * S);
    s = run(s, splitClip('T', 10 * S, 'T2'));
    expect((clip(s, 'T') as TextClip).text.animOut.type).toBe('none');
    expect((clip(s, 'T2') as TextClip).text.animIn.type).toBe('none');
  });
});

describe('tracks, effects and fades', () => {
  it('adds and removes tracks but keeps at least one of each kind', () => {
    let s = run(doc(), addTrack('video', 'v2'), addTrack('audio', 'a2'));
    expect(s.project.tracks.map((t) => t.id)).toEqual(['track_v1', 'v2', 'track_a1', 'a2']);
    s = run(s, removeTrack('v2'));
    expect(() => run(s, removeTrack('track_v1'))).toThrow(/at least one/);
  });

  it('clamps effects and fades; fades shape gain', () => {
    const s = run(twoClips(), setEffects('A', { saturation: -3, blur: 2 }), setFades('A', { fadeIn: S, fadeOut: 2 * S }));
    expect(media(s, 'A').effects).toMatchObject({ saturation: -1, blur: 1 });
    const c = media(s, 'A');
    expect(fadeGain(c, 0)).toBe(0);
    expect(fadeGain(c, 0.5 * S)).toBeCloseTo(0.5);
    expect(fadeGain(c, 5 * S)).toBe(1);
    expect(fadeGain(c, 9 * S)).toBeCloseTo(0.5);
    expect(() => run(run(doc(), addAssets([asset('a', 'video', 1)])), insertText(title.spec, { at: 0, clipId: 'T' }), setEffects('T', { blur: 1 }))).toThrow(CommandError);
  });
});

describe('snapping', () => {
  it('finds edit points and snaps within a threshold', () => {
    const s = twoClips();
    expect(editPoints(s.project)).toEqual([0, 10 * S, 20 * S]);
    expect(editPoints(s.project, new Set(['B']))).toEqual([0, 10 * S]);
    expect(snapTo([0, 10 * S], 10.1 * S, 0.2 * S)).toBe(10 * S);
    expect(snapTo([0, 10 * S], 11 * S, 0.2 * S)).toBeNull();
  });
});
