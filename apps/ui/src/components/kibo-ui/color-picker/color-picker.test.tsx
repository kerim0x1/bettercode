// @vitest-environment jsdom
import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import Color from "color"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ColorPicker, ColorPickerHue, ColorPickerSelection } from "./index"

let host: HTMLElement
let root: Root
const changes: string[] = []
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
  changes.length = 0
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

/** Stores the picked colour as text, like the preview's colour field. */
function Field({ start }: { start: string }) {
  const [hex, setHex] = useState(start)
  return (
    <ColorPicker
      value={hex}
      onChange={(value) => {
        const [r, g, b] = value as number[]
        const next = Color.rgb(r!, g!, b!).hex()
        changes.push(next)
        // A parent that never settles would hang the test instead of failing.
        if (changes.length < 20) setHex(next)
      }}
    >
      <ColorPickerSelection data-area />
      <ColorPickerHue />
    </ColorPicker>
  )
}
const render = (start: string) =>
  act(async () => root.render(<Field start={start} />))
const hue = () => host.querySelector('[role="slider"]')!
const press = (key: string) =>
  act(async () => {
    hue().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }))
  })
const marker = () => host.querySelector<HTMLElement>("[data-area] > div")!.style

describe("ColorPicker", () => {
  it.each(["#000000", "#808080", "#FFFFFF", "#336699"])(
    "leaves %s alone until the user picks something",
    async (start) => {
      await render(start)
      expect(changes).toEqual([])
    }
  )

  it("shows where the current colour is", async () => {
    await render("#336699")
    expect(parseFloat(marker().left)).toBeCloseTo(50)
    expect(parseFloat(marker().top)).toBeCloseTo(100 * (1 - 40 / 75))
  })

  it("keeps a hue that is chosen while the colour is still black", async () => {
    await render("#000000")
    await press("PageUp")
    const chosen = Number(hue().getAttribute("aria-valuenow"))
    expect(chosen).toBeGreaterThan(0)
    expect(changes).toEqual(["#000000"])

    const area = host.querySelector<HTMLElement>("[data-area]")!
    area.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect
    const pointer = (target: EventTarget, type: string, x: number, y: number) =>
      act(async () => {
        target.dispatchEvent(
          new MouseEvent(type, { bubbles: true, clientX: x, clientY: y })
        )
      })
    await pointer(area, "pointerdown", 100, 100)
    await pointer(window, "pointermove", 100, 0)
    expect(changes).toHaveLength(2)
    expect(Color(changes[1]).hue()).toBeCloseTo(chosen, 0)
    expect(hue().getAttribute("aria-valuenow")).toBe(String(chosen))
  })
})
