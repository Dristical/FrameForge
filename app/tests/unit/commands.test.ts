import { describe, expect, it } from 'vitest';
import {
  addAssets, deleteClips, insertClip, moveClip, removeAsset, renameProject, setClipVolume, setTrackFlag,
  splitAllAt, splitClip, trimClip,
} from '@core/commands';
import { CommandError, execute, type DocState } from '@core/history';
import type { MediaClip } from '@core/model';
import { renderPlan } from '@core/renderPlan';
import { audibleClips, projectDuration } from '@core/timeline';
import { asset, doc, S } from './helpers';

const run = (s: DocState, ...cmds: Parameters<typeof execute>[1][]) => cmds.reduce((acc, c) => execute(acc, c), s);
const v1 = (s: DocState) => s.project.tracks[0]!.clips as MediaClip[];
const a1 = (s: DocState) => s.project.tracks[1]!.clips as MediaClip[];
const frame30 = Math.round(S / 30);

function withMedia() {
  return run(doc(), addAssets([asset('vid', 'video', 10), asset('img', 'image', 0), asset('song', 'audio', 30)]));
}

describe('addAssets / removeAsset', () => {
  it('adds media without duplicating ids', () => {
    let s = withMedia();
    s = run(s, addAssets([asset('vid', 'video', 99)]));
    expect(Object.keys(s.project.assets)).toHaveLength(3);
    expect(s.project.assets.vid!.media.durationUs).toBe(10 * S);
  });
  it('removing media also removes its clips', () => {
    const s = run(withMedia(), insertClip('vid'), insertClip('img'), removeAsset('vid'));
    expect(s.project.assets.vid).toBeUndefined();
    expect(v1(s).map((c) => c.assetId)).toEqual(['img']);
  });
});

describe('insertClip', () => {
  it('appends to the right track kind with natural durations', () => {
    const s = run(withMedia(), insertClip('vid'), insertClip('img'), insertClip('song'));
    expect(v1(s).map((c) => [c.assetId, c.start, c.duration])).toEqual([['vid', 0, 10 * S], ['img', 10 * S, 5 * S]]);
    expect(a1(s)).toHaveLength(1);
    expect(projectDuration(s.project)).toBe(30 * S);
  });
  it('ripple-inserts at a clip edge instead of overwriting', () => {
    let s = run(withMedia(), insertClip('vid'), insertClip('img'));
    s = run(s, insertClip('img', { at: 2 * S, clipId: 'new' })); // inside first half of vid → before it
    expect(v1(s).map((c) => [c.id === 'new' ? 'new' : c.assetId, c.start])).toEqual([['new', 0], ['vid', 5 * S], ['img', 15 * S]]);
    s = run(s, insertClip('img', { at: 14 * S, clipId: 'late' })); // second half of vid → after it
    expect(v1(s).find((c) => c.id === 'late')!.start).toBe(15 * S);
  });
  it('rejects audio on a video track', () => {
    expect(() => run(withMedia(), insertClip('song', { trackId: 'track_v1' }))).toThrow(CommandError);
  });
  it('floors odd source durations to whole frames', () => {
    const s = run(doc(), addAssets([{ ...asset('odd', 'video', 0), media: { durationUs: 5_015_510, hasVideo: true, hasAudio: true } }]), insertClip('odd'));
    expect(v1(s)[0]!.duration).toBe(5 * S);
  });
});

describe('moveClip', () => {
  it('moves and snaps to the frame grid', () => {
    const s = run(withMedia(), insertClip('img', { clipId: 'c' }), moveClip('c', 20 * S + 1234));
    expect(v1(s)[0]!.start).toBe(20 * S);
  });
  it('rejects overlaps and leaves the document unchanged', () => {
    const s = run(withMedia(), insertClip('vid', { clipId: 'a' }), insertClip('img', { clipId: 'b' }));
    expect(() => run(s, moveClip('b', 3 * S))).toThrow(/overlap/);
    expect(v1(s).map((c) => c.start)).toEqual([0, 10 * S]);
  });
  it('rejects moving video to an audio track', () => {
    const s = run(withMedia(), insertClip('vid', { clipId: 'a' }));
    expect(() => run(s, moveClip('a', 0, 'track_a1'))).toThrow(CommandError);
  });
});

describe('trimClip', () => {
  it('trims the start and advances the source in-point', () => {
    const s = run(withMedia(), insertClip('vid', { clipId: 'a' }), trimClip('a', 'start', 2 * S));
    expect(v1(s)[0]).toMatchObject({ start: 2 * S, in: 2 * S, duration: 8 * S });
  });
  it('cannot extend past the source media', () => {
    let s = run(withMedia(), insertClip('vid', { clipId: 'a' }), trimClip('a', 'end', 50 * S));
    expect(v1(s)[0]!.duration).toBe(10 * S);
    s = run(s, trimClip('a', 'start', -5 * S));
    expect(v1(s)[0]).toMatchObject({ start: 0, in: 0 });
  });
  it('stops at the neighbouring clip', () => {
    const s = run(withMedia(), insertClip('img', { clipId: 'a' }), insertClip('img', { clipId: 'b' }), trimClip('a', 'end', 9 * S));
    expect(v1(s)[0]!.duration).toBe(5 * S);
  });
  it('keeps at least one frame', () => {
    const s = run(withMedia(), insertClip('vid', { clipId: 'a' }), trimClip('a', 'end', 0));
    expect(v1(s)[0]!.duration).toBe(frame30);
  });
  it('lets images grow freely', () => {
    const s = run(withMedia(), insertClip('img', { clipId: 'a' }), trimClip('a', 'end', 60 * S));
    expect(v1(s)[0]!.duration).toBe(60 * S);
  });
});

describe('splitClip', () => {
  it('splits into two contiguous clips with correct in-points', () => {
    const s = run(withMedia(), insertClip('vid', { clipId: 'a' }), trimClip('a', 'start', 1 * S), splitClip('a', 4 * S, 'b'));
    expect(v1(s).map((c) => [c.id, c.start, c.in, c.duration])).toEqual([['a', S, S, 3 * S], ['b', 4 * S, 4 * S, 6 * S]]);
  });
  it('refuses to split at the very edge', () => {
    const s = run(withMedia(), insertClip('vid', { clipId: 'a' }));
    expect(() => run(s, splitClip('a', 0))).toThrow(CommandError);
    expect(() => run(s, splitClip('a', 10 * S))).toThrow(CommandError);
  });
  it('splitAllAt cuts every track under the playhead', () => {
    const s = run(withMedia(), insertClip('vid'), insertClip('song'), splitAllAt(6 * S));
    expect(v1(s)).toHaveLength(2);
    expect(a1(s)).toHaveLength(2);
    expect(() => run(s, splitAllAt(100 * S))).toThrow(/no clip/);
  });
});

describe('deleteClips', () => {
  it('leaves a gap by default', () => {
    const s = run(withMedia(), insertClip('vid', { clipId: 'a' }), insertClip('img', { clipId: 'b' }), deleteClips(['a']));
    expect(v1(s).map((c) => c.start)).toEqual([10 * S]);
  });
  it('ripple delete closes gaps, including multiple selections', () => {
    const s = run(withMedia(),
      insertClip('img', { clipId: 'a' }), insertClip('img', { clipId: 'b' }), insertClip('img', { clipId: 'c' }), insertClip('img', { clipId: 'd' }),
      deleteClips(['a', 'c'], true));
    expect(v1(s).map((c) => [c.id, c.start])).toEqual([['b', 0], ['d', 5 * S]]);
  });
});

describe('volume, flags, rename', () => {
  it('clamps volume', () => {
    const s = run(withMedia(), insertClip('vid', { clipId: 'a' }), setClipVolume('a', 9));
    expect(v1(s)[0]!.volume).toBe(4);
  });
  it('muted and hidden tracks drop out of evaluation', () => {
    let s = run(withMedia(), insertClip('vid'), insertClip('song'));
    expect(renderPlan(s.project, S).layers).toHaveLength(1);
    expect(audibleClips(s.project)).toHaveLength(2);
    s = run(s, setTrackFlag('track_v1', 'hidden', true), setTrackFlag('track_a1', 'muted', true));
    expect(renderPlan(s.project, S).layers).toHaveLength(0);
    expect(audibleClips(s.project).map((l) => l.track.id)).toEqual(['track_v1']);
  });
  it('renames', () => {
    expect(run(doc(), renameProject('Teaser')).project.name).toBe('Teaser');
  });
});

describe('renderPlan source mapping', () => {
  it('maps timeline time to source time', () => {
    const s = run(withMedia(), insertClip('img'), insertClip('vid', { clipId: 'v' }), trimClip('v', 'start', 7 * S));
    const layer = renderPlan(s.project, 8 * S).layers[0]!;
    expect(layer).toMatchObject({ kind: 'media', clipId: 'v', sourceUs: 3 * S });
  });
});
