// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { VoiceMicField } from "./voice-mic-field"

vi.mock("@/components/ai-elements/audio-devices", () => ({
  useAudioDevices: () => ({
    devices: [],
    loading: true,
    hasPermission: true,
    loadDevices: vi.fn(),
  }),
}))

describe("Voice setup microphone preview", () => {
  let root: Root
  let host: HTMLDivElement
  const getUserMedia = vi.fn()
  const stop = vi.fn()
  const stream = { getTracks: () => [{ stop }] }
  const render = (active: boolean) =>
    act(async () =>
      root.render(<VoiceMicField value="" active={active} onChange={vi.fn()} />)
    )

  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    })
    host = document.createElement("div")
    root = createRoot(host)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    Reflect.deleteProperty(navigator, "mediaDevices")
    vi.unstubAllGlobals()
  })

  it("releases a stream granted after closing the preview", async () => {
    let grant!: (value: typeof stream) => void
    getUserMedia.mockImplementation(
      () =>
        new Promise((resolve) => {
          grant = resolve
        })
    )
    await render(true)
    await render(false)
    await act(async () => grant(stream))
    expect(stop).toHaveBeenCalledOnce()
  })

  it("releases the microphone if setting up the audio graph fails", async () => {
    getUserMedia.mockResolvedValue(stream)
    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          throw new Error("Audio unavailable")
        }
      }
    )
    await render(true)
    expect(stop).toHaveBeenCalledOnce()
    await render(false)
    expect(stop).toHaveBeenCalledOnce()
  })
})
