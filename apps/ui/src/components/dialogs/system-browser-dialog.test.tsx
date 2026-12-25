// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { SystemBrowserDialog } from "./system-browser-dialog"

const fs = vi.hoisted(() => ({
  listDirectoryFs: vi.fn(),
  searchTreeFs: vi.fn(),
  enumerateDrivesFs: vi.fn(async () => ({ entries: [] })),
}))
vi.mock("@/services/backend/filesystem", () => fs)

const folder = (parent: string, name: string) => ({
  name,
  path: `${parent}\\${name}`,
  isDir: true,
  isSymlink: false,
  size: null,
  mtime: null,
})

const picked = vi.fn()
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
  Element.prototype.scrollTo ??= () => {}
  fs.listDirectoryFs.mockImplementation(async (path: string) => ({
    entries: [folder(path, "alpha"), folder(path, "beta")],
    truncated: false,
  }))
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.clearAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const show = (initialPath?: string) =>
  act(async () =>
    root.render(
      <SystemBrowserDialog
        key={initialPath}
        open
        initialPath={initialPath}
        onOpenChange={vi.fn()}
        onPathPicked={picked}
      />
    )
  )
const button = (label: string) =>
  [...document.querySelectorAll("button")].find(
    (item) => item.textContent?.trim() === label
  )!
const click = (label: string) => act(async () => button(label).click())
const search = () =>
  document.querySelector<HTMLInputElement>(
    '[aria-label="Recursive search within current path"]'
  )!
const type = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(search(), value)
    search().dispatchEvent(new Event("input", { bubbles: true }))
  })
const press = (key: string, target: Element = button("Cancel")) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
    )
  })
const lastListed = () => fs.listDirectoryFs.mock.lastCall?.[0]

it("opens the folder on screen unless a row was selected", async () => {
  await show("C:\\work\\app")
  await click("Open folder")
  expect(picked).toHaveBeenLastCalledWith("C:\\work\\app")

  await press("ArrowDown")
  await click("Open folder")
  expect(picked).toHaveBeenLastCalledWith("C:\\work\\app\\alpha")
})

it("lists the folder again on Retry", async () => {
  fs.listDirectoryFs.mockRejectedValueOnce(new Error("The device is not ready"))
  await show("D:\\work")
  expect(document.body.textContent).toContain("The device is not ready")
  await click("Retry")
  expect(fs.listDirectoryFs).toHaveBeenCalledTimes(2)
  expect(document.body.textContent).not.toContain("The device is not ready")
})

it.each([
  ["C:\\Users", "C:\\"],
  ["C:\\Users\\dev", "C:\\Users"],
  ["/home", "/"],
])("goes up from %s to %s and stops at the root", async (from, to) => {
  await show(from)
  await press("Backspace")
  expect(lastListed()).toBe(to)
  if (/[\\/]$/.test(to)) {
    const calls = fs.listDirectoryFs.mock.calls.length
    await press("Backspace")
    expect(fs.listDirectoryFs).toHaveBeenCalledTimes(calls)
  }
})

it("leaves the editing keys to the text in the search field", async () => {
  await show("C:\\work")
  await type("node_modles")
  for (const key of ["ArrowLeft", "Home", "ArrowRight", "End", "Backspace"])
    await press(key, search())
  expect(search().value).toBe("node_modles")
  expect(lastListed()).toBe("C:\\work")
})

it("starts fresh after its host unmounted it", async () => {
  await show("C:\\work")
  await type("alpha")
  await show("D:\\other")
  expect(search().value).toBe("")
  expect(lastListed()).toBe("D:\\other")
})

it("drops the answer of a search that was cleared", async () => {
  vi.useFakeTimers()
  let signal: AbortSignal | undefined
  fs.searchTreeFs.mockImplementation(
    (_root: string, _query: string, options: { signal: AbortSignal }) => {
      signal = options.signal
      return new Promise(() => {})
    }
  )
  await show("C:\\work")
  await type("alpha")
  await act(async () => vi.advanceTimersByTime(300))
  expect(signal?.aborted).toBe(false)
  await type("")
  expect(signal?.aborted).toBe(true)
})
