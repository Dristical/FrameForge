import { describe, expect, it } from 'vitest';
import { FORMAT_PRESETS, getPreset } from '@core/formats';
import { createProject, PROJECT_SCHEMA_VERSION } from '@core/project';

describe('project', () => {
  it('creates a project from each preset', () => {
    for (const p of FORMAT_PRESETS) {
      const project = createProject(p.id, { id: 'x', now: new Date(0) });
      expect(project.settings).toMatchObject({ width: p.width, height: p.height, formatId: p.id, sampleRate: 48000 });
      expect(project.version).toBe(PROJECT_SCHEMA_VERSION);
    }
  });
  it('applies a custom frame rate and trims the name', () => {
    const project = createProject('vertical', { fps: { num: 60, den: 1 }, name: '  Teaser ' });
    expect(project.settings.fps).toEqual({ num: 60, den: 1 });
    expect(project.name).toBe('Teaser');
  });
  it('falls back to a default name', () => {
    expect(createProject('square', { name: '   ' }).name).toBe('Untitled project');
  });
  it('keeps safe areas inside the frame', () => {
    for (const p of FORMAT_PRESETS) {
      expect(p.safeArea.left + p.safeArea.right).toBeLessThan(0.5);
      expect(p.safeArea.top + p.safeArea.bottom).toBeLessThan(0.5);
    }
  });
  it('rejects unknown presets', () => {
    expect(() => getPreset('cinema' as never)).toThrow();
  });
});
