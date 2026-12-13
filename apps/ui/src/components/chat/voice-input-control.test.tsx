// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useVoiceInput } from "@/hooks/use-voice-input"
import { watchMicrophoneLevel } from "@/lib/dictation-meter"
import { useComposerVoice, VoiceInputControl } from "./voice-input-control"

const mic = vi.hoisted(() => ({
  onChunk: (_chunk: Float32Array) => {},
  open: vi.fn(),
  stop: vi.fn(),
  transcribe: vi.fn(async () => "keep this"),
}))

vi.mock("@/lib/voice-store", () => ({
  useVoiceReady: () => true,
  useVoiceStore: {
    getState: () => ({
      init: async () => {},
      voiceEngine: "local",
      localModelId: "test",
      voiceLanguage: "en",
      micDeviceId: "fixture",
    }),
  },
}))
vi.mock("@/lib/local-speech/mic-capture", () => ({
  startMicCapture: async ({ onChunk }: { onChunk: typeof mic.onChunk }) => {
    mic.open()
    mic.onChunk = onChunk
    return { stop: mic.stop }
  },
}))
vi.mock("@/lib/local-speech/speech-engine", () => ({
  prepareSpeechModel: async () => {},
  transcribeSpeech: mic.transcribe,
  useLocalSpeechStore: () => null,
}))

const submit = vi.fn()
function Composer({
  thread = "example",
  show = true,
  split = false,
}: {
  thread?: string
  show?: boolean
  split?: boolean
}) {
  const state = useVoiceInput()
  if (!show) return null
  return (
    <>
      <Pane thread={thread} {...state} />
      {split && <Pane thread={thread} {...state} />}
    </>
  )
}

function Pane({
  thread,
  deepgram,
  handleVoiceClick,
  voiceSetupComplete,
}: { thread: string } & ReturnType<typeof useVoiceInput>) {
  const { inputId, voice } = useComposerVoice(deepgram, thread)
  return (
    <TooltipProvider>
      <form
        data-composer-thread={thread}
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <textarea id={inputId} name="message" defaultValue="Draft" />
        <VoiceInputControl
          voice={voice}
          voiceSetupComplete={voiceSetupComplete}
          onClick={() => handleVoiceClick(thread, inputId)}
        />
      </form>
    </TooltipProvider>
  )
}

describe("dictation controls", () => {
  let host: HTMLDivElement
  let root: Root
  let input: HTMLTextAreaElement
  const button = (label: string) =>
    host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!
  const press = async (label: string) => act(async () => button(label).click())
  const chunks = (value: number, count: number) => {
    for (let i = 0; i < count; i++)
      mic.onChunk(new Float32Array(1600).fill(value))
  }

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    host = document.createElement("div")
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => root.render(<Composer />))
    input = host.querySelector("textarea")!
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.useRealTimers()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it("uses the recording's own samples and accepts a final phrase without sending", async () => {
    expect(mic.open).not.toHaveBeenCalled()
    await press("Voice input")
    const meter = host.querySelector('[role="meter"]')!
    expect(meter.getAttribute("aria-valuenow")).toBe("0")
    await act(async () => chunks(0.09, 4))
    expect(Number(meter.getAttribute("aria-valuenow"))).toBeGreaterThan(50)
    expect(meter.firstElementChild?.getAttribute("style")).not.toBe(
      meter.lastElementChild?.getAttribute("style")
    )
    await press("Accept dictation")
    expect(input.value).toBe("Draft keep this")
    expect(submit).not.toHaveBeenCalled()
    expect(mic.open).toHaveBeenCalledTimes(1)
    expect(mic.stop).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[role="meter"]')).toBeNull()
  })

  it("discards even already finalized phrases but keeps the original draft", async () => {
    await press("Voice input")
    await act(async () => {
      chunks(0.06, 5)
      chunks(0, 9)
    })
    expect(input.value).toBe("Draft keep this")
    await press("Cancel dictation")
    expect(input.value).toBe("Draft")
    expect(mic.stop).toHaveBeenCalledTimes(1)
    expect(submit).not.toHaveBeenCalled()
  })

  it("keeps explicit edits and ignores any late results after cancellation", async () => {
    const pending = Promise.withResolvers<string>()
    mic.transcribe.mockReturnValueOnce(pending.promise)
    await press("Voice input")
    await act(async () => chunks(0.09, 5))
    await press("Accept dictation")
    expect(button("Finishing dictation").disabled).toBe(true)
    await act(async () => {
      input.value = "Manual edit"
      input.dispatchEvent(new Event("input", { bubbles: true }))
      pending.resolve("Stale text")
    })
    expect(input.value).toBe("Manual edit")
    expect(button("Voice input")).toBeTruthy()
    expect(submit).not.toHaveBeenCalled()
  })

  it("places controls and results only in the second of two unsaved drafts", async () => {
    await act(async () => root.render(<Composer thread="" split />))
    const panes = host.querySelectorAll("form")
    const second = panes[1]!
    await act(async () => second.querySelector("button")!.click())
    expect(panes[0]!.querySelector('[role="meter"]')).toBeNull()
    expect(second.querySelector('[role="meter"]')).toBeTruthy()
    await act(async () => chunks(0.09, 5))
    await press("Accept dictation")
    expect(input.value).toBe("Draft")
    expect(second.querySelector("textarea")!.value).toBe("Draft keep this")
  })

  it("cancels the recorder when its pane closes while the shell stays mounted", async () => {
    await press("Voice input")
    await act(async () => root.render(<Composer show={false} />))
    expect(mic.stop).toHaveBeenCalledTimes(1)
    await act(async () => root.render(<Composer thread="another" />))
    expect(button("Voice input")).toBeTruthy()
    expect(submit).not.toHaveBeenCalled()
  })

  it("drops pending results when the same input is reused for a different thread", async () => {
    vi.useFakeTimers()
    const pending = Promise.withResolvers<string>()
    mic.transcribe.mockReturnValueOnce(pending.promise)
    await press("Voice input")
    await act(async () => chunks(0.09, 5))
    await press("Accept dictation")
    expect(button("Finishing dictation").disabled).toBe(true)
    const finishingTimers = vi.getTimerCount()
    await act(async () => root.render(<Composer thread="another" />))
    expect(host.querySelector("textarea")).toBe(input)
    expect(vi.getTimerCount()).toBeLessThan(finishingTimers)
    input.value = "Another chat"
    await act(async () => pending.resolve("Previous message"))
    expect(input.value).toBe("Another chat")
    expect(button("Voice input")).toBeTruthy()
    expect(submit).not.toHaveBeenCalled()
  })

  it("observes the cloud recorder's stream without acquiring or stopping any track", () => {
    vi.useFakeTimers()
    const listener = vi.fn()
    const disconnect = vi.fn()
    const close = vi.fn(async () => {})
    const stream = { getTracks: vi.fn() } as unknown as MediaStream
    const source = vi.fn(() => ({ connect: vi.fn(), disconnect }))
    vi.stubGlobal(
      "AudioContext",
      class {
        createMediaStreamSource = source
        close = close
        createAnalyser() {
          return {
            getFloatTimeDomainData: (samples: Float32Array) =>
              samples.fill(0.05),
          }
        }
      }
    )
    const stop = watchMicrophoneLevel(stream, listener)
    vi.advanceTimersByTime(80)
    expect(source).toHaveBeenCalledWith(stream)
    expect(listener.mock.calls[0]?.[0]).toBeGreaterThan(0)
    stop()
    vi.advanceTimersByTime(500)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
    expect(disconnect).toHaveBeenCalledTimes(1)
    expect(stream.getTracks).not.toHaveBeenCalled()
  })
})
