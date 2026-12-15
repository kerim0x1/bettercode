// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useDictation } from "@/lib/use-dictation"
import { useVoiceStore } from "@/lib/voice-store"
import { HttpError } from "@/lib/errors/types"
import {
  createDeepgramAccessToken,
  getSettings,
  updateSettings,
} from "@/services/backend/coreApi"
import { VoiceSetupModal } from "./voice-setup-modal"

vi.mock("@/lib/errors", () => ({ handleError: vi.fn() }))
vi.mock("@/services/backend/coreApi", () => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  createDeepgramAccessToken: vi.fn(),
  getWsPort: async () => 4554,
}))
vi.mock("@/lib/local-speech/speech-engine", () => ({
  useLocalSpeechStore: Object.assign(() => null, {
    getState: () => ({ init: async () => {} }),
  }),
}))
vi.mock("./voice-mic-field", () => ({ VoiceMicField: () => null }))
vi.mock("./voice-language-picker", () => ({
  DeepgramLanguagePicker: () => null,
  LocalLanguagePicker: () => null,
}))

const stored = {
  deepgram_api_key: { configured: true, storage: "encrypted" },
  voice_engine: "deepgram",
  voice_language: "de",
}
const cleared = {
  ...stored,
  deepgram_api_key: { configured: false, storage: "encrypted" },
}
const close = vi.fn()
const start = vi.fn()
const connect = vi.fn()
const relayConnect = vi.fn()
const stopTrack = vi.fn()

function Setup() {
  const dictation = useDictation()
  return (
    <>
      <VoiceSetupModal
        open
        onOpenChange={close}
        onSaved={() => {
          start()
          void dictation.start({ onFinal: vi.fn(), onInterim: vi.fn() })
        }}
      />
      <output>{dictation.error}</output>
    </>
  )
}

describe("Deepgram setup", () => {
  let host: HTMLDivElement
  let root: Root
  const render = () => act(async () => root.render(<Setup />))
  const button = (text: string) =>
    Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === text
    )!
  const click = (text: string) => act(async () => button(text).click())
  const key = () =>
    document.querySelector<HTMLInputElement>('[aria-label="Deepgram API key"]')!
  const enter = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(key(), value)
      key().dispatchEvent(new Event("input", { bubbles: true }))
    })

  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal(
      "WebSocket",
      class {
        static CONNECTING = 0
        readyState = 0
        close = vi.fn()
        constructor(url: string, protocols?: string[]) {
          if (protocols) connect(protocols)
          else relayConnect(url)
        }
      }
    )
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => ({ getTracks: () => [{ stop: stopTrack }] }),
      },
    })
    vi.mocked(getSettings).mockResolvedValue(stored)
    vi.mocked(updateSettings).mockResolvedValue(stored)
    vi.mocked(createDeepgramAccessToken).mockResolvedValue({
      accessToken: "temporary",
      expiresIn: 30,
    })
    useVoiceStore.setState(useVoiceStore.getInitialState(), true)
    host = document.createElement("div")
    document.body.appendChild(host)
    root = createRoot(host)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    Reflect.deleteProperty(navigator, "mediaDevices")
    vi.unstubAllGlobals()
  })

  it("uses a fresh temporary token both immediately after replacement and after restarting", async () => {
    await render()
    expect(key().value).toBe("")
    expect(key().placeholder).toBe("Stored securely")
    await enter(" replacement-key ")
    await click("Save & start")
    expect(updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        deepgram_api_key: { set: "replacement-key" },
      })
    )
    expect(key().value).toBe("")
    expect(connect).toHaveBeenCalledWith(["bearer", "temporary"])

    await act(async () => root.render(null))
    useVoiceStore.setState(useVoiceStore.getInitialState(), true)
    vi.mocked(createDeepgramAccessToken).mockResolvedValueOnce({
      accessToken: "renewed",
      expiresIn: 30,
    })
    await render()
    expect(key().value).toBe("")
    await click("Save & start")
    expect(vi.mocked(updateSettings).mock.calls[1]?.[0]).not.toHaveProperty(
      "deepgram_api_key"
    )
    expect(connect).toHaveBeenLastCalledWith(["bearer", "renewed"])
  })

  it("allows undoing a pending removal without changing the saved key", async () => {
    await render()
    await click("Clear stored key")
    expect(key().placeholder).toBe("Pending removal")
    expect(document.body.textContent).toContain("Your microphone will stay off")
    await click("Keep saved key")
    expect(key().placeholder).toBe("Stored securely")
    expect(button("Save & start").disabled).toBe(false)
    expect(updateSettings).not.toHaveBeenCalled()
    expect(createDeepgramAccessToken).not.toHaveBeenCalled()
  })

  it("removes the stored key even after typing a replacement, without recording", async () => {
    vi.mocked(updateSettings).mockResolvedValueOnce(cleared)
    await render()
    await enter("unused-key")
    await click("Clear stored key")
    expect(key().value).toBe("")
    await click("Remove key")
    expect(updateSettings).toHaveBeenCalledWith({
      deepgram_api_key: { clear: true },
    })
    expect(close).toHaveBeenCalledWith(false)
    expect(start).not.toHaveBeenCalled()
    expect(createDeepgramAccessToken).not.toHaveBeenCalled()
    expect(useVoiceStore.getState().deepgramConfigured).toBe(false)
  })

  it("does not start if a previously saved key is no longer available", async () => {
    vi.mocked(updateSettings).mockResolvedValueOnce(cleared)
    await render()
    await click("Save & start")
    expect(close).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    expect(button("Add an API key").disabled).toBe(true)
    expect(useVoiceStore.getState().deepgramConfigured).toBe(false)
  })

  it("does not start after closing the setup during a save", async () => {
    let finish!: (settings: typeof stored) => void
    const pending = new Promise<typeof stored>((resolve) => {
      finish = resolve
    })
    vi.mocked(updateSettings).mockReturnValueOnce(pending)
    await render()
    await enter("replacement-key")
    await click("Save & start")
    expect(key().disabled).toBe(true)
    await act(async () => root.render(null))
    await act(async () => finish(stored))
    expect(start).not.toHaveBeenCalled()
    expect(createDeepgramAccessToken).not.toHaveBeenCalled()
  })

  it("retries loading and saving without losing the draft or starting too early", async () => {
    vi.mocked(getSettings).mockRejectedValueOnce(new Error("not ready"))
    vi.mocked(updateSettings).mockRejectedValueOnce(new Error("not writable"))
    await render()
    expect(key()).toBeNull()
    await click("Try again")
    await enter("new-key")
    await click("Save & start")
    expect(key().value).toBe("new-key")
    expect(close).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    await click("Save & start")
    expect(start).toHaveBeenCalledOnce()
    expect(key().value).toBe("")
  })

  it("uses the local speech relay only when the saved key cannot mint grants", async () => {
    vi.mocked(createDeepgramAccessToken).mockRejectedValueOnce(
      new HttpError("Denied", 403, "/settings/deepgram-token", {
        code: "deepgram_grant_forbidden",
      })
    )
    await render()
    await click("Save & start")
    expect(relayConnect).toHaveBeenCalledWith(
      "ws://127.0.0.1:4554/ws/deepgram?language=de"
    )
    expect(connect).not.toHaveBeenCalled()
    expect(useVoiceStore.getState().deepgramConfigured).toBe(true)
  })

  it("does not relay invalid keys", async () => {
    vi.mocked(createDeepgramAccessToken).mockRejectedValueOnce(
      new HttpError("Rejected", 400, "/settings/deepgram-token", {
        code: "deepgram_key_invalid",
      })
    )
    await render()
    await click("Save & start")
    expect(host.textContent).toContain("rejected the saved key")
    expect(relayConnect).not.toHaveBeenCalled()
    expect(connect).not.toHaveBeenCalled()
    expect(stopTrack).toHaveBeenCalledOnce()
  })

  it("keeps the saved state if granting a recording token fails", async () => {
    vi.mocked(createDeepgramAccessToken).mockRejectedValueOnce(
      new Error("private-upstream-data")
    )
    await render()
    await click("Save & start")
    expect(useVoiceStore.getState().deepgramConfigured).toBe(true)
    expect(host.textContent).toContain("saved key")
    expect(host.textContent).not.toContain("private-upstream-data")
    expect(stopTrack).toHaveBeenCalledOnce()
    expect(connect).not.toHaveBeenCalled()
  })
})
