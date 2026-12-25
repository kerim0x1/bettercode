// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import { ToolCallGroup } from "@/components/chat/tool-call-group"
import type { ToolCallData } from "@/components/chat/tool-call-item"
import { useSubagentFocusStore } from "@/lib/native-subagents"

const agent: ToolCallData = {
  id: "agent",
  name: "Agent",
  input: { description: "Inspect the routes" },
  state: "input-available",
}
const read = (id: string): ToolCallData => ({
  id,
  name: "Read",
  parentToolId: "agent",
  input: { file_path: id },
  output: "ok",
  state: "output-available",
})

afterEach(() => {
  useSubagentFocusStore.getState().clear()
  vi.unstubAllGlobals()
})

it("opens and scrolls to a focused subagent once, not for every tool event", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  let frame: FrameRequestCallback | null = null
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    frame = run
    return 1
  })
  vi.stubGlobal("cancelAnimationFrame", () => {
    frame = null
  })
  const paint = () => {
    const run = frame
    frame = null
    run?.(0)
  }
  const scroll = vi.fn()
  Element.prototype.scrollIntoView = scroll
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  const show = async (...tools: ToolCallData[]) => {
    await act(async () =>
      root.render(<ToolCallGroup tools={tools} showToolDetails />)
    )
    paint()
  }
  const focus = async () => {
    await act(async () =>
      useSubagentFocusStore
        .getState()
        .focus({ threadId: "thread", toolId: "agent" })
    )
    paint()
  }
  try {
    await show(agent, read("a"))
    await focus()
    expect(scroll).toHaveBeenCalledTimes(1)
    await show(agent, read("a"), read("b"))
    expect(scroll).toHaveBeenCalledTimes(1)
    await focus()
    expect(scroll).toHaveBeenCalledTimes(2)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
