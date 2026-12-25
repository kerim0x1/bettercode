// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { HttpError } from "@/lib/errors/types"
import { FilePreview } from "./file-preview"

const api = vi.hoisted(() => ({
  readBinaryFile: vi.fn(),
  status: null as ((event: unknown) => void) | null,
}))
vi.mock("@/services/backend/workspaceApi", () => ({
  readBinaryFile: api.readBinaryFile,
}))
vi.mock("@/services/ipc-facade", () => ({
  getElectronApi: () => ({
    onBackendStatus: (callback: (event: unknown) => void) => {
      api.status = callback
      return () => {}
    },
  }),
}))

let host: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  URL.createObjectURL = () => "blob:preview"
  URL.revokeObjectURL = () => {}
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})
const render = () =>
  act(async () =>
    root.render(
      <FilePreview
        tab={{
          filePath: "/work/app/logo.png",
          fileName: "logo.png",
          fileKind: "image",
        }}
      />
    )
  )

it("reads the file once more after a backend restart", async () => {
  api.readBinaryFile.mockResolvedValue({ base64: "AAAA", size: 3 })
  await render()
  expect(api.readBinaryFile).toHaveBeenCalledTimes(1)
  for (const status of ["restarting", "failed"])
    await act(async () => api.status!({ status }))
  expect(api.readBinaryFile).toHaveBeenCalledTimes(1)
  await act(async () => api.status!({ status: "ready", port: 1 }))
  expect(api.readBinaryFile).toHaveBeenCalledTimes(2)
})

it("says that a file is gone", async () => {
  api.readBinaryFile.mockRejectedValue(
    new HttpError("file not found", 404, "/workspace/read-binary")
  )
  await render()
  expect(host.textContent).toContain("This file no longer exists")
})

// jsdom has no layout. These are the classes that a real browser needs to fit
// a tall image and to reach the left edge of a wide one.
it("fits a tall image and keeps a zoomed one reachable", async () => {
  api.readBinaryFile.mockResolvedValue({ base64: "AAAA", size: 3 })
  await render()
  const image = () => host.querySelector("img")!
  const box = () => image().parentElement!.classList
  expect(box().contains("h-full")).toBe(true)
  act(() => host.querySelector<HTMLElement>('[aria-label="Zoom in"]')!.click())
  expect(image().style.width).toBe("125%")
  expect(box().contains("justify-center")).toBe(false)
  expect(image().classList.contains("m-auto")).toBe(true)
  expect(image().classList.contains("shrink-0")).toBe(true)
})
