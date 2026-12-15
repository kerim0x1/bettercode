// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TaskFolders } from "./task-folders"

const folder = { id: "folder", name: "Tests", thread_ids: ["a", "b"] }
let host: HTMLDivElement
let root: Root
const onRemove = vi.fn()
const onDelete = vi.fn()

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
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

async function renderFolder(empty = false) {
  await act(async () =>
    root.render(
      <TaskFolders
        folders={[empty ? { ...folder, thread_ids: [] } : folder]}
        threadsById={new Map()}
        filtering={false}
        renderRow={() => null}
        onPlaceThreads={vi.fn()}
        onMoveFolder={vi.fn()}
        onShiftFolder={vi.fn()}
        onRenameFolder={vi.fn()}
        onRemoveFolder={onRemove}
        onDeleteFolder={onDelete}
      >
        {null}
      </TaskFolders>
    )
  )
  return host.querySelector<HTMLButtonElement>("button[aria-expanded]")!
}

function items() {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
}

describe("personal folder actions", () => {
  it("right-clicks the name without toggling or deleting, and forwards the full folder for confirmation", async () => {
    const trigger = await renderFolder()
    const before = trigger.getAttribute("aria-expanded")
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 60,
      clientY: 92,
    })
    await act(async () => {
      trigger.querySelector("span")!.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(true)
    expect(trigger.getAttribute("aria-expanded")).toBe(before)
    expect(items().map((item) => item.textContent)).toEqual([
      "Rename",
      "Move up",
      "Move down",
      "Remove folder only",
      "Delete folder and chats…",
    ])
    expect(onDelete).not.toHaveBeenCalled()
    await act(async () => items().at(-1)!.click())
    expect(onDelete).toHaveBeenCalledWith(folder, 0)
    expect(onRemove).not.toHaveBeenCalled()
  })

  it.each([{ key: "F10", shiftKey: true }, { key: "ContextMenu" }])(
    "opens the same actions with $key",
    async (key) => {
      const trigger = await renderFolder()
      await act(async () => {
        trigger.focus()
        trigger.dispatchEvent(
          new KeyboardEvent("keydown", { ...key, bubbles: true })
        )
      })
      await act(async () =>
        items()
          .find((item) => item.textContent === "Remove folder only")!
          .click()
      )
      expect(onRemove).toHaveBeenCalledWith("folder")
      expect(onDelete).not.toHaveBeenCalled()
    }
  )

  it("offers a single delete action in the ellipsis menu for an empty folder", async () => {
    await renderFolder(true)
    const more = host.querySelector<HTMLButtonElement>(
      '[aria-label="Tests actions"]'
    )!
    await act(async () => {
      more.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
    })
    expect(items().map((item) => item.textContent)).toEqual([
      "Rename",
      "Move up",
      "Move down",
      "Delete folder",
    ])
    await act(async () => items().at(-1)!.click())
    expect(onRemove).toHaveBeenCalledWith("folder")
    expect(onDelete).not.toHaveBeenCalled()
  })
})
