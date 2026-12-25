// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { SecretsEncryptionBanner } from "./secrets-encryption-banner"

const app = vi.hoisted(() => ({ encrypted: false }))
vi.mock("@/services/ipc-facade", () => ({
  getElectronApi: () => ({
    getAppInfo: async () => ({ secretsEncryptionAvailable: app.encrypted }),
  }),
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
  localStorage.clear()
  vi.unstubAllGlobals()
})

async function start(encrypted: boolean) {
  app.encrypted = encrypted
  act(() => root.unmount())
  root = createRoot(host)
  await act(async () => root.render(<SecretsEncryptionBanner />))
  return host.querySelector('[role="alert"]')
}

it("explains a new keyring failure after an older one was dismissed", async () => {
  expect(await start(false)).not.toBeNull()
  act(() => host.querySelector("button")!.click())
  expect(await start(false)).toBeNull()

  expect(await start(true)).toBeNull()
  expect(await start(false)).not.toBeNull()
})
