// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ThreadGoal } from "@/lib/chat/types"
import { ThreadGoalCard } from "./thread-goal-card"

const state = vi.hoisted(() => ({ goal: null as ThreadGoal | null }))
vi.mock("@/lib/chat-store", () => ({
  useChatStore: (select: (store: unknown) => unknown) =>
    select({
      settingsByThread: {
        first: { goal: state.goal },
        second: { goal: state.goal },
      },
      streamingByThread: {},
      threads: [],
    }),
}))

describe("thread goal actions", () => {
  let host: HTMLDivElement
  let root: Root
  const submit = vi.fn()

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
    submit.mockClear()
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  })

  function render(status: ThreadGoal["status"], threadId = "first") {
    state.goal = {
      status,
      source: "betterc0de",
      objective: "Verify migration",
      lastReason: "Parser fixed.",
      startedAt: 1,
      updatedAt: 2,
    }
    act(() =>
      root.render(<ThreadGoalCard threadId={threadId} handleSubmit={submit} />)
    )
  }

  const button = (label: string) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
  const editor = () => host.querySelector("textarea")!
  function key(node: HTMLElement, key: string, ctrlKey = false) {
    act(() => {
      node.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, ctrlKey })
      )
    })
  }
  function choose(action: string) {
    key(button("Goal actions"), "Enter")
    const items = document.querySelectorAll<HTMLElement>('[role="menuitem"]')
    const item = Array.from(items).find((item) => item.textContent === action)
    expect(item).toBeDefined()
    act(() => item!.click())
  }
  function enterText(text: string) {
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(editor(), text)
      editor().dispatchEvent(new Event("input", { bubbles: true }))
    })
  }

  it("keeps the objective and controls available while collapsed", () => {
    render("active")
    act(() => button("Collapse goal").click())
    expect(button("Expand goal").getAttribute("aria-expanded")).toBe("false")
    expect(host.textContent).toContain("Verify migration")
    expect(host.textContent).not.toContain("Parser fixed.")
    act(() => button("Pause goal").click())
    render("paused")
    act(() => button("Resume goal").click())
    render("unknown")
    expect(button("Resume goal")).toBeNull()
    choose("Clear goal")
    expect(submit.mock.calls).toEqual(
      ["/goal pause", "/goal resume", "/goal clear"].map((text) => [
        { text, files: [], threadId: "first" },
      ])
    )
  })

  it("opens the collapsed editor, validates the draft and restores focus on save and cancel", () => {
    render("achieved")
    act(() => button("Collapse goal").click())
    choose("Edit goal")
    expect(document.activeElement).toBe(editor())
    expect(editor().value).toBe("Verify migration")
    enterText("  ")
    expect(button("Save goal").disabled).toBe(true)
    key(editor(), "Enter", true)
    expect(submit).not.toHaveBeenCalled()
    key(editor(), "Escape")
    expect(document.activeElement).toBe(button("Collapse goal"))
    choose("Edit goal")
    expect(editor().value).toBe("Verify migration")
    enterText("  Run tests\nReview diff  ")
    key(editor(), "Enter", true)
    expect(document.activeElement).toBe(button("Collapse goal"))
    expect(submit).toHaveBeenCalledExactlyOnceWith({
      text: "/goal edit Run tests\nReview diff",
      files: [],
      threadId: "first",
    })
  })

  it("keeps drafts through status updates but never carries them into another chat", () => {
    render("active")
    choose("Edit goal")
    enterText("Unsaved")
    render("paused")
    expect(editor().value).toBe("Unsaved")
    render("paused", "second")
    expect(editor()).toBeNull()
    choose("Edit goal")
    expect(editor().value).toBe("Verify migration")
    act(() => button("Cancel editing").click())
    expect(submit).not.toHaveBeenCalled()
  })
})
