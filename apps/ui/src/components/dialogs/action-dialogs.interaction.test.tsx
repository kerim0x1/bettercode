// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useGlobalShortcuts } from "@/hooks/use-global-shortcuts"
import { useChatStore } from "@/lib/chat-store"
import { usePreferencesStore } from "@/lib/preferences-store"
import * as projects from "@/lib/projects-store"
import {
  archiveChatDialog,
  deleteChatDialog,
  deleteChatsDialog,
} from "@/lib/thread-confirm"
import { ConfirmActionDialog } from "./confirm-action-dialog"
import { ConfirmProvider, useConfirm } from "./confirm-provider"
import { NewThreadDialog } from "./new-thread-dialog"
import { PromptProvider, usePrompt } from "./prompt-provider"

function button(name: string) {
  const found = Array.from(document.querySelectorAll("button")).find(
    (item) => item.textContent?.trim() === name
  )
  if (!found) throw new Error("Missing button " + name)
  return found
}

function describedBy(node: Element) {
  return node
    .getAttribute("aria-describedby")!
    .split(" ")
    .map((id) => document.getElementById(id)!.textContent)
    .join(" ")
}

function escape() {
  act(() => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      })
    )
  })
}

describe("action dialogs", () => {
  let host: HTMLDivElement
  let root: Root
  const clear = vi.fn()
  const run = vi.fn()
  const initialChat = useChatStore.getState()
  const initialPreferences = usePreferencesStore.getState()

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.clearAllMocks()
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useChatStore.setState(initialChat, true)
    usePreferencesStore.setState(initialPreferences, true)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  async function render(node: ReactNode) {
    await act(async () => root.render(node))
  }

  it("reserves Shift+Tab for moving from Delete back to Cancel", async () => {
    function Shell() {
      useGlobalShortcuts({ setChatMode: vi.fn() })
      return (
        <ConfirmActionDialog
          action={deleteChatDialog("Navigation", run)}
          onClear={clear}
          minimalChat
        />
      )
    }
    const changeMode = vi.spyOn(usePreferencesStore.getState(), "set")
    await render(<Shell />)
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    act(() => {
      button("Delete chat").focus()
      button("Delete chat").dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(false)
    expect(changeMode).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })

  it("shows the inherited checkout and drops its branch when another folder is selected", async () => {
    const project = { name: "Pulse", path: "/work/Pulse" }
    vi.spyOn(projects, "getCachedProjects").mockReturnValue([project])
    vi.spyOn(projects, "loadProjectsCached").mockResolvedValue([project])
    usePreferencesStore.setState({ appMode: "agent" })
    useChatStore.setState({
      activeThreadId: "chat",
      threads: [
        {
          id: "chat",
          title: "Test",
          projectName: project.name,
          projectPath: project.path,
          branch: "feature/sidebar",
          worktreePath: "/work/side",
          createdAt: "2026-03-10T00:00:00Z",
          updatedAt: "2026-03-10T00:00:00Z",
          messages: [],
        },
      ],
      createThread: run,
    })
    const show = (path: string) =>
      render(
        <NewThreadDialog
          open
          onOpenChange={clear}
          newThreadModalPath={path}
          setNewThreadModalPath={vi.fn()}
        />
      )
    await show("")
    const workspace = () =>
      document.querySelector("[data-chat-workspace]")?.textContent
    const pressed = () =>
      document.querySelector("[aria-pressed]")?.getAttribute("aria-pressed")
    expect(workspace()).toContain("/work/Pulse")
    expect(workspace()).toContain("/work/side")
    expect(workspace()).toContain("feature/sidebar")
    expect(pressed()).toBe("false")
    await show(project.path)
    expect(workspace()).not.toContain("/work/side")
    expect(workspace()).not.toContain("feature/sidebar")
    expect(pressed()).toBe("true")
    await show("/work/pulse")
    expect(pressed()).toBe("false")
    escape()
    expect(clear).toHaveBeenCalledExactlyOnceWith(false)
    expect(run).not.toHaveBeenCalled()
  })

  it("announces the affected folder, hidden chats and warnings before a deletion", async () => {
    const action = deleteChatsDialog(
      ["One", "Two", "Three", "Four", "Five"].map((title) => ({ title })),
      run,
      { kind: "folder", name: "Design & review" },
      ["Includes 1 chat hidden from this view.", "1 running chat will stop."]
    )
    await render(
      <ConfirmActionDialog action={action} onClear={clear} minimalChat />
    )
    expect(document.activeElement).toBe(button("Cancel"))
    const description = describedBy(button("Delete folder and chats"))
    expect(description).toContain("Design & review")
    expect(description).toContain("1 chat hidden")
    expect(description).toContain("1 running chat")
    expect(description).toContain("Four")
    expect(description).toContain("+ 1 more")
    expect(description).toContain("undo")
    escape()
    expect(clear).toHaveBeenCalledOnce()
    expect(run).not.toHaveBeenCalled()
  })

  it("distinguishes immediate deletion from a sidebar action and leaves titles intact", async () => {
    const title = 'Check "Undo"\n• <header>'
    const action = deleteChatDialog(title, run, "immediate")
    await render(
      <ConfirmActionDialog
        action={action}
        onClear={clear}
        minimalChat={false}
      />
    )
    const remove = button("Delete chat")
    expect(describedBy(remove)).toContain(title)
    expect(describedBy(remove)).toContain("permanently")
    expect(describedBy(remove)).not.toContain("a few seconds")
    act(() => remove.click())
    expect(run).toHaveBeenCalledOnce()
    expect(clear).toHaveBeenCalledOnce()
  })

  it("keeps archiving separate from deletion and cancels without running", async () => {
    await render(
      <ConfirmActionDialog
        action={archiveChatDialog("Navigation", run)}
        onClear={clear}
        minimalChat={false}
      />
    )
    const archive = button("Archive chat")
    expect(archive.dataset.variant).toBe("default")
    expect(describedBy(archive)).toContain("/unarchive")
    act(() => button("Cancel").click())
    expect(clear).toHaveBeenCalledOnce()
    expect(run).not.toHaveBeenCalled()
  })

  it("uses the caller's labels and multiline consequences for unrelated confirmations", async () => {
    function Request() {
      const confirm = useConfirm()
      return (
        <button
          onClick={() =>
            void confirm({
              title: "Discard changes?",
              description: "Two files changed.\nThis cannot be undone.",
              confirmLabel: "Discard",
              cancelLabel: "Keep",
              destructive: true,
            }).then(run)
          }
        >
          Review
        </button>
      )
    }
    await render(
      <ConfirmProvider>
        <Request />
      </ConfirmProvider>
    )
    await act(async () => button("Review").click())
    expect(document.activeElement).toBe(button("Keep"))
    expect(describedBy(document.querySelector('[role="alertdialog"]')!)).toBe(
      "Two files changed.\nThis cannot be undone."
    )
    await act(async () => button("Discard").click())
    expect(run).toHaveBeenCalledExactlyOnceWith(true)
  })

  it("focuses and labels a prompt, then returns the raw input or null on cancel", async () => {
    function Request() {
      const prompt = usePrompt()
      return (
        <button
          onClick={() =>
            void prompt({
              title: "Rename folder",
              inputLabel: "Folder name",
              defaultValue: "  Project  ",
              icon: "folder",
              confirmLabel: "Rename",
            }).then(run)
          }
        >
          Open
        </button>
      )
    }
    await render(
      <PromptProvider>
        <Request />
      </PromptProvider>
    )
    const open = async () => {
      await act(async () => {
        button("Open").click()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
    }
    await open()
    const input = document.querySelector("input")!
    expect(document.activeElement).toBe(input)
    expect(input.labels![0].textContent).toBe("Folder name")
    await act(async () => button("Rename").click())
    expect(run).toHaveBeenCalledExactlyOnceWith("  Project  ")
    await open()
    escape()
    await Promise.resolve()
    expect(run).toHaveBeenLastCalledWith(null)
  })
})
