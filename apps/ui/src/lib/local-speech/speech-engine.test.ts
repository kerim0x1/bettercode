import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { LOCAL_SPEECH_MODELS, modelVariant } from "./catalog"
import { LocalDictationSession } from "./local-dictation-session"
import { startMicCapture } from "./mic-capture"
import { listManifests } from "./model-db"
import { useLocalSpeechStore } from "./speech-engine"
import type { SpeechWorkerRequest } from "./worker-protocol"

vi.mock("./mic-capture", () => ({ startMicCapture: vi.fn() }))
vi.mock("./model-db", () => ({
  deleteStoredModel: vi.fn(),
  listManifests: vi.fn(),
  saveManifest: vi.fn(),
  storedModelBytes: vi.fn().mockResolvedValue(1),
}))

const [first, second] = LOCAL_SPEECH_MODELS
const downloads = () => useLocalSpeechStore.getState().downloads

/** Like speech.worker.ts: one loaded model, and downloads that can wait. */
class FakeWorker {
  static holdLoads = false
  static held: Array<() => void> = []
  onmessage: ((event: { data: unknown }) => void) | null = null
  private model: string | null = null
  private stopped = false

  postMessage(request: SpeechWorkerRequest): void {
    const answer = (data: object) =>
      queueMicrotask(() => {
        if (!this.stopped)
          this.onmessage?.({ data: { ...data, id: request.id } })
      })
    if (request.type === "load") {
      const finish = () => {
        this.model = request.model
        answer({ type: "loaded" })
      }
      if (FakeWorker.holdLoads) FakeWorker.held.push(finish)
      else finish()
    } else if (this.model === request.model) {
      answer({ type: "result", text: "Hello there" })
    } else {
      answer({ type: "error", message: "The speech model changed" })
    }
  }

  terminate(): void {
    this.stopped = true
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("Worker", FakeWorker)
  vi.mocked(listManifests).mockResolvedValue([
    {
      model: first!.id,
      variant: modelVariant(first!, { device: "wasm", fp16: false }).key,
      bytes: 1,
      completedAt: 1,
    },
  ])
})
afterEach(() => {
  FakeWorker.holdLoads = false
  FakeWorker.held = []
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it("transcribes after a silence that unloaded the model", async () => {
  let push!: (chunk: Float32Array) => void
  vi.mocked(startMicCapture).mockImplementation(async ({ onChunk }) => {
    push = onChunk
    return { stop: () => {} }
  })
  const onFinal = vi.fn()
  const onError = vi.fn()
  const session = new LocalDictationSession({
    modelId: first!.id,
    language: null,
    deviceId: "",
    callbacks: { onInterim: () => {}, onFinal },
    onPhase: () => {},
    onError,
  })
  await session.start()
  await vi.advanceTimersByTimeAsync(6 * 60_000)

  for (let index = 0; index < 20; index++)
    push(new Float32Array(1_600).fill(index < 10 ? 0.2 : 0))
  await vi.advanceTimersByTimeAsync(100)

  expect(onError).not.toHaveBeenCalled()
  expect(onFinal).toHaveBeenCalledExactlyOnceWith("Hello there")
  session.cancel()
})

it("goes on with a download when another one is cancelled", async () => {
  FakeWorker.holdLoads = true
  const store = useLocalSpeechStore.getState()
  const kept = store.download(first!.id)
  const cancelled = store.download(second!.id)
  await vi.advanceTimersByTimeAsync(1)
  expect(Object.keys(downloads())).toHaveLength(2)

  store.cancelDownload(second!.id)
  expect(await cancelled).toBe(false)
  FakeWorker.held.at(-1)!()

  expect(await kept).toBe(true)
  expect(useLocalSpeechStore.getState().errors).toEqual({})
})
