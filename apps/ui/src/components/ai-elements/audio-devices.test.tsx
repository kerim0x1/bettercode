// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { VoiceMicField } from "@/components/voice-setup/voice-mic-field"

let host: HTMLElement
let root: Root

const useMediaDevices = (value: unknown) =>
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value,
  })
const show = () =>
  act(async () =>
    root.render(<VoiceMicField value="" active onChange={vi.fn()} />)
  )

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  host = document.createElement("div")
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  Reflect.deleteProperty(navigator, "mediaDevices")
  vi.unstubAllGlobals()
})

it("explains why there is no microphone on a page without media devices", async () => {
  // Browsers leave it out on plain http, except on localhost.
  useMediaDevices(undefined)
  await show()
  expect(host.querySelector("[role=alert]")?.textContent).toContain("https")
})

it("lists changed devices without opening the microphone again", async () => {
  const listeners = new Set<() => void>()
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }))
  const enumerateDevices = vi.fn(async () => [])
  useMediaDevices({
    getUserMedia,
    enumerateDevices,
    addEventListener: (_type: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) =>
      listeners.delete(listener),
  })
  await show()
  const opened = getUserMedia.mock.calls.length
  const listed = enumerateDevices.mock.calls.length
  expect(opened).toBeGreaterThan(0)
  await act(async () => listeners.forEach((listener) => listener()))
  expect(enumerateDevices.mock.calls.length).toBeGreaterThan(listed)
  expect(getUserMedia).toHaveBeenCalledTimes(opened)
})
