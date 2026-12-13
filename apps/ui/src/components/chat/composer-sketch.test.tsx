// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ComposerSketch from "./composer-sketch"

describe("Composer sketch", () => {
  let root: Root
  let pad: SVGSVGElement
  const attach = vi.fn<(file: File) => void>()
  const close = vi.fn(() => root.render(null))
  const button = (label: string) =>
    [...document.querySelectorAll("button")].find(
      (item) => item.textContent?.trim() === label
    )!

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    root = createRoot(document.createElement("div"))
    await act(async () =>
      root.render(<ComposerSketch onAttach={attach} onClose={close} />)
    )
    pad = document.querySelector<SVGSVGElement>(
      'svg[aria-label="Sketch area"]'
    )!
    pad.setPointerCapture = vi.fn()
    vi.spyOn(pad, "getBoundingClientRect").mockReturnValue({
      x: 10,
      y: 20,
      left: 10,
      top: 20,
      right: 330,
      bottom: 220,
      width: 320,
      height: 200,
      toJSON: () => ({}),
    })
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    vi.restoreAllMocks()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  function pointer(type: string, clientX = 90, pointerId = 1) {
    const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 120 })
    Object.assign(event, { pointerId, pointerType: "pen" })
    act(() => {
      pad.dispatchEvent(event)
    })
  }
  function draw() {
    pointer("pointerdown")
    pointer("pointermove", 250)
    pointer("pointerup", 250)
  }
  function mockExport() {
    const context = { fillRect: vi.fn(), stroke: vi.fn() }
    vi.stubGlobal("Path2D", class {})
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D
    )
    const encode = vi.spyOn(HTMLCanvasElement.prototype, "toBlob")
    return { context, encode }
  }

  it("tracks a single pointer, undoes whole strokes and never attaches an empty image", () => {
    expect(document.activeElement).toBe(
      document.querySelector('[data-slot="dialog-title"]')
    )
    expect(button("Attach sketch").disabled).toBe(true)
    draw()
    const first = pad.firstElementChild!.getAttribute("d")
    expect(first).toContain("M320 400")
    expect(first).toContain("L960 400")
    pointer("pointerdown")
    pointer("pointermove", 170, 2)
    pointer("pointerup")
    expect(pad.firstElementChild!.getAttribute("d")).not.toContain("640 400")
    act(() => button("Undo").click())
    expect(pad.firstElementChild!.getAttribute("d")).toBe(first)
    act(() => button("Clear").click())
    expect(button("Undo").disabled).toBe(true)
    expect(button("Attach sketch").disabled).toBe(true)
    expect(attach).not.toHaveBeenCalled()
  })

  it("keeps the sketch on export failure and attaches only the retried PNG", async () => {
    const { context, encode } = mockExport()
    encode
      .mockImplementationOnce((callback) => callback(null))
      .mockImplementationOnce((callback) => callback(new Blob(["pixels"])))
    draw()
    await act(async () => button("Attach sketch").click())
    expect(document.querySelector('[role="alert"]')).toBeTruthy()
    expect(attach).not.toHaveBeenCalled()
    await act(async () => button("Attach sketch").click())
    expect(encode).toHaveBeenLastCalledWith(expect.any(Function), "image/png")
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 1280, 800)
    expect(context.stroke).toHaveBeenCalledTimes(2)
    expect(attach).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        type: "image/png",
        name: expect.stringMatching(/^sketch-.*\.png$/),
      })
    )
    expect(close).toHaveBeenCalledOnce()
  })

  it("discards a delayed export when the dialog is cancelled", async () => {
    let finish!: BlobCallback
    mockExport().encode.mockImplementation((callback) => {
      finish = callback
    })
    draw()
    await act(async () => button("Attach sketch").click())
    await act(async () => button("Cancel").click())
    await act(async () => finish(new Blob(["pixels"])))
    expect(attach).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()
  })
})
