/** Caption actions: import an .srt/.vtt file, add a caption at the playhead, export a track's captions. */
import { addCaption, importCaptions } from '@core/commands';
import { formatSubtitles, parseSubtitles, SubtitleError, type SubtitleFormat } from '@core/subtitles';
import type { Project, Track } from '@core/model';
import { useEditor } from '../state/editorStore';
import { toast } from '../state/toastStore';

const newId = (p: string) => `${p}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;

export async function importSubtitleFile(template?: string) {
  const r = await window.frameforge.importSubtitles();
  if (!r.ok) { toast.error(`Couldn't open subtitles: ${r.error.message}`); return; }
  if (!r.value) return;
  try {
    const cues = parseSubtitles(r.value.text);
    const trackId = newId('track');
    const { dispatch, select } = useEditor.getState();
    const ids = cues.map(() => newId('clip'));
    if (dispatch(importCaptions(cues, { newTrackId: trackId, ids, name: r.value.name.slice(0, 40) || undefined, template }))) {
      select([ids[0]!]);
      toast.success(`Imported ${cues.length} caption${cues.length === 1 ? '' : 's'}`);
    }
  } catch (err) {
    toast.error(err instanceof SubtitleError ? err.message : `Couldn't read that subtitle file: ${String(err)}`);
  }
}

/** Add an empty caption at the playhead on the given (or first) caption track and select it. */
export function addCaptionAtPlayhead(trackId?: string) {
  const { timeUs, dispatch, select } = useEditor.getState();
  const clipId = newId('clip');
  if (dispatch(addCaption(timeUs, 'New caption', { trackId, clipId, newTrackId: newId('track') }))) {
    select([clipId]);
    requestAnimationFrame(() => (document.querySelector('[aria-label="Caption text"]') as HTMLTextAreaElement | null)?.select());
  }
}

export const cuesOf = (track: Track) =>
  track.clips.filter((c) => c.type === 'text').map((c) => ({ start: c.start, end: c.start + c.duration, text: c.type === 'text' ? c.text.content : '' }));

export async function exportCaptions(project: Project, track: Track, format: SubtitleFormat) {
  const cues = cuesOf(track).filter((c) => c.text.trim());
  if (!cues.length) { toast.info('This caption track has no text to export'); return; }
  const r = await window.frameforge.saveSubtitles(formatSubtitles(cues, format), `${project.name} - ${track.name}`, format);
  if (!r.ok) toast.error(`Couldn't save subtitles: ${r.error.message}`);
  else if (r.value) toast.success(`Saved ${cues.length} captions as .${format}`);
}
