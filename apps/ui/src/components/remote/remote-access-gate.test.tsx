// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { RemoteAccessGate } from "./remote-access-gate"

vi.mock("@/services/backend/runtime", () => ({ isRemoteRuntime: () => true }))
vi.mock("@/services/backend/remoteApi", () => ({
  getRemoteBootstrap: async () => ({ enabled: false }),
  pairRemoteBrowser: vi.fn(),
}))

let host: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it("says readably how to turn Remote Access on", async () => {
  await act(async () =>
    root.render(<RemoteAccessGate>{null}</RemoteAccessGate>)
  )
  expect(host.textContent).toContain("or run /remote in a chat, then")
})
