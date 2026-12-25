// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useEditorStore } from "@/lib/editor-store"
import { EditorCommandPaletteDialog } from "./editor-command-palette-dialog"
import { EditorQuickOpenDialog } from "./editor-quick-open-dialog"

vi.mock("@/services/backend/workspaceApi", () => ({
  quickOpenFiles: vi.fn(async () =>
    Array.from({ length: 40 }, (_, index) => ({
      name: `file-${index}.ts`,
      path: `src/file-${index}.ts`,
    }))
  ),
}))

const editorState = useEditorStore.getState()
let host: HTMLElement
let root: Root
const scrolled: string[] = []
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  scrolled.length = 0
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this.textContent ?? "")
  }
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useEditorStore.setState(editorState, true)
  vi.unstubAllGlobals()
})

const press = (key: string) =>
  act(async () => {
    document
      .querySelector('[role="dialog"] input')!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
      )
  })
const options = () => [
  ...document.querySelectorAll<HTMLElement>('[role="option"]:not(:disabled)'),
]
const selected = () =>
  document.querySelector<HTMLElement>('[aria-selected="true"]')!

const palette = (
  props: Partial<Parameters<typeof EditorCommandPaletteDialog>[0]> = {}
) =>
  act(async () =>
    root.render(
      <EditorCommandPaletteDialog
        {...({
          open: true,
          onOpenChange: vi.fn(),
          projectPath: "/work/app",
          appMode: "agent",
          ...props,
        } as Parameters<typeof EditorCommandPaletteDialog>[0])}
      />
    )
  )

it("scrolls to the command that the keys highlight", async () => {
  await palette()
  await press("End")
  expect(selected()).toBe(options().at(-1))
  expect(scrolled.at(-1)).toBe(selected().textContent)

  // Rows that scroll under a resting pointer must not take the highlight.
  const last = selected()
  await act(async () => {
    options()[2]!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
  })
  expect(selected()).toBe(last)
  await act(async () => {
    options()[2]!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }))
  })
  expect(selected()).toBe(options()[2])
})

it("scrolls to the file that the keys highlight", async () => {
  await act(async () =>
    root.render(
      <EditorQuickOpenDialog
        open
        onOpenChange={vi.fn()}
        projectPath="/work/app"
        onOpenFolder={vi.fn()}
      />
    )
  )
  await vi.waitFor(() => expect(options().length).toBeGreaterThan(10))
  await press("ArrowDown")
  await press("ArrowDown")
  expect(selected()).toBe(options()[2])
  expect(scrolled.at(-1)).toBe(selected().textContent)
})

const option = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
    (item) => item.textContent?.startsWith(label)
  )!
const openTab = () =>
  useEditorStore.setState({
    tabs: [{ id: "a", filePath: "/work/app/a.ts", fileName: "a.ts" }],
    activeTabId: "a",
  } as unknown as Partial<typeof editorState>)

it("offers the editor's own commands only while the editor is on screen", async () => {
  openTab()
  const own = [
    "Go to Symbol in File",
    "Split Editor Right",
    "Close Split Editor",
    "Edit with AI",
    "Go to Line",
    "Go to Definition",
    "Find References",
    "Rename Symbol in Open Files",
    "Format Document",
    "Open Browser Preview",
  ]
  await palette({ appMode: "agent" })
  expect(own.filter((label) => !option(label).disabled)).toEqual([])
  expect(option("Copy Path").disabled).toBe(false)

  await palette({ appMode: "editor" })
  expect(own.filter((label) => option(label).disabled)).toEqual([])
})
