/**
 * The AI host: an Electron utility process that runs model inference and frame-heavy analysis
 * (text to speech, translation, background removal, face/motion subject finding, tracking, audio
 * sync), so the main process — which streams media to the preview — never stalls. It talks to
 * main over parentPort: one request in, progress events and one result out.
 *
 * Environment: FRAMEFORGE_MODEL_DIR (installed models), FRAMEFORGE_FFMPEG (ffmpeg binary).
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import type * as Ort from 'onnxruntime-node';
import { findOffset, SYNC_RATE } from '../core/sync';
import { trackPatch } from '../core/track';
import { encodeWav } from '../core/sfx';
import type { AiRequest, AiResponse } from './aiProtocol';

const MODEL_DIR = process.env.FRAMEFORGE_MODEL_DIR ?? '';
const FFMPEG = process.env.FRAMEFORGE_FFMPEG || 'ffmpeg';

const port = (process as unknown as { parentPort: { on(e: 'message', cb: (m: { data: AiRequest }) => void): void; postMessage(m: AiResponse): void } }).parentPort;
const send = (m: AiResponse) => port.postMessage(m);

port.on('message', ({ data: req }) => {
  void run(req).then(
    (result) => send({ id: req.id, type: 'done', result }),
    (err: unknown) => send({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) }),
  );
});

async function run(req: AiRequest): Promise<unknown> {
  const progress = (p: number) => send({ id: req.id, type: 'progress', progress: Math.min(1, Math.max(0, p)) });
  switch (req.task) {
    case 'tts': return tts(req.text, req.voice, req.speed, req.out);
    case 'translate': return translate(req.texts, req.repo, progress);
    case 'matte': return matte(req, progress);
    case 'subject': return subject(req, progress);
    case 'track': return track(req, progress);
    case 'sync': return sync(req);
  }
}

// ---------------------------------------------------------------- ffmpeg helpers

const ss = (fromUs: number, toUs: number) => ['-ss', (fromUs / 1e6).toFixed(6), '-t', ((toUs - fromUs) / 1e6).toFixed(6)];

/** Run ffmpeg and hand stdout to `onData` in chunks. */
function ffmpegRead(args: string[], onData: (b: Buffer) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...args], { windowsHide: true });
    let err = '';
    p.stdout.on('data', onData);
    p.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-2000); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`FFmpeg failed: ${err.trim().split('\n').pop()}`))));
  });
}

/** Decode frames of `w`×`h` with `channels` bytes per pixel, one callback per whole frame. */
async function frames(args: string[], w: number, h: number, channels: number, onFrame: (f: Uint8Array, i: number) => void | Promise<void>): Promise<number> {
  const size = w * h * channels;
  let buf: Buffer = Buffer.alloc(0), n = 0;
  const pending: Uint8Array[] = [];
  await ffmpegRead(args, (d) => {
    buf = buf.length ? Buffer.concat([buf, d]) : d;
    while (buf.length >= size) { pending.push(new Uint8Array(buf.subarray(0, size))); buf = buf.subarray(size); }
  });
  for (const f of pending) await onFrame(f, n++);
  return n;
}

const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

// ---------------------------------------------------------------- onnx

let ortMod: typeof Ort | null = null;
const sessions = new Map<string, Promise<Ort.InferenceSession>>();
async function session(file: string): Promise<Ort.InferenceSession> {
  ortMod ??= await import('onnxruntime-node');
  let s = sessions.get(file);
  if (!s) { s = ortMod.InferenceSession.create(file, { executionProviders: ['cpu'], graphOptimizationLevel: 'all' }); sessions.set(file, s); }
  return s;
}

// ---------------------------------------------------------------- text to speech

let kokoro: Promise<{ generate(text: string, o: { voice: string; speed: number }): Promise<{ audio: Float32Array; sampling_rate: number }> }> | null = null;
async function tts(text: string, voice: string, speed: number, out: string) {
  const { env } = await import('@huggingface/transformers');
  env.localModelPath = MODEL_DIR;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  kokoro ??= import('kokoro-js').then(({ KokoroTTS }) => KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' }) as never);
  const model = await kokoro;
  // Long texts are spoken sentence by sentence (the model's context is ~500 tokens).
  const parts = text.match(/[^.!?…]+[.!?…]*\s*/g)?.map((p) => p.trim()).filter(Boolean) ?? [text];
  const chunks: Float32Array[] = [];
  let rate = 24000;
  for (const part of parts) {
    const r = await model.generate(part, { voice, speed });
    rate = r.sampling_rate;
    chunks.push(r.audio, new Float32Array(Math.round(rate * 0.12)));
  }
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(total);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  await writeFile(out, encodeWav(all, rate));
  return { path: out, seconds: total / rate };
}

// ---------------------------------------------------------------- translation

const translators = new Map<string, Promise<(t: string) => Promise<string>>>();
async function translate(texts: string[], repo: string, progress: (p: number) => void) {
  const { env, pipeline } = await import('@huggingface/transformers');
  env.localModelPath = MODEL_DIR;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  let tr = translators.get(repo);
  if (!tr) {
    tr = pipeline('translation', repo, { dtype: 'q8', device: 'cpu' }).then((p) => async (t: string) => {
      const r = await (p as unknown as (x: string) => Promise<Array<{ translation_text: string }>>)(t);
      return r[0]?.translation_text ?? '';
    });
    translators.set(repo, tr);
  }
  const fn = await tr;
  const out: string[] = [];
  for (let i = 0; i < texts.length; i++) {
    out.push(texts[i]!.trim() ? (await fn(texts[i]!.replace(/\n/g, ' '))).trim() : '');
    progress((i + 1) / texts.length);
  }
  return out;
}

// ---------------------------------------------------------------- background removal

/**
 * Cut the subject out of every frame with MODNet and write a prepared file whose left half is the
 * colour and right half the matte (as grey), so one decoder keeps them in step.
 */
async function matte(req: Extract<AiRequest, { task: 'matte' }>, progress: (p: number) => void) {
  const s = await session(join(MODEL_DIR, 'Xenova', 'modnet', 'onnx', 'model.onnx'));
  const ort = ortMod!;
  const W = even(req.width), H = even(req.height);
  // Model input: 384 px on the short side (MODNet's reference is 512; 384 is ~2x faster and the matte
  // is up-sampled smoothly), both sides multiples of 32.
  const k = 384 / Math.min(W, H);
  const mw = Math.max(32, Math.round((W * k) / 32) * 32), mh = Math.max(32, Math.round((H * k) / 32) * 32);
  const input = new Float32Array(3 * mw * mh);
  const packed = Buffer.alloc(W * 2 * H * 3);
  const total = Math.max(1, Math.round((req.durationUs / 1e6) * req.fps));

  const enc = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W * 2}x${H}`, '-r', String(req.fps), '-i', '-',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', '-g', '15', '-bf', '0', '-movflags', '+faststart', '-y', req.output], { windowsHide: true });
  let encErr = '';
  enc.stderr.on('data', (d: Buffer) => { encErr = (encErr + d.toString()).slice(-2000); });
  const encDone = new Promise<void>((resolve, reject) => {
    enc.on('error', reject);
    enc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Encoding the cut-out failed: ${encErr.trim().split('\n').pop()}`))));
  });
  const write = (b: Buffer) => new Promise<void>((resolve, reject) => { enc.stdin.write(b, (e) => (e ? reject(e) : resolve())); });

  const inputName = s.inputNames[0]!, outputName = s.outputNames[0]!;
  await frames(['-i', req.input, '-an', '-vf', `scale=${W}:${H}:flags=bicubic,format=rgb24`, '-r', String(req.fps), '-f', 'rawvideo', '-'], W, H, 3, async (f, i) => {
    // Downscale (area average) and normalise to [-1, 1], NCHW.
    const plane = mw * mh;
    for (let y = 0; y < mh; y++) {
      const y0 = Math.floor((y * H) / mh), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * H) / mh));
      for (let x = 0; x < mw; x++) {
        const x0 = Math.floor((x * W) / mw), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * W) / mw));
        let r = 0, g = 0, b = 0, n = 0;
        for (let yy = y0; yy < y1; yy += 2) for (let xx = x0; xx < x1; xx += 2) { const o = (yy * W + xx) * 3; r += f[o]!; g += f[o + 1]!; b += f[o + 2]!; n++; }
        const o = y * mw + x;
        input[o] = r / n / 127.5 - 1; input[plane + o] = g / n / 127.5 - 1; input[2 * plane + o] = b / n / 127.5 - 1;
      }
    }
    const out = await s.run({ [inputName]: new ort.Tensor('float32', input, [1, 3, mh, mw]) });
    const a = out[outputName]!.data as Float32Array;
    // Pack: colour on the left, matte (bilinear up-sampled) on the right.
    for (let y = 0; y < H; y++) {
      const fy = Math.min(mh - 1, Math.max(0, ((y + 0.5) * mh) / H - 0.5));
      const ya = Math.floor(fy), yb = Math.min(mh - 1, ya + 1), ty = fy - ya;
      f.subarray(y * W * 3, (y + 1) * W * 3).forEach((v, j) => { packed[y * W * 6 + j] = v; });
      for (let x = 0; x < W; x++) {
        const fx = Math.min(mw - 1, Math.max(0, ((x + 0.5) * mw) / W - 0.5));
        const xa = Math.floor(fx), xb = Math.min(mw - 1, xa + 1), tx = fx - xa;
        const v = (a[ya * mw + xa]! * (1 - tx) + a[ya * mw + xb]! * tx) * (1 - ty) + (a[yb * mw + xa]! * (1 - tx) + a[yb * mw + xb]! * tx) * ty;
        const g = Math.round(Math.min(1, Math.max(0, v)) * 255);
        const o = y * W * 6 + W * 3 + x * 3;
        packed[o] = g; packed[o + 1] = g; packed[o + 2] = g;
      }
    }
    await write(packed);
    progress((i + 1) / total);
  });
  enc.stdin.end();
  await encDone;
  return { path: req.output };
}

// ---------------------------------------------------------------- subject finding (smart reframe)

const SUBJECT_FPS = 5;

interface Face { x: number; y: number; w: number; h: number; score: number }

/** YuNet decoding (as in OpenCV's FaceDetectorYN): per-stride score, box and landmarks. */
async function detectFaces(s: Ort.InferenceSession, bgr: Float32Array, w: number, h: number): Promise<Face[]> {
  const ort = ortMod!;
  const out = await s.run({ [s.inputNames[0]!]: new ort.Tensor('float32', bgr, [1, 3, h, w]) });
  const faces: Face[] = [];
  for (const stride of [8, 16, 32]) {
    const cls = out[`cls_${stride}`]!.data as Float32Array, obj = out[`obj_${stride}`]!.data as Float32Array, box = out[`bbox_${stride}`]!.data as Float32Array;
    const cols = Math.floor(w / stride), rows = Math.floor(h / stride);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const score = Math.sqrt(Math.min(1, Math.max(0, cls[i]!)) * Math.min(1, Math.max(0, obj[i]!)));
      if (score < 0.6) continue;
      const cx = (c + box[i * 4]!) * stride, cy = (r + box[i * 4 + 1]!) * stride;
      const bw = Math.exp(box[i * 4 + 2]!) * stride, bh = Math.exp(box[i * 4 + 3]!) * stride;
      faces.push({ x: cx, y: cy, w: bw, h: bh, score });
    }
  }
  // Non-maximum suppression.
  faces.sort((a, b) => b.score - a.score);
  const kept: Face[] = [];
  for (const f of faces) {
    const overlaps = kept.some((k) => {
      const ix = Math.max(0, Math.min(f.x + f.w / 2, k.x + k.w / 2) - Math.max(f.x - f.w / 2, k.x - k.w / 2));
      const iy = Math.max(0, Math.min(f.y + f.h / 2, k.y + k.h / 2) - Math.max(f.y - f.h / 2, k.y - k.h / 2));
      return (ix * iy) / (f.w * f.h + k.w * k.h - ix * iy) > 0.3;
    });
    if (!overlaps) kept.push(f);
  }
  return kept;
}

/** YuNet (2023mar) takes a fixed 640×640 input: frames are fitted into its top-left corner. */
const FACE_INPUT = 640;

async function subject(req: Extract<AiRequest, { task: 'subject' }>, progress: (p: number) => void) {
  const aspect = req.width / req.height;
  const sw = aspect >= 1 ? FACE_INPUT : even(FACE_INPUT * aspect), sh = aspect >= 1 ? even(FACE_INPUT / aspect) : FACE_INPUT;
  const fw = FACE_INPUT, fh = FACE_INPUT;
  const total = Math.max(1, Math.ceil(((req.toUs - req.fromUs) / 1e6) * SUBJECT_FPS));
  const samples: Array<{ t: number; x: number | null; y: number | null }> = [];
  let faceSession: Ort.InferenceSession | null = null;
  if (req.faces) faceSession = await session(join(MODEL_DIR, 'opencv', 'face_detection_yunet', 'face_detection_yunet_2023mar.onnx'));
  let facesFound = 0;
  let prev: Uint8Array | null = null;
  const motion: Array<{ x: number | null; y: number | null }> = [];
  await frames([...ss(req.fromUs, req.toUs), '-i', req.input, '-an', '-vf', `fps=${SUBJECT_FPS},scale=${sw}:${sh},pad=${fw}:${fh}:0:0,format=bgr24`, '-f', 'rawvideo', '-'], fw, fh, 3, async (f, i) => {
    const t = i / SUBJECT_FPS;
    let fx: number | null = null, fy: number | null = null;
    if (faceSession) {
      const plane = fw * fh, x = new Float32Array(3 * plane);
      for (let p = 0; p < plane; p++) { x[p] = f[p * 3]!; x[plane + p] = f[p * 3 + 1]!; x[2 * plane + p] = f[p * 3 + 2]!; }
      const faces = await detectFaces(faceSession, x, fw, fh);
      if (faces.length) {
        // Follow the biggest face; with several, aim between the two largest if they're close in size.
        faces.sort((a, b) => b.w * b.h - a.w * a.h);
        const [a, b] = faces;
        const both = b && b.w * b.h > 0.6 * a!.w * a!.h;
        fx = Math.min(1, (both ? (a!.x + b.x) / 2 : a!.x) / sw);
        fy = Math.min(1, (both ? (a!.y + b.y) / 2 : a!.y) / sh);
        facesFound++;
      }
    }
    // Motion centroid (every other pixel of the picture area) as the fallback subject.
    const gw = sw >> 1, gh = sh >> 1;
    const grey = new Uint8Array(gw * gh);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const p = (y * 2 * fw + x * 2) * 3;
      grey[y * gw + x] = (f[p]! * 29 + f[p + 1]! * 150 + f[p + 2]! * 77) >> 8;
    }
    let mx: number | null = null, my: number | null = null;
    if (prev) {
      let sx = 0, sy = 0, wsum = 0;
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        const d = Math.abs(grey[y * gw + x]! - prev[y * gw + x]!);
        if (d > 18) { sx += x * d; sy += y * d; wsum += d; }
      }
      if (wsum > gw * gh * 0.5) { mx = sx / wsum / gw; my = sy / wsum / gh; }
    }
    prev = grey;
    motion.push({ x: mx, y: my });
    samples.push({ t, x: fx, y: fy });
    progress((i + 1) / total);
  });
  // Faces in at least a fifth of the samples: use them. Otherwise follow motion.
  const useFaces = facesFound >= Math.max(1, samples.length * 0.2);
  const out = useFaces ? samples : samples.map((s, i) => ({ t: s.t, x: motion[i]!.x, y: motion[i]!.y }));
  return { method: useFaces ? 'faces' : 'motion', samples: out, width: req.width, height: req.height };
}

// ---------------------------------------------------------------- tracking

async function track(req: Extract<AiRequest, { task: 'track' }>, progress: (p: number) => void) {
  const aspect = req.width / req.height;
  const fw = even(aspect >= 1 ? 480 : 480 * aspect), fh = even(aspect >= 1 ? 480 / aspect : 480);
  const fps = Math.min(30, req.fps);
  const grey: Uint8Array[] = [];
  const total = Math.max(1, Math.ceil(((req.toUs - req.fromUs) / 1e6) * fps));
  await frames([...ss(req.fromUs, req.toUs), '-i', req.input, '-an', '-vf', `fps=${fps},scale=${fw}:${fh},format=gray`, '-f', 'rawvideo', '-'], fw, fh, 1, (f, i) => {
    grey.push(f);
    progress(((i + 1) / total) * 0.5);
  });
  const half = Math.max(6, Math.round((req.box * Math.min(fw, fh)) / 2));
  const pts = trackPatch(grey, fw, fh, { x: req.x * fw, y: req.y * fh }, { half, search: Math.max(12, Math.round(half * 1.2)) });
  progress(1);
  return {
    points: pts.map((p, i) => ({ t: req.fromUs + Math.round((i / fps) * 1e6), x: p.x / fw, y: p.y / fh })),
    lostAt: pts.length < grey.length ? req.fromUs + Math.round((pts.length / fps) * 1e6) : null,
  };
}

// ---------------------------------------------------------------- audio sync

async function pcm(path: string, fromUs: number, toUs: number): Promise<Float32Array> {
  const chunks: Buffer[] = [];
  await ffmpegRead([...ss(fromUs, toUs), '-i', path, '-vn', '-ac', '1', '-ar', String(SYNC_RATE), '-f', 'f32le', '-'], (d) => chunks.push(d));
  const b = Buffer.concat(chunks);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + Math.floor(b.byteLength / 4) * 4));
}

async function sync(req: Extract<AiRequest, { task: 'sync' }>) {
  const [a, b] = await Promise.all([pcm(req.a.path, req.a.fromUs, req.a.toUs), pcm(req.b.path, req.b.fromUs, req.b.toUs)]);
  const r = findOffset(a, b, 120);
  return { offsetUs: Math.round(r.offsetSec * 1e6), confidence: r.confidence };
}
