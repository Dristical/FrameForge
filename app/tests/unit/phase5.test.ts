import { describe, expect, it } from 'vitest';
import {
  addAssets, detachAudio, insertClip, insertFreezeFrame, insertText, pasteClips, setClipMuted, setSpeed, splitClip, toggleKeyframe, trimClip,
} from '@core/commands';
import { CommandError, execute, type Command, type DocState } from '@core/history';
import type { MediaClip } from '@core/model';
import { parseProject, ProjectFileError, serializeProject } from '@core/projectFile';
import { renderPlan, type MediaLayer } from '@core/renderPlan';
import { TEXT_PRESETS } from '@core/text';
import { audibleClips, projectDuration } from '@core/timeline';
import { asset, doc, S } from './helpers';

const run = (s: DocState, ...cmds: Command[]) => cmds.reduce((acc, c) => execute(acc, c), s);
const clip = (s: DocState, id: string) => s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id) as MediaClip;
const base = () => run(doc(), addAssets([asset('a', 'video', 10), asset('b', 'video', 10), asset('img', 'image', 0), asset('mus', 'audio', 20)]),
  insertClip('a', { clipId: 'A' }), insertClip('b', { clipId: 'B' }));

describe('speed', () => {
  it('changes length, keeps the source range and ripples later clips', () => {
    const s = run(base(), setSpeed('A', 2));
    expect(clip(s, 'A')).toMatchObject({ speed: 2, duration: 5 * S, in: 0 });
    expect(clip(s, 'B').start).toBe(5 * S);
    // Source advances twice as fast.
    expect((renderPlan(s.project, 2 * S).layers[0] as MediaLayer).sourceUs).toBe(4 * S);
    const slow = run(base(), setSpeed('A', 0.5));
    expect(clip(slow, 'A').duration).toBe(20 * S);
    expect(projectDuration(slow.project)).toBe(30 * S);
  });

  it('clamps, rescales keyframes and refuses photos', () => {
    const s = run(base(), toggleKeyframe('A', 'x', 4 * S), setSpeed('A', 99));
    expect(clip(s, 'A').speed).toBe(4);
    expect(clip(s, 'A').transform.x.keyframes![0]!.t).toBe(1 * S);
    expect(() => run(base(), insertClip('img', { clipId: 'I' }), setSpeed('I', 2))).toThrow(CommandError);
  });

  it('trims and splits in source time', () => {
    let s = run(base(), setSpeed('A', 2)); // A: 0–5 s showing source 0–10 s
    expect(() => run(s, trimClip('A', 'end', 8 * S))).not.toThrow();
    expect(clip(run(s, trimClip('A', 'end', 8 * S)), 'A').duration).toBe(5 * S); // can't extend past source end
    s = run(s, trimClip('A', 'start', 1 * S));
    expect(clip(s, 'A')).toMatchObject({ in: 2 * S, start: 1 * S, duration: 4 * S });
    s = run(s, splitClip('A', 3 * S, 'A2'));
    expect(clip(s, 'A2')).toMatchObject({ in: 6 * S, speed: 2, duration: 2 * S });
  });
});

describe('mute and detach audio', () => {
  it('muting removes a clip from the mix', () => {
    expect(audibleClips(run(base(), setClipMuted('A', true)).project).map((x) => x.clip.id)).toEqual(['B']);
  });

  it('detaches audio to an audio track with the same timing and speed', () => {
    const s = run(base(), setSpeed('A', 2), detachAudio('A', 'AA'));
    const audio = clip(s, 'AA');
    expect(s.project.tracks.find((t) => t.clips.some((c) => c.id === 'AA'))!.kind).toBe('audio');
    expect(audio).toMatchObject({ assetId: 'a', start: 0, duration: 5 * S, speed: 2, muted: false });
    expect(clip(s, 'A').muted).toBe(true);
    expect(audibleClips(s.project).map((x) => x.clip.id).sort()).toEqual(['AA', 'B']);
    expect(() => run(s, detachAudio('A'))).toThrow(/muted/);
  });

  it('creates an audio track when the existing ones are busy', () => {
    const s = run(base(), insertClip('mus', { clipId: 'M' }), detachAudio('B', 'BA', 'a2'));
    expect(s.project.tracks.map((t) => t.id)).toEqual(['track_v1', 'track_a1', 'a2']);
  });
});

describe('freeze frame', () => {
  it('splits the clip and inserts a still, pushing the rest later', () => {
    const still = asset('frz', 'image', 0);
    const s = run(base(), toggleKeyframe('A', 'scale', 0), insertFreezeFrame('A', 4 * S, still, { freeze: 'F', right: 'A2' }));
    const v1 = s.project.tracks[0]!.clips.map((c) => [c.id, c.start / S, c.duration / S]);
    expect(v1).toEqual([['A', 0, 4], ['F', 4, 2], ['A2', 6, 6], ['B', 12, 10]]);
    expect(clip(s, 'F')).toMatchObject({ assetId: 'frz', muted: true });
    expect(clip(s, 'F').transform.scale.keyframes).toBeUndefined();
    expect(s.project.assets.frz).toBeDefined();
    expect(() => run(base(), insertFreezeFrame('A', 15 * S, still))).toThrow(CommandError);
  });
});

describe('paste', () => {
  it('pastes at the playhead, keeping relative timing and making room', () => {
    const src = base();
    const entries = [{ trackId: 'track_v1', clip: clip(src, 'A') }];
    const s = run(src, pasteClips(entries, 3 * S, ['P']));
    // 3 s is inside A → paste after A; B moves right to make room.
    expect(s.project.tracks[0]!.clips.map((c) => [c.id, c.start / S])).toEqual([['A', 0], ['P', 10], ['B', 20]]);
  });

  it('pastes text onto its track and media onto a track of the right kind', () => {
    let s = run(base(), insertText(TEXT_PRESETS[0]!.spec, { at: 0, clipId: 'T', newTrackId: 'tv2' }));
    s = run(s, pasteClips([{ trackId: 'tv2', clip: clip(s, 'T') as never }, { trackId: 'gone', clip: clip(s, 'B') }], 30 * S, ['T2', 'B2']));
    expect(s.project.tracks.find((t) => t.id === 'tv2')!.clips.map((c) => c.id)).toEqual(['T', 'T2']);
    expect(s.project.tracks[0]!.clips.at(-1)!.id).toBe('B2');
    expect(() => run(s, pasteClips([], 0))).toThrow(CommandError);
  });
});

describe('project files', () => {
  it('round-trips a project exactly', () => {
    const s = run(base(), setSpeed('B', 1.5), insertText(TEXT_PRESETS[1]!.spec, { at: S, clipId: 'T' }), toggleKeyframe('A', 'x', S));
    expect(parseProject(serializeProject(s.project))).toEqual(s.project);
  });

  it('rejects other files, damaged files and newer versions with clear messages', () => {
    expect(() => parseProject('not json')).toThrow(ProjectFileError);
    expect(() => parseProject('{"hello":1}')).toThrow("isn't a FrameForge project");
    const good = JSON.parse(serializeProject(base().project));
    expect(() => parseProject(JSON.stringify({ ...good, version: 999 }))).toThrow(/newer version/);
    good.project.tracks[0].clips[0].start = -5;
    expect(() => parseProject(JSON.stringify(good))).toThrow(/damaged \(project\.tracks\.0\.clips\.0\.start/);
    const orphan = JSON.parse(serializeProject(base().project));
    delete orphan.project.assets.a;
    expect(() => parseProject(JSON.stringify(orphan))).toThrow(/missing media a/);
  });
});
