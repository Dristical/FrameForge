/**
 * Turning recognised words into caption cues. Words come from speech recognition with their own
 * times; cues break at sentence ends, long pauses, a length limit, or after a set number of words
 * (short, punchy captions are common in short-form video).
 */
import type { Micros } from './time';

export interface Word { text: string; start: Micros; end: Micros }

export interface CaptionCue { start: Micros; end: Micros; text: string; words: Word[] }

export type CaptionLength = 'single' | 'short' | 'line' | 'sentence';

const LIMITS: Record<CaptionLength, { words: number; chars: number; us: number }> = {
  single: { words: 1, chars: 40, us: 2_000_000 },
  short: { words: 3, chars: 24, us: 2_000_000 },
  line: { words: 8, chars: 42, us: 3_500_000 },
  sentence: { words: 16, chars: 84, us: 6_000_000 },
};

const PAUSE_US = 600_000;
const ENDS_SENTENCE = /[.!?…。！？]["')\]]*$/;
const ENDS_CLAUSE = /[,;:،、，]["')\]]*$/;

/** Clean words: trim, drop empties, keep times increasing and non-overlapping. */
export function tidyWords(words: Word[]): Word[] {
  const out: Word[] = [];
  for (const w of words) {
    const text = w.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const prev = out[out.length - 1];
    const start = Math.max(w.start, prev ? prev.end : 0);
    const end = Math.max(start + 1, w.end);
    // Punctuation that came out as its own token joins the word before it.
    if (prev && /^[.,!?;:…'")\]]+$/.test(text)) { prev.text += text; prev.end = Math.max(prev.end, end); continue; }
    out.push({ text, start, end });
  }
  return out;
}

export function groupWords(words: Word[], length: CaptionLength = 'line'): CaptionCue[] {
  const lim = LIMITS[length];
  const cues: CaptionCue[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (!cur.length) return;
    cues.push({ start: cur[0]!.start, end: cur[cur.length - 1]!.end, text: cur.map((w) => w.text).join(' '), words: cur });
    cur = [];
  };
  for (const w of tidyWords(words)) {
    const last = cur[cur.length - 1];
    if (last) {
      const chars = cur.reduce((n, x) => n + x.text.length + 1, 0) + w.text.length;
      const breakHere = w.start - last.end > PAUSE_US || cur.length >= lim.words || chars > lim.chars || w.end - cur[0]!.start > lim.us
        || ENDS_SENTENCE.test(last.text) || (length !== 'sentence' && ENDS_CLAUSE.test(last.text) && cur.length >= 2);
      if (breakHere) flush();
    }
    cur.push({ ...w });
  }
  flush();
  // Let each caption stay up until the next one (up to a short hold), so text doesn't flicker off between words.
  for (let i = 0; i < cues.length; i++) {
    const next = cues[i + 1];
    cues[i]!.end = Math.max(cues[i]!.end, Math.min(cues[i]!.end + 400_000, next ? next.start : Infinity));
  }
  return cues;
}

export const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;
