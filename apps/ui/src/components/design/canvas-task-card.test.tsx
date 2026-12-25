// @vitest-environment jsdom
import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createCanvasObject } from "@/lib/canvas-objects"
import { CanvasObjectCard } from "./canvas-object-card"

let host: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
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
describe("task card", () => {
  function Card() {
    const [object, setObject] = useState(
      createCanvasObject("task", { x: 0, y: 0 })
    )
    const [editing, setEditing] = useState(true)
    return (
      <CanvasObjectCard
        object={object}
        selected
        editing={editing}
        panActive={false}
        zoom={1}
        onSelect={vi.fn()}
        onEdit={(id) => setEditing(id !== null)}
        onChange={setObject}
        onMoveStart={vi.fn()}
      />
    )
  }
  const field = (label: string) =>
    host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!

  it("keeps editing when the focus moves from the title to the location", async () => {
    await act(async () => root.render(<Card />))
    expect(document.activeElement).toBe(field("Task name"))
    await act(async () => field("Task location").focus())
    expect(field("Task location").readOnly).toBe(false)
    await press(field("Task location"), "Escape")
    expect(field("Task location").readOnly).toBe(true)
  })

  it("ends editing when the focus leaves the card", async () => {
    await act(async () => root.render(<Card />))
    await act(async () => field("Task name").blur())
    expect(field("Task name").readOnly).toBe(true)
  })
})
