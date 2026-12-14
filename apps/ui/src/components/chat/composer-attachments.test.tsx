// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  PromptInput,
  PromptInputProvider,
  type AttachmentDrafts,
  type PromptInputMessage,
} from "@/components/ai-elements/prompt-input"
import { ComposerAttachments } from "./composer-attachments"

describe("pending attachments", () => {
  let host: HTMLDivElement
  let root: Root
  let drafts: AttachmentDrafts
  const send = vi.fn<(message: PromptInputMessage) => void>()
  const image = new File([new Uint8Array(32 * 1024)], "shot.png", {
    type: "image/png",
  })

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = vi.fn(() => "blob:preview")
        static revokeObjectURL = vi.fn()
      }
    )
    drafts = new Map()
    host = document.createElement("div")
    document.body.appendChild(host)
    root = createRoot(host)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  function render(thread?: string) {
    const composer = (
      <PromptInput multiple onSubmit={send}>
        <ComposerAttachments simple />
      </PromptInput>
    )
    act(() =>
      root.render(
        thread ? (
          <PromptInputProvider resetKey={thread} attachmentDrafts={drafts}>
            {composer}
          </PromptInputProvider>
        ) : (
          composer
        )
      )
    )
  }

  function attach(...files: File[]) {
    const input = host.querySelector("input[type=file]")!
    Object.defineProperty(input, "files", { value: files, configurable: true })
    act(() => {
      input.dispatchEvent(new Event("change", { bubbles: true }))
    })
  }

  it("shows original size and dimensions, previews without sending and removes just one file", async () => {
    render("one")
    attach(
      image,
      new File([new Uint8Array(1.5 * 1024 * 1024)], "details.pdf", {
        type: "application/pdf",
      })
    )
    const img = host.querySelector("img")!
    Object.defineProperties(img, {
      naturalWidth: { value: 1920 },
      naturalHeight: { value: 1080 },
    })
    act(() => {
      img.dispatchEvent(new Event("load"))
    })
    expect(host.textContent).toContain("PNG · 32 KB · 1920 × 1080")
    expect(host.textContent).toContain("PDF · 1.5 MB")
    const trigger = host.querySelector<HTMLButtonElement>(
      '[aria-label="Preview shot.png"]'
    )!
    await act(async () => trigger.click())
    const dialog = document.querySelector("[role=dialog]")!
    expect(dialog.textContent).toContain("PNG · 32 KB · 1920 × 1080")
    expect(dialog.querySelector("img")?.src).toBe("blob:preview")
    await act(async () =>
      dialog
        .querySelector<HTMLButtonElement>("[data-slot=dialog-close]")!
        .click()
    )
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="Remove shot.png"]')!
        .click()
    )
    expect(host.textContent).not.toContain("shot.png")
    expect(host.textContent).toContain("details.pdf")
    expect(send).not.toHaveBeenCalled()
  })

  it("keeps the original size when restoring a draft and handles broken images", () => {
    render("one")
    attach(image)
    render("two")
    expect(host.querySelector("img")).toBeNull()
    render("one")
    expect(host.textContent).toContain("PNG · 32 KB")
    act(() => {
      host.querySelector("img")!.dispatchEvent(new Event("error"))
    })
    expect(host.textContent).toContain("No preview")
    expect(host.textContent).toContain("PNG · 32 KB")
  })

  it("leaves preview metadata out of the submitted file", async () => {
    render()
    attach(new File(["abc"], "notes.txt", { type: "text/plain" }))
    expect(host.textContent).toContain("TXT · 3 B")
    await act(async () => {
      host
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
      await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    })
    expect(send.mock.calls[0]![0].files).toEqual([
      {
        type: "file",
        filename: "notes.txt",
        mediaType: "text/plain",
        url: "data:text/plain;base64,YWJj",
      },
    ])
  })
})
