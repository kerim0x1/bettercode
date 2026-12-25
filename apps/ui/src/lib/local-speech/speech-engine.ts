/**
 * The window's side of local speech to text: which models are downloaded,
 * download progress, and the worker that holds the loaded model. The
 * worker starts on first use and stops after five idle minutes, so the
 * model's GPU memory is not held while nobody dictates.
 */

import { create } from "zustand"
import {
  findLocalSpeechModel,
  modelVariant,
  type LocalSpeechModel,
  type SpeechRuntime,
} from "./catalog"
import {
  deleteStoredModel,
  listManifests,
  saveManifest,
  storedModelBytes,
  type SpeechModelManifest,
} from "./model-db"
import type {
  SpeechWorkerRequest,
  SpeechWorkerResponse,
} from "./worker-protocol"

const IDLE_UNLOAD_MS = 5 * 60_000
const MB = 1024 * 1024
/** Progress reaches the store at most this often. */
const PROGRESS_INTERVAL_MS = 100

export interface ModelDownload {
  readonly loaded: number
  readonly total: number
}

interface LocalSpeechState {
  /** `null` until `init` has asked the GPU. */
  runtime: SpeechRuntime | null
  /** Finished downloads for this device's precision, by model id. */
  downloaded: Record<string, SpeechModelManifest>
  downloads: Record<string, ModelDownload>
  errors: Record<string, string>
  /** A downloaded model being loaded into memory for dictation. */
  preparing: string | null
  init(): Promise<SpeechRuntime>
  download(modelId: string): Promise<boolean>
  cancelDownload(modelId: string): void
  remove(modelId: string): Promise<void>
}

type NavigatorWithGpu = Navigator & {
  gpu?: {
    requestAdapter(options?: {
      powerPreference?: "high-performance" | "low-power"
    }): Promise<{ features: { has(name: string): boolean } } | null>
  }
}

async function detectRuntime(): Promise<SpeechRuntime> {
  const gpu = (navigator as NavigatorWithGpu).gpu
  if (!gpu) return { device: "wasm", fp16: false }
  try {
    const adapter = await gpu.requestAdapter({
      powerPreference: "high-performance",
    })
    if (!adapter) return { device: "wasm", fp16: false }
    return { device: "webgpu", fp16: adapter.features.has("shader-f16") }
  } catch {
    return { device: "wasm", fp16: false }
  }
}

// ── Worker client ──────────────────────────────────────────────────────

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never
type WorkerRequest = DistributiveOmit<SpeechWorkerRequest, "id">

interface Pending {
  readonly resolve: (response: SpeechWorkerResponse) => void
  readonly reject: (error: Error) => void
  readonly onProgress?: (file: string, loaded: number, total: number) => void
}

let worker: Worker | null = null
let nextRequestId = 1
const pending = new Map<number, Pending>()
/** The model loading or loaded in the worker. */
let loaded: { readonly model: string; readonly ready: Promise<void> } | null =
  null
let idleTimer: ReturnType<typeof setTimeout> | undefined

function stopWorker(reason: string): void {
  clearTimeout(idleTimer)
  worker?.terminate()
  worker = null
  loaded = null
  const error = new Error(reason)
  for (const request of pending.values()) request.reject(error)
  pending.clear()
}

function scheduleIdleStop(): void {
  clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    if (pending.size === 0) stopWorker("Speech model unloaded")
    else scheduleIdleStop()
  }, IDLE_UNLOAD_MS)
}

function ensureWorker(): Worker {
  if (worker) return worker
  const next = new Worker(new URL("./speech.worker.ts", import.meta.url), {
    type: "module",
    name: "local-speech",
  })
  next.onmessage = (event: MessageEvent<SpeechWorkerResponse>) => {
    const response = event.data
    const request = pending.get(response.id)
    if (!request) return
    if (response.type === "progress") {
      request.onProgress?.(response.file, response.loaded, response.total)
      return
    }
    pending.delete(response.id)
    if (response.type === "error") request.reject(new Error(response.message))
    else request.resolve(response)
  }
  next.onerror = (event) => {
    event.preventDefault()
    stopWorker(event.message || "The speech engine stopped")
  }
  worker = next
  return next
}

function send(
  message: WorkerRequest,
  transfer: Transferable[] = [],
  onProgress?: Pending["onProgress"]
): Promise<SpeechWorkerResponse> {
  const target = ensureWorker()
  const id = nextRequestId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress })
    target.postMessage({ ...message, id } as SpeechWorkerRequest, transfer)
  })
}

function loadModel(
  model: LocalSpeechModel,
  runtime: SpeechRuntime,
  onProgress?: Pending["onProgress"]
): Promise<void> {
  scheduleIdleStop()
  if (loaded?.model === model.id && !onProgress) return loaded.ready
  const variant = modelVariant(model, runtime)
  const ready = send(
    {
      type: "load",
      model: model.id,
      device: variant.device,
      encoder: variant.encoder,
      decoder: variant.decoder,
      englishOnly: model.englishOnly,
    },
    [],
    onProgress
  ).then(() => undefined)
  const current = { model: model.id, ready }
  loaded = current
  ready.catch(() => {
    if (loaded === current) loaded = null
  })
  return ready
}

// ── Store ──────────────────────────────────────────────────────────────

let initialized: Promise<SpeechRuntime> | null = null
const cancelled = new Set<string>()
const DOWNLOAD_CANCELLED = "Download cancelled"

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const next = { ...record }
  delete next[key]
  return next
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const useLocalSpeechStore = create<LocalSpeechState>((set, get) => ({
  runtime: null,
  downloaded: {},
  downloads: {},
  errors: {},
  preparing: null,

  init() {
    initialized ??= (async () => {
      const runtime = await detectRuntime()
      const manifests = await listManifests().catch(
        () => [] as SpeechModelManifest[]
      )
      const downloaded: Record<string, SpeechModelManifest> = {}
      for (const manifest of manifests) {
        const model = findLocalSpeechModel(manifest.model)
        if (model && modelVariant(model, runtime).key === manifest.variant) {
          downloaded[manifest.model] = manifest
        }
      }
      set({ runtime, downloaded })
      return runtime
    })()
    return initialized
  },

  async download(modelId) {
    const model = findLocalSpeechModel(modelId)
    if (!model || get().downloads[modelId]) return false
    const runtime = await get().init()
    const variant = modelVariant(model, runtime)
    const expected = variant.sizeMb * MB
    const files = new Map<string, { loaded: number; total: number }>()
    let reportedAt = 0
    cancelled.delete(modelId)
    set((state) => ({
      downloads: {
        ...state.downloads,
        [modelId]: { loaded: 0, total: expected },
      },
      errors: without(state.errors, modelId),
    }))
    const onProgress: Pending["onProgress"] = (file, loadedBytes, total) => {
      files.set(file, { loaded: loadedBytes, total })
      const now = performance.now()
      if (now - reportedAt < PROGRESS_INTERVAL_MS) return
      reportedAt = now
      let sum = 0
      let sumTotal = 0
      for (const entry of files.values()) {
        sum += entry.loaded
        sumTotal += entry.total
      }
      set((state) => ({
        downloads: {
          ...state.downloads,
          [modelId]: { loaded: sum, total: Math.max(expected, sumTotal) },
        },
      }))
    }
    // Cancelling another download stops the shared worker, so go on then.
    const load = (): Promise<void> =>
      loadModel(model, runtime, onProgress).catch((error: unknown) => {
        if (cancelled.has(modelId) || errorText(error) !== DOWNLOAD_CANCELLED)
          throw error
        return load()
      })
    try {
      await load()
      const manifest: SpeechModelManifest = {
        model: modelId,
        variant: variant.key,
        bytes: await storedModelBytes(modelId),
        completedAt: Date.now(),
      }
      await saveManifest(manifest)
      set((state) => ({
        downloaded: { ...state.downloaded, [modelId]: manifest },
      }))
      return true
    } catch (error) {
      if (!cancelled.has(modelId)) {
        set((state) => ({
          errors: { ...state.errors, [modelId]: errorText(error) },
        }))
      }
      return false
    } finally {
      set((state) => ({ downloads: without(state.downloads, modelId) }))
    }
  },

  cancelDownload(modelId) {
    if (!get().downloads[modelId]) return
    cancelled.add(modelId)
    // transformers.js has no abort; stopping the worker ends the fetches.
    // Files that finished stay stored and are reused next time.
    stopWorker(DOWNLOAD_CANCELLED)
  },

  async remove(modelId) {
    if (loaded?.model === modelId) stopWorker("Speech model removed")
    await deleteStoredModel(modelId)
    set((state) => ({
      downloaded: without(state.downloaded, modelId),
      errors: without(state.errors, modelId),
    }))
  },
}))

/** Loads a downloaded model for dictation, reporting it as `preparing`. */
export async function prepareSpeechModel(modelId: string): Promise<void> {
  const store = useLocalSpeechStore.getState()
  const runtime = await store.init()
  const model = findLocalSpeechModel(modelId)
  if (!model) throw new Error("Choose a speech model in the voice settings")
  if (!useLocalSpeechStore.getState().downloaded[modelId]) {
    throw new Error(`Download ${model.name} in the voice settings first`)
  }
  if (loaded?.model === modelId) return loaded.ready
  useLocalSpeechStore.setState({ preparing: modelId })
  try {
    await loadModel(model, runtime)
  } finally {
    if (useLocalSpeechStore.getState().preparing === modelId) {
      useLocalSpeechStore.setState({ preparing: null })
    }
  }
}

/** Transcribes 16 kHz audio with a model `prepareSpeechModel` loaded. */
export async function transcribeSpeech(
  modelId: string,
  audio: Float32Array,
  language: string | null
): Promise<string> {
  scheduleIdleStop()
  const response = await send(
    { type: "transcribe", model: modelId, audio, language },
    [audio.buffer as ArrayBuffer]
  )
  return response.type === "result" ? response.text : ""
}
