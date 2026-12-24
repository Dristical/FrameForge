/**
 * Optional local AI models. Nothing here ships with the app: each model downloads only when the
 * user turns its feature on, from a pinned Hugging Face revision (so the files can't change under
 * us). Weights are checked against SHA-256; small config files are pinned by revision and size.
 * Only licences that allow redistribution and commercial use are listed.
 *
 * Plain data and erasable TypeScript only: also loaded by scripts/fetch-models.ts under Node.
 */

export type ModelFeature = 'captions' | 'tts' | 'matte' | 'translate' | 'faces';

export interface ModelFile { path: string; size: number; sha256?: string }

export interface ModelInfo {
  id: string;
  feature: ModelFeature;
  label: string;
  description: string;
  repo: string;
  revision: string;
  licence: string;
  /** Attribution or notes shown next to the licence. */
  credit: string;
  files: ModelFile[];
  /** Translation only: source and target language codes. */
  pair?: [string, string];
}

const WHISPER = { repo: 'ggerganov/whisper.cpp', revision: '5359861c739e955e79d9a303bcbc70fb988958b1', licence: 'MIT', credit: 'OpenAI Whisper, converted for whisper.cpp by Georgi Gerganov' };

const opus = (from: string, to: string, revision: string, licence: string, files: ModelFile[]): ModelInfo => ({
  id: `opus-mt-${from}-${to}`, feature: 'translate', pair: [from, to],
  label: `${LANGUAGE_NAMES[from]} → ${LANGUAGE_NAMES[to]}`, description: 'Translates caption tracks',
  repo: `Xenova/opus-mt-${from}-${to}`, revision, licence, credit: 'OPUS-MT by Helsinki-NLP (University of Helsinki), ONNX export by Xenova',
  files,
});

export const LANGUAGE_NAMES: Record<string, string> = { en: 'English', es: 'Spanish', fr: 'French', de: 'German' };

/**
 * Spoken languages offered for auto captions (Whisper is multilingual; accuracy is best for widely
 * spoken languages and with the larger model).
 */
export const SPEECH_LANGUAGES: Record<string, string> = {
  auto: 'Auto-detect', en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', nl: 'Dutch',
  pl: 'Polish', tr: 'Turkish', ru: 'Russian', uk: 'Ukrainian', ar: 'Arabic', hi: 'Hindi', id: 'Indonesian', vi: 'Vietnamese',
  ja: 'Japanese', ko: 'Korean', zh: 'Chinese', sv: 'Swedish',
};

const marian = (cfg: number, tok: number, tokCfg: number, enc: [number, string], dec: [number, string], extra: Partial<Record<string, string>> = {}): ModelFile[] => [
  { path: 'config.json', size: cfg, sha256: extra.config },
  { path: 'generation_config.json', size: 293, sha256: extra.generation },
  { path: 'tokenizer.json', size: tok, sha256: extra.tokenizer },
  { path: 'tokenizer_config.json', size: tokCfg, sha256: extra.tokenizerConfig },
  { path: 'onnx/encoder_model_quantized.onnx', size: enc[0], sha256: enc[1] },
  { path: 'onnx/decoder_model_merged_quantized.onnx', size: dec[0], sha256: dec[1] },
];

/** Voices offered for text to speech (their files ship inside the kokoro-js package). */
export const KOKORO_VOICES: Array<{ id: string; label: string }> = [
  { id: 'af_heart', label: 'Heart (US, female)' }, { id: 'af_bella', label: 'Bella (US, female)' }, { id: 'af_nicole', label: 'Nicole (US, female, soft)' },
  { id: 'am_michael', label: 'Michael (US, male)' }, { id: 'am_fenrir', label: 'Fenrir (US, male, deep)' }, { id: 'am_puck', label: 'Puck (US, male, bright)' },
  { id: 'bf_emma', label: 'Emma (UK, female)' }, { id: 'bm_george', label: 'George (UK, male)' },
];

export const MODELS: ModelInfo[] = [
  {
    id: 'whisper-base', feature: 'captions', label: 'Speech recognition (standard)', description: 'Auto captions in 99 languages. Good accuracy; transcribes about 2–3× faster than playback on a 12-thread CPU.',
    ...WHISPER, files: [{ path: 'ggml-base.bin', size: 147951465, sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe' }],
  },
  {
    id: 'whisper-tiny', feature: 'captions', label: 'Speech recognition (fast)', description: 'Auto captions in 99 languages. Faster (about 4× playback speed on a 12-thread CPU), less accurate.',
    ...WHISPER, files: [{ path: 'ggml-tiny.bin', size: 77691713, sha256: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21' }],
  },
  {
    id: 'whisper-vad', feature: 'captions', label: 'Voice activity detection', description: 'Skips music and silence so captions don\'t invent words there.',
    repo: 'ggml-org/whisper-vad', revision: '9ffd54a1e1ee413ddf265af9913beaf518d1639b', licence: 'MIT', credit: 'Silero VAD by Silero Team, converted for whisper.cpp',
    files: [{ path: 'ggml-silero-v5.1.2.bin', size: 885098, sha256: '29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf' }],
  },
  {
    id: 'kokoro', feature: 'tts', label: 'Text to speech', description: 'Natural English voice-overs from text (8 voices).',
    repo: 'onnx-community/Kokoro-82M-v1.0-ONNX', revision: '1939ad2a8e416c0acfeecc08a694d14ef25f2231', licence: 'Apache-2.0', credit: 'Kokoro-82M by hexgrad, ONNX export by onnx-community',
    files: [
      { path: 'config.json', size: 44 }, { path: 'tokenizer.json', size: 3497 }, { path: 'tokenizer_config.json', size: 113 },
      { path: 'onnx/model_quantized.onnx', size: 92361116, sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478' },
    ],
  },
  {
    id: 'modnet', feature: 'matte', label: 'Background removal', description: 'Cuts people out of their background, no green screen needed.',
    repo: 'Xenova/modnet', revision: 'fa2fa546052fba4c08921230a26cc69a333fca12', licence: 'Apache-2.0', credit: 'MODNet by Zhanghan Ke et al., ONNX export by Xenova',
    files: [
      { path: 'config.json', size: 83 }, { path: 'preprocessor_config.json', size: 365 },
      { path: 'onnx/model.onnx', size: 25888640, sha256: '07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9' },
    ],
  },
  {
    id: 'yunet', feature: 'faces', label: 'Face detection', description: 'Finds faces so smart reframe keeps people in shot.',
    repo: 'opencv/face_detection_yunet', revision: '3cc26e7f1014a5ee5d74a42acee58bafc9d0a310', licence: 'MIT', credit: 'YuNet by Shiqi Yu et al. (OpenCV Zoo)',
    files: [{ path: 'face_detection_yunet_2023mar.onnx', size: 232589, sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4' }],
  },
  opus('en', 'es', '4b002a4c7edd54a7ced58877258b87f7efd3f892', 'Apache-2.0',
    marian(1468, 6262682, 282, [52899742, '03434edd1147e6c49e22066e9dc5888235e99cc35a6711d1c4ea5b06455d5da9'], [60212804, '58ee5ddd6e22d1693d8722b90c1486afb93700a4376cf28fd74175052ad530ae'])),
  opus('es', 'en', 'eadfd7c658a9d8929ac3b8e996b68a68e2c7d480', 'Apache-2.0',
    marian(1433, 6262682, 282, [52899742, 'c01e70f8455efc350831aa2af7ed187b16829241f0018ba07d1ba643a391bc18'], [60212804, '4cd91ab30240d295ce907b5100826031838c672005e57e524d711122d75605fa'])),
  opus('en', 'fr', '28726206f80896b90035bd99cccd5cc1e151f916', 'Apache-2.0',
    marian(1411, 5637839, 280, [50090398, '0a81bdba62f53223740a8c6c6f58e716eba8ea1f92dfa569caf27ed5e3b6a0f7'], [57381512, '333b244bce16023df04541c8cf9fd60aec9b0569da393c4b831d561897b0bda8'])),
  opus('fr', 'en', '6b166a182780e118c997879d0ad5be4b53671644', 'Apache-2.0',
    marian(1411, 5637839, 280, [50090398, 'e727cb26ac6bf816394c49671af69c9ae5798868fed1e40849872415dffc1772'], [57381512, '73bc7ac8e29c42e6f212ebcc29a2991d3646a04aabb642c0036aa54b40e4e1a9'])),
  opus('en', 'de', '1ca130c44c4c5441ef16d48aae521a424ab644f7', 'CC-BY-4.0',
    marian(1411, 5498450, 280, [49366942, '15834b45fabd2dfb8c6c029b3ca3e7289aeefd90ece798ce42bcf548d1bd3b8d'], [56652404, '8b46a825964cdd182fe47cc780f0fb87d357eae1f47cf20aa63c1c09be5b510c'])),
  opus('de', 'en', '399dfd68706739fffd503f876093e455ae268a06', 'Apache-2.0',
    marian(1376, 5498450, 280, [49366942, '4cedda8f8c89b72a42b3c6cd1e7a27f2de24457093e3bf80cb3e46829641fcd8'], [56652404, '4712800584b2d77c2f9e620bf29523e2b20b62f65ade5011ee01780e2b0ea5d3'])),
];

/** Checksums of small config / tokenizer files, recorded when they were first fetched at the pinned revision. */
const SMALL_FILE_SHA: Record<string, string> = {
  'kokoro/config.json': 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f',
  'kokoro/tokenizer.json': '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34',
  'kokoro/tokenizer_config.json': 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20',
  'modnet/config.json': 'e144d8af9b1f09649785c77f592a76bbc69504ae02e43700663b2a9f00d9c8a2',
  'modnet/preprocessor_config.json': '07d83634b1fdd20142ca6e3fe55ab92b558f56d1b0f005ff3a7926f1c9e1165d',
  'opus-mt-en-es/config.json': '499eae1f97eeba63172fc884f92fd727ae803b7ceb79c0f653aa4b011152af2f',
  'opus-mt-en-es/generation_config.json': 'b743baabb7da4c1a2f19fe558bd6b4c0c7c3b0762fcb5ca7a48fe5a2c2219803',
  'opus-mt-en-es/tokenizer.json': '285eb29e7155ee48851a77960797813f86a125f70d2c1a124f613f1fbd2b19c3',
  'opus-mt-en-es/tokenizer_config.json': 'dfb00189b823fb0f15464e9c4e68dd8594f5e5ef5f8dc497468a37741e73aa1f',
};
for (const m of MODELS) for (const f of m.files) f.sha256 ??= SMALL_FILE_SHA[`${m.id}/${f.path}`];


export const modelById = (id: string) => MODELS.find((m) => m.id === id);
export const modelSize = (m: ModelInfo) => m.files.reduce((s, f) => s + f.size, 0);
export const fileUrl = (m: ModelInfo, f: ModelFile) => `https://huggingface.co/${m.repo}/resolve/${m.revision}/${f.path}`;
