// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ChatMarkdownImage } from "./chat-image-gallery"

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
