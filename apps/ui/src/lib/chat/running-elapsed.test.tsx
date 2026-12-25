// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

vi.mock("@/services/backend/coreApi", () => ({}))
vi.mock("@/services/backend/chatApi", () => ({}))

import { emptyStreamState, useChatStore, type ChatThread } from "../chat-store"
import { useThreadRunningElapsed } from "./running-selectors"

const START = Date.parse("2026-10-07T10:00:00.000Z")
let host: HTMLDivElement
let root: Root

function Elapsed() {
  return useThreadRunningElapsed("chat")
}
const show = () => act(() => root.render(<Elapsed />))
const hide = () => act(() => root.render(null))
const wait = (seconds: number) =>
  act(() => vi.advanceTimersByTime(seconds * 1000))

/** Streams locally since `startedAt`, or not at all. */
const stream = (startedAt: number | null) =>
  act(() =>
    useChatStore.setState({
      streamingByThread:
        startedAt === null
          ? {}
          : {
              chat: {
                ...emptyStreamState,
                isStreaming: true,
                turnStartedAt: startedAt,
              },
            },
    })
  )
/** The backend session's turn, which has no start time. */
const sessionTurn = (activeTurnId: string | null) =>
  act(() =>
    useChatStore.setState({
      threads: [
        { id: "chat", messages: [], session: { activeTurnId } },
      ] as unknown as ChatThread[],
    })
  )

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.useFakeTimers({ now: START })
  host = document.createElement("div")
  root = createRoot(host)
  useChatStore.setState({ threads: [], streamingByThread: {} })
})

afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it("counts from the start of the run, also when shown in the middle of it", () => {
  stream(START)
  wait(90)
  show()
  expect(host.textContent).toBe("1m 30s")
  wait(5)
  expect(host.textContent).toBe("1m 35s")
  stream(null)
  expect(host.textContent).toBe("")
})

it("does not count from an earlier run that ended while hidden", () => {
  stream(START)
  show()
  wait(10)
  hide()
  stream(null)
  wait(600)
  stream(Date.now())
  wait(3)
  show()
  expect(host.textContent).toBe("3s")
})

it("starts over for each turn known only from the backend session", () => {
  sessionTurn("turn-1")
  show()
  wait(10)
  expect(host.textContent).toBe("10s")
  hide()
  wait(5)
  show()
  expect(host.textContent).toBe("15s")
  hide()
  sessionTurn(null)
  wait(600)
  sessionTurn("turn-2")
  show()
  wait(2)
  expect(host.textContent).toBe("2s")
})
