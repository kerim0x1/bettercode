// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { emptyStreamState, useChatStore } from "@/lib/chat-store"
import { FileChangesBar } from "./file-changes-bar"

const initialState = useChatStore.getState()
let host: HTMLElement
let root: Root

const showDiffs = (...diffs: [path: string, added: number][]) =>
  act(async () =>
    useChatStore.setState({
      streamingByThread: {
        chat: {
          ...emptyStreamState,
          activeTurnId: "turn",
          streamingDiffs: diffs.map(([path, additions]) => ({
            path,
            additions,
            deletions: 0,
            oldText: "",
            newText: "",
            isNew: false,
          })),
        },
      },
    })
  )
const acceptAll = async () => {
  const button = [...host.querySelectorAll("button")].find(
    (item) => item.textContent === "Accept all"
  )
  await act(async () => button!.click())
  await act(async () => vi.advanceTimersByTime(2000))
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.useFakeTimers()
  useChatStore.setState({
    threads: [
      {
        id: "chat",
        title: "Chat",
        projectName: "Workspace",
        projectPath: "C:/workspace",
        createdAt: "2026-09-05",
        updatedAt: "2026-09-05",
        messages: [],
      },
    ],
  })
  host = document.createElement("div")
  root = createRoot(host)
  await showDiffs(["edited.ts", 1], ["done.ts", 1])
  await act(async () => root.render(<FileChangesBar threadId="chat" />))
})
afterEach(async () => {
  await act(async () => root.unmount())
  useChatStore.setState(initialState, true)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it("reviews an accepted file again when the agent edits it again", async () => {
  await acceptAll()
  expect(host.textContent).toBe("")

  await showDiffs(["edited.ts", 3], ["done.ts", 1])
  expect(host.textContent).toContain("edited.ts")
  expect(host.textContent).not.toContain("done.ts")

  await acceptAll()
  expect(host.textContent).toBe("")
})
