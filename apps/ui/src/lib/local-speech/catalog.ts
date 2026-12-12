/**
 * The speech-to-text models the voice setup offers, all Whisper exports
 * from Hugging Face's `onnx-community`, run by transformers.js on this
 * device. Sizes are the ONNX files of the chosen precision plus about 3 MB
 * of tokenizer and config files, as listed on Hugging Face in December 2026.
 */

/** Where the model runs: WebGPU when the GPU offers an adapter, else WASM. */
export interface SpeechRuntime {
  readonly device: "webgpu" | "wasm"
  /** The adapter supports `shader-f16`, so fp16 weights run on the GPU. */
  readonly fp16: boolean
}

export type SpeechDtype = "fp32" | "fp16" | "q8" | "q4"

export interface SpeechModelVariant {
  /** Stable name stored with a download: "gpu", "gpu-f16" or "cpu". */
  readonly key: string
  readonly device: SpeechRuntime["device"]
  readonly encoder: SpeechDtype
  readonly decoder: SpeechDtype
  readonly sizeMb: number
}

export interface LocalSpeechModel {
  /** Hugging Face repository, also the stored setting. */
  readonly id: string
  readonly name: string
  readonly tagline: string
  readonly englishOnly: boolean
  /** 1 (slow) to 5 (fast), on the GPU. */
  readonly speed: number
  /** 1 (rough) to 5 (best). */
  readonly accuracy: number
  /** Too slow for live text without a GPU. */
  readonly needsGpu?: boolean
  readonly gpu: SpeechModelVariant
  readonly gpuF16?: SpeechModelVariant
  readonly cpu: SpeechModelVariant
}

function variant(
  key: string,
  device: SpeechRuntime["device"],
  encoder: SpeechDtype,
  decoder: SpeechDtype,
  sizeMb: number
): SpeechModelVariant {
  return { key, device, encoder, decoder, sizeMb }
}

export const LOCAL_SPEECH_MODELS: ReadonlyArray<LocalSpeechModel> = [
  {
    id: "onnx-community/whisper-tiny",
    name: "Whisper Tiny",
    tagline: "Instant, for short notes",
    englishOnly: false,
    speed: 5,
    accuracy: 1,
    gpu: variant("gpu", "webgpu", "fp32", "q4", 117),
    cpu: variant("cpu", "wasm", "q8", "q8", 42),
  },
  {
    id: "onnx-community/whisper-base",
    name: "Whisper Base",
    tagline: "Fast and light, fine on any computer",
    englishOnly: false,
    speed: 4,
    accuracy: 2,
    gpu: variant("gpu", "webgpu", "fp32", "q4", 200),
    cpu: variant("cpu", "wasm", "q8", "q8", 76),
  },
  {
    id: "onnx-community/whisper-small",
    name: "Whisper Small",
    tagline: "Good accuracy in most languages",
    englishOnly: false,
    speed: 3,
    accuracy: 4,
    gpu: variant("gpu", "webgpu", "fp32", "q4", 562),
    cpu: variant("cpu", "wasm", "q8", "q8", 241),
  },
  {
    id: "onnx-community/whisper-large-v3-turbo",
    name: "Whisper Large v3 Turbo",
    tagline: "Best accuracy, close to human transcripts",
    englishOnly: false,
    speed: 2,
    accuracy: 5,
    needsGpu: true,
    gpu: variant("gpu", "webgpu", "q4", "q4", 728),
    gpuF16: variant("gpu-f16", "webgpu", "fp16", "q4", 1537),
    cpu: variant("cpu", "wasm", "q8", "q8", 1038),
  },
  {
    id: "onnx-community/whisper-base.en",
    name: "Whisper Base English",
    tagline: "Tuned for English, fast",
    englishOnly: true,
    speed: 4,
    accuracy: 3,
    gpu: variant("gpu", "webgpu", "fp32", "q4", 200),
    cpu: variant("cpu", "wasm", "q8", "q8", 76),
  },
  {
    id: "onnx-community/whisper-small.en",
    name: "Whisper Small English",
    tagline: "Tuned for English, very accurate",
    englishOnly: true,
    speed: 3,
    accuracy: 4,
    gpu: variant("gpu", "webgpu", "fp32", "q4", 562),
    cpu: variant("cpu", "wasm", "q8", "q8", 241),
  },
]

export function findLocalSpeechModel(
  id: string | null | undefined
): LocalSpeechModel | undefined {
  return LOCAL_SPEECH_MODELS.find((model) => model.id === id)
}

/** The precision this device runs the model in. */
export function modelVariant(
  model: LocalSpeechModel,
  runtime: SpeechRuntime
): SpeechModelVariant {
  if (runtime.device === "wasm") return model.cpu
  return runtime.fp16 && model.gpuF16 ? model.gpuF16 : model.gpu
}

/** The model the setup preselects: the best one that keeps live text fluent. */
export function recommendedModelId(runtime: SpeechRuntime): string {
  return runtime.device === "webgpu"
    ? "onnx-community/whisper-large-v3-turbo"
    : "onnx-community/whisper-base"
}

/** An English-only model can only transcribe English. */
export function modelSupportsLanguage(
  model: LocalSpeechModel,
  whisperLanguage: string | null
): boolean {
  return !model.englishOnly || whisperLanguage === "en"
}

export function formatModelSize(sizeMb: number): string {
  if (sizeMb >= 1000) return `${(sizeMb / 1024).toFixed(1)} GB`
  return `${Math.round(sizeMb)} MB`
}

export function formatBytes(bytes: number): string {
  return formatModelSize(bytes / (1024 * 1024))
}
