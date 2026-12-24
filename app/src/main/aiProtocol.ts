/** Messages between the main process and the AI host utility process. */

interface Base { id: number }

export type AiRequest =
  | (Base & { task: 'tts'; text: string; voice: string; speed: number; out: string })
  | (Base & { task: 'translate'; texts: string[]; repo: string })
  | (Base & { task: 'matte'; input: string; output: string; width: number; height: number; fps: number; durationUs: number })
  | (Base & { task: 'subject'; input: string; fromUs: number; toUs: number; width: number; height: number; faces: boolean })
  | (Base & { task: 'track'; input: string; fromUs: number; toUs: number; width: number; height: number; fps: number; x: number; y: number; box: number })
  | (Base & { task: 'sync'; a: { path: string; fromUs: number; toUs: number }; b: { path: string; fromUs: number; toUs: number } });

export type AiRequestBody = AiRequest extends infer R ? (R extends Base ? Omit<R, 'id'> : never) : never;

export type AiResponse =
  | { id: number; type: 'progress'; progress: number }
  | { id: number; type: 'done'; result: unknown }
  | { id: number; type: 'error'; message: string };
