// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { chatAttachmentsSchema } from "@betterc0de/schema/chat-attachment"
import {
  PromptInput,
  PromptInputProvider,
  PromptInputTextarea,
  type AttachmentDrafts,
  type PromptInputMessage,
  type PromptInputProps,
} from "@/components/ai-elements/prompt-input"
import * as runtime from "@/services/backend/runtime"
import { ComposerAttachments } from "./composer-attachments"

describe("pending attachments", () => {
  let host: HTMLDivElement
  let root: Root
  let drafts: AttachmentDrafts
  const send = vi.fn<(message: PromptInputMessage) => void>()
  const onError = vi.fn()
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
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  function render(
    thread?: string,
    imageAttachmentPolicy?: PromptInputProps["imageAttachmentPolicy"]
  ) {
    const composer = (
      <PromptInput
        multiple
        imageAttachmentPolicy={imageAttachmentPolicy}
        onError={onError}
        onSubmit={send}
      >
        <ComposerAttachments simple />
        <PromptInputTextarea />
      </PromptInput>
    )
    act(() =>
      root.render(
        thread ? (
          <PromptInputProvider
            resetKey={thread}
            attachmentDrafts={drafts}
            initialInput="Compare these files"
          >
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

  async function submit() {
    await act(async () => {
      host
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
      await vi.waitFor(
        () =>
          expect(send.mock.calls.length + onError.mock.calls.length).toBe(1),
        { timeout: 3000 }
      )
    })
  }

  it("submits two full screenshots over 1 MiB each after encoding", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({
      width: 1280,
      height: 720,
      close: vi.fn(),
    }))
    render("one", {
      autoResize: true,
      maxWidth: 2000,
      maxHeight: 2000,
      maxBase64Bytes: 5 * 1024 * 1024,
    })
    const bytes = [Buffer.alloc(800 * 1024, 1), Buffer.alloc(800 * 1024, 2)]
    attach(
      ...bytes.map(
        (data, i) => new File([data], `${i}.png`, { type: "image/png" })
      )
    )
    await submit()
    expect(onError).not.toHaveBeenCalled()
    const files = chatAttachmentsSchema.parse(send.mock.calls[0]![0].files)
    expect(files.map((file) => file.url)).toEqual(
      bytes.map((data) => `data:image/png;base64,${data.toString("base64")}`)
    )
  })

  it("keeps the whole draft if one image fails its project limits", async () => {
    render("one", {
      autoResize: false,
      maxWidth: 2000,
      maxHeight: 2000,
      maxBase64Bytes: 1024,
    })
    attach(new File(["abc"], "notes.txt"), image)
    await submit()
    expect(send).not.toHaveBeenCalled()
    expect(onError.mock.calls[0]![0].message).toContain("shot.png")
    expect(host.querySelector("textarea")?.value).toBe("Compare these files")
    expect(host.textContent).toContain("shot.png")
    expect(host.textContent).toContain("notes.txt")
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })

  it("reports an unreadable file and preserves it for retry", async () => {
    vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementationOnce(
      function (this: FileReader) {
        this.dispatchEvent(new ProgressEvent("error"))
      }
    )
    render("one")
    attach(image)
    await submit()
    expect(send).not.toHaveBeenCalled()
    expect(onError.mock.calls[0]![0].message).toContain(
      "Could not read shot.png"
    )
    expect(host.textContent).toContain("shot.png")
    onError.mockClear()
    await submit()
    expect(send.mock.calls[0]![0].text).toBe("Compare these files")
    expect(host.textContent).not.toContain("shot.png")
  })

  it("rejects an oversized file before reading it", async () => {
    const read = vi.spyOn(FileReader.prototype, "readAsDataURL")
    render("one")
    attach(new File([new Uint8Array(4 * 1024 * 1024)], "large.pdf"))
    await submit()
    expect(read).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(onError.mock.calls[0]![0].message).toContain(
      "large.pdf is too large"
    )
    expect(host.textContent).toContain("large.pdf")
  })

  it.each([
    { remote: true, fileCount: 2, kib: 800, limit: "2 MiB" },
    { remote: false, fileCount: 4, kib: 3072, limit: "16 MiB" },
  ])(
    "keeps all files when their combined data exceeds $limit",
    async ({ remote, fileCount, kib, limit }) => {
      vi.spyOn(runtime, "isRemoteRuntime").mockReturnValue(remote)
      render("one")
      const data = new Uint8Array(kib * 1024)
      const files = Array.from(
        { length: fileCount },
        (_, i) => new File([data], `${i}.pdf`)
      )
      attach(...files)
      await submit()
      expect(send).not.toHaveBeenCalled()
      expect(onError.mock.calls[0]![0].message).toContain(limit)
      for (const file of files) expect(host.textContent).toContain(file.name)
    }
  )

  it("rejects too many attachments before trying to read them", async () => {
    const read = vi.spyOn(FileReader.prototype, "readAsDataURL")
    render("one")
    attach(...Array.from({ length: 33 }, (_, i) => new File(["a"], `${i}.txt`)))
    await submit()
    expect(read).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(onError.mock.calls[0]![0].code).toBe("max_files")
    expect(host.textContent).toContain("32.txt")
  })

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
    await submit()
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
