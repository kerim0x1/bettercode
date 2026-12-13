// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LiveQuickActions } from "./live-quick-actions"

const controls = vi.hoisted(() => ({
  hasHistory: true,
  plans: [] as string[],
  openWorkspace: vi.fn(),
  navigate: vi.fn(),
}))
vi.mock("@/lib/chat/thread-derived", () => ({
  useThreadHasTranscript: () => controls.hasHistory,
}))
vi.mock("@/hooks/use-chat-streaming-state", () => ({
  useThreadPersistedPlans: () => controls.plans,
}))
vi.mock("@/lib/preferences-store", () => ({
  usePreferencesStore: {
    getState: () => ({ setMultiple: controls.openWorkspace }),
  },
}))
vi.mock("./demo", () => ({ useDemo: { setState: controls.navigate } }))

describe("live conversation actions", () => {
  let host: HTMLDivElement
  let root: Root
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    controls.hasHistory = true
    controls.plans = []
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  function render(projectPath?: string) {
    act(() =>
      root.render(
        <>
          <div data-composer-thread="left" data-composer-active="true">
            <textarea name="message" defaultValue="Other pane" />
          </div>
          <div data-composer-thread="right">
            <textarea name="message" defaultValue="Unsaved edits" />
          </div>
          <LiveQuickActions threadId="right" projectPath={projectPath} />
        </>
      )
    )
  }
  function button(label: string) {
    return [...host.querySelectorAll("button")].find(
      (item) => item.textContent?.trim() === label
    )
  }

  it("only shows actions available to this conversation", () => {
    controls.hasHistory = false
    render()
    expect(host.querySelector("[data-live-actions]")).toBeNull()
    controls.hasHistory = true
    render()
    expect(button("Activity")).toBeDefined()
    expect(button("Review changes")).toBeUndefined()
    expect(button("Terminal")).toBeUndefined()
    expect(button("Run tests")).toBeUndefined()
    expect(button("Plan")).toBeUndefined()
  })

  it("opens real workspace tabs, also selecting the right panel on narrow screens", () => {
    controls.plans = ["saved"]
    render("/work/project")
    for (const [label, workspaceTab] of [
      ["Review changes", "diff"],
      ["Open preview", "browser"],
      ["Plan", "plan"],
      ["Terminal", "terminal"],
      ["Activity", "activity"],
    ]) {
      act(() => button(label)!.click())
      expect(controls.openWorkspace).toHaveBeenLastCalledWith({
        rightSidebarOpen: true,
        workspaceTab,
        ...(workspaceTab === "terminal" ? { terminalOpen: false } : {}),
      })
      expect(controls.navigate).toHaveBeenLastCalledWith({ mobile: "right" })
    }
  })

  it("prepares an editable test request once without changing another pane's draft", () => {
    render("/work/project")
    const [left, right] = host.querySelectorAll("textarea")
    const onInput = vi.fn()
    right.addEventListener("input", onInput)
    act(() => {
      button("Run tests")!.click()
      button("Run tests")!.click()
    })
    expect(onInput).toHaveBeenCalledOnce()
    expect(left.value).toBe("Other pane")
    expect(right.value).toBe(
      "Unsaved edits\nRun the relevant tests and summarize the results."
    )
    expect(document.activeElement).toBe(right)
  })
})
