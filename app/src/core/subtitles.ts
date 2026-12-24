/**
 * SubRip (.srt) and WebVTT (.vtt) reading and writing. Times are integer microseconds.
 * Parsing is lenient about what real files contain (BOMs, CRLF, missing cue numbers, VTT cue
 * settings, styling tags) and strict about times: a cue without a valid time line is skipped.
 */
import type { Micros } from './time';

export interface Cue {
  start: Micros;
  end: Micros;
  text: string;
}

export type SubtitleFormat = 'srt' | 'vtt';

export class SubtitleError extends Error {}

/** Biggest subtitle file accepted (plenty for feature-length subtitles). */
export const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;

// hh:mm:ss,mmm (SRT) or [hh:]mm:ss.mmm (VTT); both separators accepted in either format.
const TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;
const TIME_LINE = new RegExp(`^\\s*${TIME.source}\\s*-->\\s*${TIME.source}`);

function toUs(h: string | undefined, m: string, s: string, frac: string): Micros {
  const ms = Number(frac.padEnd(3, '0'));
  return ((Number(h ?? 0) * 60 + Number(m)) * 60 + Number(s)) * 1_000_000 + ms * 1000;
}

/** Remove markup that subtitle files use for styling (<i>, <b>, <font …>, <c.x>, {\an8}, VTT voice tags). */
function cleanText(text: string): string {
  return text
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/<\d{1,2}:\d{2}[^>]*>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
}

/** Parse SRT or VTT text (format detected from the content). Returns cues sorted by start time. */
export function parseSubtitles(input: string): Cue[] {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = text.split(/\n\s*\n/);
  const cues: Cue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const timeIdx = lines.findIndex((l) => TIME_LINE.test(l));
    if (timeIdx < 0 || timeIdx > 1) continue; // WEBVTT header, NOTE, STYLE and REGION blocks have no time line
    const m = TIME_LINE.exec(lines[timeIdx]!)!;
    const start = toUs(m[1], m[2]!, m[3]!, m[4]!);
    const end = toUs(m[5], m[6]!, m[7]!, m[8]!);
    const body = cleanText(lines.slice(timeIdx + 1).join('\n'));
    if (end <= start || !body) continue;
    cues.push({ start, end, text: body });
  }
  if (!cues.length) throw new SubtitleError('No subtitles were found in this file. FrameForge reads SubRip (.srt) and WebVTT (.vtt).');
  return cues.sort((a, b) => a.start - b.start);
}

function fmt(us: Micros, sep: ',' | '.'): string {
  const ms = Math.round(us / 1000);
  const h = Math.floor(ms / 3_600_000), m = Math.floor(ms / 60_000) % 60, s = Math.floor(ms / 1000) % 60;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)}${sep}${p(ms % 1000, 3)}`;
}

export function formatSubtitles(cues: readonly Cue[], format: SubtitleFormat): string {
  const sep = format === 'srt' ? ',' : '.';
  const body = cues
    .filter((c) => c.end > c.start && c.text.trim())
    .map((c, i) => `${format === 'srt' ? `${i + 1}\n` : ''}${fmt(c.start, sep)} --> ${fmt(c.end, sep)}\n${c.text.trim()}`)
    .join('\n\n');
  return format === 'vtt' ? `WEBVTT\n\n${body}\n` : `${body}\n`;
}

/**
 * Make cues fit one timeline track: overlapping cues are cut back so the earlier one ends where the
 * next begins, and cues starting at the same time are merged into one.
 */
export function sequentialCues(cues: readonly Cue[]): Cue[] {
  const out: Cue[] = [];
  for (const c of [...cues].sort((a, b) => a.start - b.start)) {
    const prev = out[out.length - 1];
    if (prev && c.start <= prev.start) { prev.text += `\n${c.text}`; prev.end = Math.max(prev.end, c.end); continue; }
    if (prev && prev.end > c.start) prev.end = c.start;
    out.push({ ...c });
  }
  return out;
}
