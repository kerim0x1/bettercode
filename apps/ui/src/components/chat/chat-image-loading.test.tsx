// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { readBinaryFile } from "@/services/backend/workspaceApi"
import { ChatImageGallery, ChatMarkdownImage } from "./chat-image-gallery"

vi.mock("@/services/backend/workspaceApi", async (original) => ({
  ...(await original<typeof import("@/services/backend/workspaceApi")>()),
  readBinaryFile: vi.fn(),
}))

const files = (...paths: string[]) => (
  <ChatImageGallery
    images={paths.map((path) => ({ id: path, path, role: "viewed" }))}
  />
)
let host: HTMLDivElement
let root: Root

const show = (node: ReactNode) => act(async () => root.render(node))

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it("offers a retry when a web image of an answer cannot be loaded", async () => {
  await show(
    <ChatMarkdownImage src="https://example.com/plan.png" alt="The plan" />
  )
  await act(async () =>
    host.querySelector("img")!.dispatchEvent(new Event("error"))
  )
  expect(host.querySelector("img")).toBeNull()
  expect(host.textContent).toContain("Image unavailable")
  expect(host.textContent).toContain("The plan")

  const retry = [...host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Retry")
  )
  await act(async () => retry!.click())
  expect(host.querySelector("img")!.src).toBe("https://example.com/plan.png")
})

it("frees a changed picture only when nothing shows it any more", async () => {
  vi.mocked(readBinaryFile).mockResolvedValue({
    base64: "AAAA",
    size: 3,
  } as Awaited<ReturnType<typeof readBinaryFile>>)
  let created = 0
  const create = vi
    .spyOn(URL, "createObjectURL")
    .mockImplementation(() => `blob:${++created}`)
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  try {
    await show(files("/work/plan.png"))
    expect(host.querySelector("img")!.src).toBe("blob:1")

    window.dispatchEvent(
      new CustomEvent("betterc0de:file-changed", {
        detail: { path: "/work/plan.png" },
      })
    )
    expect(revoke).not.toHaveBeenCalled()

    await show(null)
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:1")
    await show(files("/work/plan.png"))
    expect(host.querySelector("img")!.src).toBe("blob:2")
  } finally {
    create.mockRestore()
    revoke.mockRestore()
  }
})

it("tells pictures apart whose paths differ only in case", async () => {
  vi.mocked(readBinaryFile).mockClear()
  await show(files("/work/A.png", "/work/a.png"))
  expect(readBinaryFile).toHaveBeenCalledTimes(2)
})
