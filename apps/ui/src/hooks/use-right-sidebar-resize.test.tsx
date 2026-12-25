// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import { useRightSidebarResize } from "./use-right-sidebar-resize"

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

// jsdom does not route events by position. In a browser a page that takes no
// pointer events leaves the moves and the release to the window.
it("keeps embedded pages from taking the mouse while the panel is resized", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const setWidth = vi.fn()
  function Handle() {
    const { handleRightResizeStart } = useRightSidebarResize({
      rightSidebarWidth: 400,
      setRightSidebarWidth: setWidth,
    })
    return <button onMouseDown={handleRightResizeStart} />
  }
  const frame = document.body.appendChild(document.createElement("iframe"))
  const webview = document.body.appendChild(document.createElement("webview"))
  frame.style.pointerEvents = "auto"
  const pages = () => [frame, webview].map((page) => page.style.pointerEvents)
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  act(() => root.render(<Handle />))
  const mouse = (target: EventTarget, type: string, clientX: number) =>
    act(() => {
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX }))
    })

  mouse(host.querySelector("button")!, "mousedown", 600)
  expect(pages()).toEqual(["none", "none"])
  mouse(document, "mousemove", 550)
  mouse(document, "mouseup", 550)
  expect(setWidth).toHaveBeenLastCalledWith(450)
  expect(pages()).toEqual(["auto", ""])
  act(() => root.unmount())
})
