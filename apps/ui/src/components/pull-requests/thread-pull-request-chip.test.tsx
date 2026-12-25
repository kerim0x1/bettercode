// @vitest-environment jsdom
import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useChatStore } from "@/lib/chat-store"
import { ThreadPullRequestChip } from "./thread-pull-request-chip"

const state = vi.hoisted(() => ({ pullRequest: null as object | null }))
vi.mock("@/lib/thread-pull-request", () => ({
  pullRequestState: () => "open",
  useThreadPullRequest: () => state.pullRequest,
}))
vi.mock("@/components/pull-requests/create-pull-request-dialog", () => ({
  CreatePullRequestDialog: () => {
    const [created, setCreated] = useState(false)
    return (
      <button data-dialog onClick={() => setCreated(true)}>
        {created ? "Pull request created" : "Create"}
      </button>
    )
  },
}))

const initial = useChatStore.getState()
let host: HTMLElement
let root: Root
const render = () =>
  act(async () => root.render(<ThreadPullRequestChip threadId="chat" />))
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  state.pullRequest = null
  useChatStore.setState({
    threads: [{ id: "chat", projectPath: "C:/work/app", branch: "feat/a" }],
  } as unknown as Partial<ReturnType<typeof useChatStore.getState>>)
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
  await render()
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useChatStore.setState(initial, true)
  vi.unstubAllGlobals()
})

it("keeps the result of the create dialog once the new pull request is listed", async () => {
  const trigger = host.querySelector('[aria-label="Create pull request"]')!
  await act(async () =>
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
    )
  )
  const entry = document.querySelector<HTMLElement>('[role="menuitem"]')!
  await act(async () => entry.click())
  const dialog = () => document.querySelector<HTMLElement>("[data-dialog]")
  await vi.waitFor(() => expect(dialog()).not.toBeNull())
  await act(async () => dialog()!.click())

  state.pullRequest = {
    number: 7,
    title: "Add a",
    branch: "feat/a",
    url: "https://github.com/o/r/pull/7",
  }
  // The header renders the chip again when the list answers.
  await act(async () =>
    useChatStore.setState((s) => ({
      threads: s.threads.map((t) => ({ ...t })),
    }))
  )
  expect(host.textContent).toContain("#7")
  expect(dialog()?.textContent).toBe("Pull request created")
})
