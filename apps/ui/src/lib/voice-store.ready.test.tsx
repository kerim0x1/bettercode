// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useLocalSpeechStore } from "./local-speech/speech-engine"
import { useVoiceReady, useVoiceStore } from "./voice-store"

vi.mock("@/lib/errors", () => ({ handleError: vi.fn() }))
vi.mock("@/services/backend/coreApi", () => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}))

function ReadyProbe() {
  const ready = useVoiceReady()
  return <output>{String(ready)}</output>
}

describe("useVoiceReady startup behavior", () => {
  let host: HTMLDivElement
  let root: Root
  let initSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    useVoiceStore.setState(useVoiceStore.getInitialState(), true)
    useLocalSpeechStore.setState(useLocalSpeechStore.getInitialState(), true)
    initSpy = vi
      .spyOn(useLocalSpeechStore.getState(), "init")
      .mockResolvedValue({ device: "wasm", fp16: false })
    host = document.createElement("div")
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it("skips local speech initialization on cold start when no local model is configured", async () => {
    await act(async () => root.render(<ReadyProbe />))
    expect(host.querySelector("output")?.textContent).toBe("false")
    expect(initSpy).not.toHaveBeenCalled()
  })

  it("skips local speech initialization when Deepgram is selected", async () => {
    useVoiceStore.setState({
      voiceEngine: "deepgram",
      deepgramReady: true,
      localModelId: "onnx-community/whisper-base",
    })
    await act(async () => root.render(<ReadyProbe />))
    expect(host.querySelector("output")?.textContent).toBe("true")
    expect(initSpy).not.toHaveBeenCalled()
  })

  it("initializes local speech once a local model is configured and reports readiness", async () => {
    await act(async () => root.render(<ReadyProbe />))
    expect(initSpy).not.toHaveBeenCalled()

    await act(async () => {
      useVoiceStore.setState({
        loaded: true,
        voiceEngine: "local",
        localModelId: "onnx-community/whisper-base",
      })
    })
    expect(initSpy).toHaveBeenCalledTimes(1)
    expect(host.querySelector("output")?.textContent).toBe("false")

    await act(async () => {
      useLocalSpeechStore.setState({
        downloaded: {
          "onnx-community/whisper-base": {
            model: "onnx-community/whisper-base",
            variant: "wasm-q8",
            bytes: 1024,
            completedAt: 1,
          },
        },
      })
    })
    expect(host.querySelector("output")?.textContent).toBe("true")
  })
})
