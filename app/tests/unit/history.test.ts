import { describe, expect, it } from 'vitest';
import { addAssets, insertClip, renameProject, setClipVolume, splitClip } from '@core/commands';
import { MAX_HISTORY, execute, redo, redoLabel, undo, undoLabel } from '@core/history';
import { asset, doc, S } from './helpers';

describe('history', () => {
  it('undoes and redoes back to identical documents', () => {
    const s0 = execute(doc(), addAssets([asset('v', 'video', 10)]));
    const s1 = execute(s0, insertClip('v', { clipId: 'a' }));
    const s2 = execute(s1, splitClip('a', 4 * S, 'b'));
    expect(undoLabel(s2.history)).toBe('Split clip');
    const u = undo(undo(s2));
    expect(u.project).toEqual(s0.project);
    expect(redoLabel(u.history)).toBe('Add clip');
    expect(redo(redo(u)).project).toEqual(s2.project);
  });
  it('a new edit clears the redo stack', () => {
    const s = undo(execute(doc(), renameProject('A')));
    expect(execute(s, renameProject('B')).history.future).toHaveLength(0);
  });
  it('failed commands change nothing', () => {
    const s = doc();
    expect(() => execute(s, insertClip('missing'))).toThrow();
    expect(s.history.past).toHaveLength(0);
  });
  it('no-op commands add no history', () => {
    const s = execute(doc(), renameProject('Untitled project'));
    expect(s.history.past).toHaveLength(0);
  });
  it('merges rapid edits with the same key into one undo step', () => {
    let s = execute(execute(doc(), addAssets([asset('v', 'video', 10)])), insertClip('v', { clipId: 'a' }));
    s = execute(s, setClipVolume('a', 0.9), 1000);
    s = execute(s, setClipVolume('a', 0.5), 1200);
    s = execute(s, setClipVolume('a', 0.2), 1400);
    expect(s.history.past).toHaveLength(3);
    expect((undo(s).project.tracks[0]!.clips[0] as { volume: number }).volume).toBe(1);
    s = execute(s, setClipVolume('a', 0.7), 5000); // outside the window → new step
    expect(s.history.past).toHaveLength(4);
  });
  it('caps history length', () => {
    let s = doc();
    for (let i = 0; i < MAX_HISTORY + 20; i++) s = execute(s, renameProject(`n${i}`), i * 10_000);
    expect(s.history.past).toHaveLength(MAX_HISTORY);
  });
});
