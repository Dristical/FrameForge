/**
 * Built-in sound effects, synthesised from scratch (original, released as CC0 with FrameForge).
 * Deterministic: the same id always produces the same samples, so nothing binary is committed and a
 * project using a sound effect sounds identical on every machine.
 */

export interface SoundEffect { id: string; label: string; description: string; seconds: number }

export const SFX_RATE = 48000;

export const SOUND_EFFECTS: SoundEffect[] = [
  { id: 'whoosh', label: 'Whoosh', description: 'Air rushing past, for fast moves and transitions', seconds: 0.8 },
  { id: 'pop', label: 'Pop', description: 'Short bubbly pop for text and stickers', seconds: 0.15 },
  { id: 'click', label: 'Click', description: 'Crisp UI click', seconds: 0.05 },
  { id: 'ding', label: 'Ding', description: 'Bright bell for a reveal or a correct answer', seconds: 1.6 },
  { id: 'boom', label: 'Boom', description: 'Deep impact for a big moment', seconds: 1.4 },
  { id: 'riser', label: 'Riser', description: 'Tension building up to a drop', seconds: 2.5 },
  { id: 'drop', label: 'Drop', description: 'Falling pitch sweep', seconds: 0.9 },
  { id: 'chime', label: 'Chime', description: 'Two-note notification', seconds: 0.8 },
  { id: 'shutter', label: 'Shutter', description: 'Camera taking a photo', seconds: 0.25 },
  { id: 'glitch', label: 'Glitch', description: 'Digital stutter', seconds: 0.6 },
];

/** Small seeded PRNG (mulberry32) so noise is repeatable. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

/** State-variable band-pass filter with a per-sample centre frequency. */
function bandpass(input: Float32Array, freq: (i: number) => number, q: number): Float32Array {
  const out = new Float32Array(input.length);
  let low = 0, band = 0;
  for (let i = 0; i < input.length; i++) {
    const f = 2 * Math.sin((Math.PI * Math.min(freq(i), SFX_RATE / 6)) / SFX_RATE);
    low += f * band;
    const high = input[i]! - low - band / q;
    band += f * high;
    out[i] = band;
  }
  return out;
}

const env = (t: number, attack: number, decay: number) => (t < attack ? t / attack : Math.exp(-(t - attack) / decay));

function normalise(x: Float32Array, peak = 0.89): Float32Array {
  // Short fades at both ends so nothing clicks (1 ms in keeps attacks sharp), then normalise.
  const fin = Math.round(SFX_RATE * 0.001), fout = Math.min(x.length / 2, Math.round(SFX_RATE * 0.005));
  for (let i = 0; i < fin; i++) x[i] = x[i]! * (i / fin);
  for (let i = 0; i < fout; i++) x[x.length - 1 - i] = x[x.length - 1 - i]! * (i / fout);
  let m = 0;
  for (const v of x) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < x.length; i++) x[i] = (x[i]! / m) * peak;
  return x;
}

/** Mono samples at SFX_RATE for a built-in effect. */
export function synthesize(id: string): Float32Array {
  const def = SOUND_EFFECTS.find((s) => s.id === id);
  if (!def) throw new Error(`Unknown sound effect: ${id}`);
  const n = Math.round(def.seconds * SFX_RATE);
  const out = new Float32Array(n);
  const noise = rng(id.length * 7919 + id.charCodeAt(0));
  const T = (i: number) => i / SFX_RATE;
  switch (id) {
    case 'whoosh': {
      const raw = new Float32Array(n).map(() => noise());
      const sw = bandpass(raw, (i) => 300 + 2600 * Math.sin(Math.PI * (i / n)), 2.5);
      for (let i = 0; i < n; i++) out[i] = sw[i]! * Math.sin(Math.PI * (i / n)) ** 1.5;
      break;
    }
    case 'pop': {
      let ph = 0;
      for (let i = 0; i < n; i++) { const t = T(i); ph += (2 * Math.PI * (900 * Math.exp(-t * 30) + 250)) / SFX_RATE; out[i] = Math.sin(ph) * env(t, 0.002, 0.03); }
      break;
    }
    case 'click':
      for (let i = 0; i < n; i++) { const t = T(i); out[i] = (noise() * 0.6 + Math.sin(2 * Math.PI * 2200 * t)) * env(t, 0.0005, 0.006); }
      break;
    case 'ding': {
      const partials: Array<[number, number, number]> = [[1, 1, 0.9], [2.76, 0.5, 0.5], [5.4, 0.25, 0.3], [8.93, 0.12, 0.18]];
      for (let i = 0; i < n; i++) { const t = T(i); out[i] = partials.reduce((s, [r, a, d]) => s + a * Math.sin(2 * Math.PI * 1320 * r * t) * env(t, 0.002, d), 0); }
      break;
    }
    case 'boom': {
      let ph = 0;
      const rumble = bandpass(new Float32Array(n).map(() => noise()), () => 90, 0.8);
      for (let i = 0; i < n; i++) { const t = T(i); ph += (2 * Math.PI * (35 + 45 * Math.exp(-t * 6))) / SFX_RATE; out[i] = (Math.sin(ph) + rumble[i]! * 2.5) * env(t, 0.004, 0.35); }
      break;
    }
    case 'riser': {
      const raw = new Float32Array(n).map(() => noise());
      const sw = bandpass(raw, (i) => 400 + 5000 * (i / n) ** 2, 3);
      let ph = 0;
      for (let i = 0; i < n; i++) { const u = i / n; ph += (2 * Math.PI * (180 + 700 * u * u)) / SFX_RATE; out[i] = (sw[i]! * 1.5 + Math.sin(ph) * 0.4) * u ** 2; }
      break;
    }
    case 'drop': {
      let ph = 0;
      for (let i = 0; i < n; i++) { const u = i / n; ph += (2 * Math.PI * (1400 * Math.exp(-u * 3.5) + 60)) / SFX_RATE; out[i] = (Math.sin(ph) + 0.3 * Math.sin(ph * 2)) * (1 - u) ** 1.2; }
      break;
    }
    case 'chime':
      for (let i = 0; i < n; i++) {
        const t = T(i);
        const a = Math.sin(2 * Math.PI * 880 * t) * env(t, 0.003, 0.18);
        const b = t > 0.16 ? Math.sin(2 * Math.PI * 1318.5 * (t - 0.16)) * env(t - 0.16, 0.003, 0.25) : 0;
        out[i] = a + b;
      }
      break;
    case 'shutter':
      for (let i = 0; i < n; i++) { const t = T(i); out[i] = noise() * (env(t, 0.001, 0.012) + (t > 0.11 ? env(t - 0.11, 0.001, 0.02) * 0.8 : 0)); }
      break;
    case 'glitch': {
      let held = 0;
      for (let i = 0; i < n; i++) {
        if (i % 600 === 0) held = noise();
        const t = T(i);
        const gate = Math.floor(t * 40) % 3 !== 1 ? 1 : 0;
        const tone = Math.sign(Math.sin(2 * Math.PI * (300 + 900 * Math.abs(held)) * t));
        out[i] = (tone * 0.5 + Math.round(noise() * 4) / 4 * 0.5) * gate * (1 - t / def.seconds);
      }
      break;
    }
  }
  return normalise(out);
}

/** 16-bit PCM mono WAV. */
export function encodeWav(samples: Float32Array, rate = SFX_RATE): Uint8Array {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), true);
  return new Uint8Array(buf);
}
