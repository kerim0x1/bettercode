// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useGlobalShortcuts } from "@/hooks/use-global-shortcuts"
import { listDirectoryFs, type ListResult } from "@/services/backend/filesystem"
import { FILE_TREE_DRAG_TYPE } from "@/lib/file-tree-move"
import { ProjectFileTree } from "./project-file-tree"

vi.mock("@/services/backend/filesystem", () => ({ listDirectoryFs: vi.fn() }))
vi.mock("@/components/dialogs/confirm-provider", () => ({
  useConfirm: () => async () => false,
}))

function Shortcuts() {
  useGlobalShortcuts({ setChatMode: vi.fn() })
  return null
}

function listing(path: string, name: string, isDir = false): ListResult {
  return {
    path,
    parent: "/",
    truncated: false,
    entries: [
      {
        path: path + "/" + name,
        name,
        isDir,
        size: null,
        mtime: null,
        isSymlink: false,
      },
    ],
  }
}

describe("Files workspace header", () => {
  let host: HTMLDivElement
  let root: Root
  const list = vi.mocked(listDirectoryFs)
  const button = (label: string) =>
    host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    host = document.createElement("div")
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    list.mockReset()
    vi.unstubAllGlobals()
  })

  async function render(path: string) {
    await act(async () =>
      root.render(
        <TooltipProvider>
          <Shortcuts />
          <ProjectFileTree projectPath={path} defaultOpen />
        </TooltipProvider>
      )
    )
  }

  it("leaves Shift+Tab available to move back through file actions", async () => {
    list.mockResolvedValueOnce(listing("/work/keys", "readme.md"))
    await render("/work/keys")
    const backTab = new KeyboardEvent("keydown", {
      key: "Tab",
      code: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    button("Refresh workspace files").dispatchEvent(backTab)
    expect(backTab.defaultPrevented).toBe(false)
  })

  it("keeps the workspace toggle a valid drop target when the path tooltip is attached", async () => {
    list
      .mockResolvedValueOnce(listing("/work/web", "src", true))
      .mockResolvedValueOnce(listing("/work/web/src", "main.ts"))
    await render("/work/web")
    const toggle = button("Workspace: web")
    expect(toggle.getAttribute("aria-description")).toContain("/work/web")
    expect(toggle.getAttribute("aria-description")).toContain("1 loaded")
    await act(async () =>
      host
        .querySelector<HTMLElement>('[data-betterc0de-file-tree-path="src"]')!
        .click()
    )
    expect(toggle.getAttribute("aria-description")).toContain("2 loaded")
    const child = host.querySelector<HTMLElement>(
      '[data-betterc0de-file-tree-path="src/main.ts"]'
    )!
    const drag = (target: HTMLElement, type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, "dataTransfer", {
        value: { types: [FILE_TREE_DRAG_TYPE], setData: vi.fn() },
      })
      act(() => {
        target.dispatchEvent(event)
      })
    }
    drag(child, "dragstart")
    drag(toggle, "dragover")
    expect(toggle.closest('[data-file-tree-drop-target="true"]')).not.toBeNull()
    drag(child, "dragend")
    expect(host.querySelector("[data-file-tree-drop-target]")).toBeNull()
  })

  it("opens a collapsed root when creating a file or folder", async () => {
    list.mockResolvedValueOnce(listing("/work/desk", "file.txt"))
    await render("/work/desk")
    const toggle = button("Workspace: desk")
    for (const kind of ["file", "folder"]) {
      act(() => toggle.click())
      expect(toggle.getAttribute("aria-expanded")).toBe("false")
      await act(async () => button("New " + kind).click())
      expect(toggle.getAttribute("aria-expanded")).toBe("true")
      const input = host.querySelector(`input[placeholder="${kind} name"]`)
      expect(document.activeElement).toBe(input)
      act(() => {
        input!.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        )
      })
    }
  })

  it("shows a manual refresh once, keeps the old list visible and clears the busy state", async () => {
    list.mockResolvedValueOnce(listing("/work/sample", "old.ts"))
    await render("/work/sample")
    let finish!: (value: ListResult) => void
    list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const refresh = button("Refresh workspace files")
    act(() => refresh.click())
    expect(refresh.getAttribute("aria-busy")).toBe("true")
    expect(host.textContent).toContain("old.ts")
    act(() => refresh.click())
    expect(list).toHaveBeenCalledTimes(2)
    await act(async () => finish(listing("/work/sample", "new.ts")))
    expect(host.textContent).toContain("new.ts")
    expect(host.textContent).not.toContain("old.ts")
    expect(refresh.hasAttribute("aria-busy")).toBe(false)
  })
})
