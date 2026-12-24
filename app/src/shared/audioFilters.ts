/**
 * FFmpeg audio filter chains for prepared audio. Pure functions, shared by main (which runs them)
 * and tests.
 */
import type { AudioTreatment } from './ipc';

/** Voice effects as FFmpeg filters. Pitch changes resample and then restore the tempo. */
export const VOICE_FILTERS: Record<Exclude<AudioTreatment['voice'], 'none'>, string> = {
  deep: 'aresample=48000,asetrate=38400,aresample=48000,atempo=1.25',
  chipmunk: 'aresample=48000,asetrate=67200,aresample=48000,atempo=0.714286',
  robot: "afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75",
  echo: 'aecho=0.8:0.85:180|360:0.45|0.25',
  radio: 'highpass=f=350,lowpass=f=3400,acompressor=threshold=0.1:ratio=6:makeup=2,acrusher=bits=12:mix=0.25',
  telephone: 'highpass=f=500,lowpass=f=2600,acrusher=bits=8:mix=0.3,volume=1.4',
  hall: 'aecho=0.8:0.7:60|110|170|240:0.4|0.32|0.26|0.2',
};

/**
 * "Enhance voice": cut rumble and hiss, light broadband noise reduction, tame mud, add presence,
 * then even out the level. A conventional speech chain, no model involved.
 */
export const ENHANCE_FILTER = 'highpass=f=80,lowpass=f=15000,afftdn=nr=10:nf=-45:tn=1,equalizer=f=250:t=q:w=1:g=-2,equalizer=f=3200:t=q:w=1.2:g=3,'
  + 'acompressor=threshold=-21dB:ratio=3:attack=8:release=160:makeup=3,alimiter=limit=0.95:level=false';

/** Filters in order: reverse → noise reduction → enhance → voice → tempo. */
export function audioFilterChain(t: AudioTreatment): string {
  const f: string[] = [];
  if (t.reverse) f.push('areverse');
  if (t.denoise > 0) f.push(`afftdn=nr=${(6 + t.denoise * 30).toFixed(1)}:nf=-40:tn=1`);
  if (t.enhance) f.push(ENHANCE_FILTER);
  if (t.voice !== 'none') f.push(VOICE_FILTERS[t.voice]);
  if (t.speed !== 1) f.push(atempoChain(t.speed));
  return f.join(',') || 'anull';
}

/** atempo accepts 0.5–2 per instance; chain instances for 0.25–4. */
export function atempoChain(speed: number): string {
  const parts: number[] = [];
  let rest = speed;
  while (rest > 2) { parts.push(2); rest /= 2; }
  while (rest < 0.5) { parts.push(0.5); rest /= 0.5; }
  parts.push(rest);
  return parts.map((p) => `atempo=${p.toFixed(6)}`).join(',');
}
