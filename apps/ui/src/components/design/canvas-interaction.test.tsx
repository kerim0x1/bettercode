// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  CANVAS_OBJECTS_STORAGE_KEY,
  type CanvasObject,
} from "@/lib/canvas-objects"
import { TooltipProvider } from "@/components/ui/tooltip"
import { DesignCanvas } from "./design-canvas"

vi.mock("./canvas-project-picker", () => ({ CanvasProjectPicker: () => null }))

let host: HTMLElement
let root: Root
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
  // Radix places a context menu at a rectangle that jsdom does not have.
  vi.stubGlobal("DOMRect", { fromRect: (rect: object) => rect })
  Element.prototype.scrollIntoView ??= () => {}
  localStorage.clear()
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

const press = (target: Element, key: string) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
    )
  })
const stored = () =>
  JSON.parse(
    localStorage.getItem(CANVAS_OBJECTS_STORAGE_KEY)!
  ) as CanvasObject[]
const board = () => host.querySelector("[data-canvas-viewport]")!

async function openBoard() {
  await act(async () =>
    root.render(
      <TooltipProvider>
        <DesignCanvas activeThreadId={null} />
      </TooltipProvider>
    )
  )
}

describe("board keys", () => {
  const formatMenu = () =>
    board().querySelector<HTMLElement>('button[aria-haspopup="menu"]')!
  const editing = () => host.querySelector("textarea:not([readonly])") !== null

  /** A selected text object that is not being edited. */
  async function addText() {
    await openBoard()
    await press(board(), "t")
    await act(async () => (document.activeElement as HTMLElement).blur())
    expect(editing()).toBe(false)
    expect(formatMenu()).not.toBeNull()
  }

  it("leaves the keys of an open menu to the menu", async () => {
    await addText()
    const before = stored()
    await press(formatMenu(), "Enter")
    const menu = document.querySelector('[role="menu"]')!
    expect(menu).not.toBeNull()
    for (const key of ["ArrowDown", "ArrowRight", "n", "r"])
      await press(document.querySelector('[role="menuitem"]')!, key)
    expect(stored()).toEqual(before)
    expect(host.querySelector("[data-canvas-note]")).toBeNull()

    await press(board(), "ArrowDown")
    expect(stored()[0]!.y).toBe(before[0]!.y + 1)
  })

  it("leaves Enter to a focused button", async () => {
    await addText()
    await press(board().querySelector('button[title^="Bold"]')!, "Enter")
    expect(editing()).toBe(false)
    await press(board(), "Enter")
    expect(editing()).toBe(true)
  })

  it("forgets the spot of a context menu that was closed", async () => {
    await openBoard()
    const open = () =>
      act(async () => {
        board().dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: 700,
            clientY: 500,
          })
        )
      })
    await open()
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      (entry) => entry.textContent === "Add shape here"
    ) as HTMLElement
    await act(async () => item.click())
    expect(stored()[0]).toMatchObject({ x: 700, y: 500 })

    await open()
    await press(document.querySelector('[role="menu"]')!, "Escape")
    expect(document.querySelector('[role="menu"]')).toBeNull()
    await press(board(), "r")
    expect(stored()).toHaveLength(2)
    expect(stored()[1]).not.toMatchObject({ x: 700, y: 500 })
  })
})
