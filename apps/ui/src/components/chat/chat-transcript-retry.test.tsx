// @vitest-environment jsdom
import { act, type ComponentProps } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import { ChatTranscript } from "@/components/chat/chat-transcript"

type Props = ComponentProps<typeof ChatTranscript>

const at = "2026-01-01T00:00:00Z"
const props: Props = {
  messages: [
    { id: "question", role: "user", content: "Continue", createdAt: at },
    { id: "answer", role: "assistant", content: "Done.", createdAt: at },
  ],
  activities: [],
  isStreaming: false,
  minimalChat: false,
  activeThreadId: "thread",
  handleSubmit: () => {},
  setConfirmAction: () => {},
  setPlanModalContent: () => {},
  streamingText: "",
  streamingPlanText: "",
  streamingTools: [],
  streamingDiffs: [],
  streamingTasks: [],
  reasoningText: "",
  isReasoning: false,
  isPlanStreaming: false,
  chatMode: "agent",
  shimmerPhase: 4,
  selectedProvider: undefined,
}

afterEach(() => vi.unstubAllGlobals())

it("retries an older answer with the submit handler of the last render", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  const outdated = vi.fn()
  const current = vi.fn()
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  try {
    for (const handleSubmit of [outdated, current])
      await act(async () =>
        root.render(<ChatTranscript {...props} handleSubmit={handleSubmit} />)
      )
    const retry = [...host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Retry")
    )
    await act(async () => retry!.click())
    expect(outdated).not.toHaveBeenCalled()
    expect(current).toHaveBeenCalledOnce()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
