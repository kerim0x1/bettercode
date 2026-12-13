// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  hasNativeFolderPicker,
  openWorkspace,
  pickFolder,
} from "@/services/backend/runtime"
import { useProjectFolderPicker } from "./use-project-folder-picker"

vi.mock("@/services/backend/runtime", () => ({
  hasNativeFolderPicker: vi.fn(),
  openWorkspace: vi.fn(),
  pickFolder: vi.fn(),
}))
vi.mock("@/components/dialogs/system-browser-dialog", () => ({
  SystemBrowserDialog: ({
    onPathPicked,
    onOpenChange,
  }: {
    onPathPicked: (path: string) => void
    onOpenChange: (open: boolean) => void
  }) => (
    <div role="dialog">
      <button onClick={() => onPathPicked("/repo")}>Open</button>
      <button onClick={() => onOpenChange(false)}>Cancel</button>
    </div>
  ),
}))

const onPick = vi.fn()
function Panel({ scope }: { scope: string }) {
  const { browse, picking, browser } = useProjectFolderPicker(onPick, scope)
  return (
    <>
      <button onClick={browse} disabled={picking}>
        Browse
      </button>
      {browser}
    </>
  )
}
let host: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  host = document.createElement("div")
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(
    (item) => item.textContent === label
  )!
  await act(async () => button.click())
}

it("uses the registered path and only opens a workspace once in the browser", async () => {
  vi.mocked(hasNativeFolderPicker).mockReturnValue(false)
  let done!: (path: string) => void
  vi.mocked(openWorkspace).mockImplementation(
    () =>
      new Promise((resolve) => {
        done = resolve
      })
  )
  await act(async () => root.render(<Panel scope="chat" />))
  await click("Browse")
  await click("Open")
  await click("Open")
  expect(openWorkspace).toHaveBeenCalledExactlyOnceWith("/repo")
  expect(pickFolder).not.toHaveBeenCalled()
  await act(async () => done("/registered/repo"))
  expect(onPick).toHaveBeenCalledExactlyOnceWith("/registered/repo")
  expect(host.querySelector('[role="dialog"]')).toBeNull()
})

it("ignores an in-flight browser pick after Cancel", async () => {
  vi.mocked(hasNativeFolderPicker).mockReturnValue(false)
  let done!: (path: string) => void
  vi.mocked(openWorkspace).mockImplementation(
    () =>
      new Promise((resolve) => {
        done = resolve
      })
  )
  await act(async () => root.render(<Panel scope="chat" />))
  await click("Browse")
  await click("Open")
  await click("Cancel")
  await act(async () => done("/repo"))
  expect(onPick).not.toHaveBeenCalled()
})

it("keeps the native picker and ignores late replies from a previous chat", async () => {
  vi.mocked(hasNativeFolderPicker).mockReturnValue(true)
  let done!: (path: string) => void
  vi.mocked(pickFolder)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          done = resolve
        })
    )
    .mockResolvedValue("/next")
  await act(async () => root.render(<Panel scope="chat" />))
  await click("Browse")
  expect(host.querySelector('[role="dialog"]')).toBeNull()
  await act(async () => root.render(<Panel scope="next" />))
  await act(async () => done("/old"))
  expect(onPick).not.toHaveBeenCalled()
  await click("Browse")
  expect(onPick).toHaveBeenCalledExactlyOnceWith("/next")
  expect(openWorkspace).not.toHaveBeenCalled()
})
