/** Helpers for FFmpeg's whisper filter (pure: unit-tested). */
import type { RecognisedWord } from '../shared/ipc';

/** Quote a path for an FFmpeg filter option (Windows drive colons and quotes escaped). */
export const filterPath = (p: string) => `'${p.replace(/\\/g, '/').replace(/'/g, "'\\''").replace(/:/g, '\\:')}'`;

/** Parse whisper's JSON lines (times in ms) into words at source times. */
export function parseWhisperJson(text: string, fromUs: number): RecognisedWord[] {
  const words: RecognisedWord[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const j = JSON.parse(line) as { start?: number; end?: number; text?: string };
      const t = (j.text ?? '').trim();
      // whisper.cpp marks non-speech as [MUSIC], (laughs), ♪ …: not words.
      if (!t || /^[[(♪*].*[\])♪*]$/.test(t)) continue;
      words.push({ text: t, start: fromUs + Math.round((j.start ?? 0) * 1000), end: fromUs + Math.round((j.end ?? 0) * 1000) });
    } catch { /* a partial line: skip */ }
  }
  return words;
}
