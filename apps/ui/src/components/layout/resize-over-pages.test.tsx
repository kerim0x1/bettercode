// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ConsolePanel } from "./console-panel"
import { DesignModeSurface } from "./design-mode-surface"

vi.mock("@/components/design/design-canvas", () => ({
  DesignCanvas: () => <iframe title="Preview" />,
}))
vi.mock("@/components/design/canvas-element-inspector", () => ({
  CanvasElementInspector: () => null,
}))

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  )
  host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

// jsdom does not route events by position. In a browser a page that takes no
// pointer events leaves the moves and the release to the window.
it.each<[string, string, ReactNode]>([
  [
    "console",
    ".cursor-ns-resize",
    <>
      <iframe title="Page" />
      <ConsolePanel
        consolePanelHeight={300}
        setConsolePanelHeight={() => {}}
        consolePanelOpen
        setConsolePanelOpen={() => {}}
        consoleTab="console"
        setConsoleTab={() => {}}
        consoleLogs={[]}
        setConsoleLogs={() => {}}
        activeThread={null}
        selectedModel={null}
        messageCount={0}
      />
    </>,
  ],
  [
    "Canvas chat",
    "[role=separator]",
    <DesignModeSurface
      providers={[]}
      activeThreadId={null}
      renderChatPanel={() => null}
    />,
  ],
])(
  "keeps an embedded page from taking the mouse while the %s is resized",
  (_name, handle, element) => {
    act(() => root.render(<TooltipProvider>{element}</TooltipProvider>))
    const page = host.querySelector("iframe")!
    const mouse = (target: EventTarget, type: string) =>
      act(() => {
        target.dispatchEvent(
          new MouseEvent(type, { bubbles: true, clientX: 600, clientY: 600 })
        )
      })

    mouse(host.querySelector(handle)!, "mousedown")
    expect(page.style.pointerEvents).toBe("none")
    mouse(document, "mouseup")
    expect(page.style.pointerEvents).toBe("")
  }
)
