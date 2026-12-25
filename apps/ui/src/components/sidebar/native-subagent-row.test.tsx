// @vitest-environment jsdom
import { act, Profiler } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { NativeSubagentRow } from "@/components/sidebar/native-subagent-row"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useChatStore } from "@/lib/chat-store"
import {
  useSubagentFocusStore,
  type NativeSubagent,
} from "@/lib/native-subagents"

const subagent = (toolId: string): NativeSubagent => ({
  id: `lead::subagent::${toolId}`,
  key: toolId,
  parentThreadId: "lead",
  toolId,
  title: toolId,
  role: "Sub Agent",
  detail: "",
  signal: "done",
  statusLabel: "Done",
  createdAt: "2026-04-01T10:00:00.000Z",
  updatedAt: "2026-04-01T10:00:00.000Z",
  durationMs: 1000,
  nestedTools: [],
})
const agents = [subagent("one"), subagent("two")]

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  useSubagentFocusStore.setState({ target: null })
  useChatStore.setState({ activeThreadId: "other" })
  host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useSubagentFocusStore.setState({ target: null })
  useChatStore.setState({ activeThreadId: null })
  vi.unstubAllGlobals()
})

it("draws no row again when another chat is opened", () => {
  const drawn = vi.fn()
  act(() =>
    root.render(
      <TooltipProvider>
        <Profiler id="rows" onRender={drawn}>
          {agents.map((agent) => (
            <NativeSubagentRow
              key={agent.id}
              subagent={agent}
              variant="compact"
            />
          ))}
        </Profiler>
      </TooltipProvider>
    )
  )
  drawn.mockClear()

  act(() => useChatStore.setState({ activeThreadId: "lead" }))
  act(() => useChatStore.setState({ activeThreadId: "other" }))
  expect(drawn).not.toHaveBeenCalled()

  // The chosen agent is marked, but only while its chat is open.
  const marked = () =>
    [...host.querySelectorAll("[aria-current=true]")].map((row) =>
      row.getAttribute("data-native-subagent")
    )
  act(() =>
    useSubagentFocusStore.getState().focus({ threadId: "lead", toolId: "two" })
  )
  expect(marked()).toEqual([])
  act(() => useChatStore.setState({ activeThreadId: "lead" }))
  expect(marked()).toEqual(["two"])
})
