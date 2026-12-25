// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ItemTile } from "./marketplace-parts"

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

it("shows the next item's icon after one that could not be loaded", () => {
  const show = (icon: string) =>
    act(() => root.render(<ItemTile kind="mcp" name="Item" icon={icon} />))
  show("/broken.svg")
  act(() => {
    host.querySelector("img")!.dispatchEvent(new Event("error"))
  })
  expect(host.querySelector("img")).toBeNull()
  show("/good.svg")
  expect(host.querySelector("img")?.getAttribute("src")).toBe("/good.svg")
})
