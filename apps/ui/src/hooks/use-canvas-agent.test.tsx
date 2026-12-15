// @vitest-environment jsdom
import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CanvasAgentCursor } from "@/components/design/canvas-agent-cursor"
import { useCanvasAgentBridge } from "@/lib/canvas-agent-bridge"
import type { CanvasBoard } from "@/lib/canvas-agent"
import { createCanvasNote } from "@/lib/canvas-notes"
import { useChatStore } from "@/lib/chat-store"
import { useCanvasHistory } from "./use-canvas-history"
import { useCanvasAgent } from "./use-canvas-agent"

vi.mock("@/lib/toast", () => ({ toast: { info: vi.fn() } }))
const initialChat = useChatStore.getState()
const initial: CanvasBoard = { objects: [], notes: [], connections: [] }
const cards = new Map()
const selection = new Set<string>()
const fitBounds = vi.fn()
let root: Root
let host: HTMLDivElement
let board: CanvasBoard
let history: ReturnType<typeof useCanvasHistory<CanvasBoard>>
let cancel: () => void
let writeNote: () => void
let answer: string

function Board({ rects = cards } = {}) {
  const [present, apply] = useState(initial)
  const threadId = useChatStore((state) => state.activeThreadId)
  board = present
  history = useCanvasHistory(present, apply)
  writeNote = () =>
    apply({ ...present, notes: [createCanvasNote({ x: 1, y: 5 })] })
  const agent = useCanvasAgent({
    threadId,
    board: present,
    selection,
    cards: rects,
    fitBounds,
    apply: history.applyBatch,
  })
  cancel = agent.cancel
  return agent.activity ? (
    <CanvasAgentCursor
      key={agent.activity.token}
      activity={agent.activity}
      pan={{ x: 0, y: 0 }}
      zoom={1}
      dismiss={cancel}
    />
  ) : null
}

function stream(text: string) {
  act(() => useChatStore.getState().appendStreamDelta("chat", text))
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.useFakeTimers()
  host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
  useChatStore.setState({
    activeThreadId: null,
    streamingByThread: {},
    threads: [
      {
        id: "chat",
        title: "Design",
        projectName: "Test",
        projectPath: "",
        createdAt: "2026-01-01",
        updatedAt: "2026-01-01",
        messages: [
          {
            role: "user",
            content: "/canvas Draw",
            id: "message",
            createdAt: "2026-01-01",
          },
        ],
      },
    ],
  })
  act(() => root.render(<Board />))
  const newChat = useCanvasAgentBridge.getState()!
  expect(newChat.threadId).toBeNull()
  act(() => useChatStore.setState({ activeThreadId: "chat" }))
  stream("")
  act(() => {
    const prompt = newChat.start("chat", "message")
    const token = prompt.match(/"request":"([^"]+)"/)![1]
    answer = [
      "```canvas-edit",
      JSON.stringify({ request: token }),
      JSON.stringify({
        op: "add",
        kind: "shape",
        id: "a",
        x: 0,
        y: 0,
        text: "One",
      }),
      JSON.stringify({
        op: "add",
        kind: "text",
        id: "b",
        x: 300,
        y: 0,
        text: "Two",
      }),
      JSON.stringify({ op: "connect", from: "a", to: "b" }),
      "```",
    ].join("\n")
  })
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  expect(useCanvasAgentBridge.getState()).toBeNull()
  useChatStore.setState(initialChat, true)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("live Canvas chat binding", () => {
  it("keeps the composer connected when card coordinates change during a drag", () => {
    const changed = vi.fn()
    const unsubscribe = useCanvasAgentBridge.subscribe(changed)
    try {
      act(() => root.render(<Board rects={new Map()} />))
      act(() => root.render(<Board rects={new Map()} />))
      expect(changed).not.toHaveBeenCalled()
      act(() => writeNote())
      expect(changed).toHaveBeenCalledTimes(1)
      expect(changed.mock.calls[0]?.[0]).not.toBeNull()
    } finally {
      unsubscribe()
    }
  })

  it("shows a static result with animations off and clears it immediately on undo", () => {
    document.documentElement.classList.add("animations-disabled")
    try {
      stream(answer)
      expect(host.querySelector('[role="status"]')?.textContent).toContain(
        "3 edits"
      )
      act(() => {
        history.undo()
      })
      expect(host.querySelector("[data-canvas-agent-cursor]")).toBeNull()
      expect(board).toBe(initial)
    } finally {
      document.documentElement.classList.remove("animations-disabled")
    }
  })

  it("shows a real preview, commits once, and preserves the next edit on undo/redo", () => {
    stream(answer.slice(0, -3))
    expect(
      host.querySelector("[data-canvas-agent-cursor]")?.textContent
    ).toContain("One")
    expect(board).toBe(initial)
    stream("```")
    expect(board.objects).toHaveLength(2)
    expect(board.connections).toHaveLength(1)
    stream("\n" + answer)
    expect(board.objects).toHaveLength(2)
    act(() => {
      vi.advanceTimersByTime(235)
    })
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "Add text"
    )
    act(() => {
      vi.advanceTimersByTime(235)
    })
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "3 edits"
    )
    act(() => {
      vi.advanceTimersByTime(1650)
    })
    expect(host.querySelector("[data-canvas-agent-cursor]")).toBeNull()
    act(() => writeNote())
    act(() => {
      history.undo()
    })
    expect(board.notes).toHaveLength(0)
    expect(board.objects).toHaveLength(2)
    act(() => {
      history.undo()
    })
    expect(board).toBe(initial)
    act(() => {
      history.redo()
    })
    expect(board.connections).toHaveLength(1)
  })

  it.each(["leave", "cancel", "interrupt", "replace", "edit"])(
    "discards the pending batch on %s",
    (reason) => {
      stream(answer.slice(0, -3))
      act(() => {
        if (reason === "cancel") cancel()
        if (reason === "leave") useChatStore.setState({ activeThreadId: null })
        if (reason === "interrupt")
          useChatStore.getState().clearStreaming("chat")
        if (reason === "replace") {
          useChatStore.getState().setActiveTurnId("chat", "first")
          useChatStore.getState().setActiveTurnId("chat", "second")
        }
        if (reason === "edit") writeNote()
      })
      stream("```")
      expect(board.objects).toHaveLength(0)
      expect(board.notes).toHaveLength(reason === "edit" ? 1 : 0)
      expect(host.querySelector("[data-canvas-agent-cursor]")).toBeNull()
    }
  )
})
