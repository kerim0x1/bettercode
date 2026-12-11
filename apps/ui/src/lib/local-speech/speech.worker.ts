/**
 * Runs the local speech model off the main thread. One model is loaded at
 * a time; requests are answered in the order they arrive, which is also
 * the order transformers.js runs inference in.
 */

import {
  env,
  pipeline,
  type AutomaticSpeechRecognitionPipeline,
  type ProgressInfo,
} from "@huggingface/transformers"
import ortWasmFactoryUrl from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url"
import ortWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url"
import { speechModelCache } from "./model-db"
import type {
  SpeechWorkerRequest,
  SpeechWorkerResponse,
} from "./worker-protocol"

// Files come from Hugging Face and are kept in IndexedDB; the ONNX runtime
// ships with the app instead of loading from a CDN.
env.allowLocalModels = false
env.useBrowserCache = false
env.useCustomCache = true
env.customCache = speechModelCache
env.useWasmCache = false
const onnxWasm = env.backends.onnx.wasm
if (onnxWasm) onnxWasm.wasmPaths = { mjs: ortWasmFactoryUrl, wasm: ortWasmUrl }

interface WorkerScope {
  postMessage(message: SpeechWorkerResponse): void
  addEventListener(
    type: "message",
    listener: (event: MessageEvent<SpeechWorkerRequest>) => void
  ): void
}
const scope = self as unknown as WorkerScope

interface LoadedModel {
  readonly key: string
  readonly model: string
  readonly englishOnly: boolean
  readonly ready: Promise<AutomaticSpeechRecognitionPipeline>
}

let loaded: LoadedModel | null = null

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function createPipeline(
  request: Extract<SpeechWorkerRequest, { type: "load" }>
): Promise<AutomaticSpeechRecognitionPipeline> {
  const transcriber = (await pipeline(
    "automatic-speech-recognition",
    request.model,
    {
      device: request.device,
      dtype: {
        encoder_model: request.encoder,
        decoder_model_merged: request.decoder,
      },
      progress_callback: (info: ProgressInfo) => {
        if (info.status !== "progress") return
        scope.postMessage({
          type: "progress",
          id: request.id,
          file: info.file,
          loaded: info.loaded,
          total: info.total,
        })
      },
    }
  )) as AutomaticSpeechRecognitionPipeline
  // The first run compiles the GPU shaders; do it now, not on the first
  // words the user speaks.
  await transcriber(new Float32Array(16_000), { max_new_tokens: 1 })
  return transcriber
}

async function load(
  request: Extract<SpeechWorkerRequest, { type: "load" }>
): Promise<void> {
  const key = `${request.model}@${request.device}:${request.encoder}/${request.decoder}`
  if (loaded?.key !== key) {
    const previous = loaded
    loaded = {
      key,
      model: request.model,
      englishOnly: request.englishOnly,
      ready: createPipeline(request),
    }
    if (previous)
      void previous.ready.then((old) => old.dispose()).catch(() => {})
  }
  const current = loaded
  try {
    await current.ready
    scope.postMessage({ type: "loaded", id: request.id })
  } catch (error) {
    if (loaded === current) loaded = null
    scope.postMessage({
      type: "error",
      id: request.id,
      message: errorMessage(error),
    })
  }
}

async function transcribe(
  request: Extract<SpeechWorkerRequest, { type: "transcribe" }>
): Promise<void> {
  const current = loaded
  if (current?.model !== request.model) {
    scope.postMessage({
      type: "error",
      id: request.id,
      message: "The speech model changed while you were dictating",
    })
    return
  }
  try {
    const transcriber = await current.ready
    const options =
      current.englishOnly || !request.language
        ? {}
        : { language: request.language, task: "transcribe" }
    const output = await transcriber(request.audio, options)
    const text = (Array.isArray(output) ? output : [output])
      .map((part) => part.text)
      .join(" ")
      .trim()
    scope.postMessage({ type: "result", id: request.id, text })
  } catch (error) {
    scope.postMessage({
      type: "error",
      id: request.id,
      message: errorMessage(error),
    })
  }
}

scope.addEventListener("message", (event) => {
  const request = event.data
  if (request.type === "load") void load(request)
  else void transcribe(request)
})
