// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { SettingsHooksSection } from "./hooks-section"

const api = vi.hoisted(() => ({
  listRuntimeHooks: vi.fn(),
  saveRuntimeHook: vi.fn(),
  deleteRuntimeHook: vi.fn(),
}))
vi.mock("@/lib/runtime-config", () => api)
vi.mock("@/services/ipc-facade", () => ({ hasElectronApi: () => true }))
vi.mock("@/components/dialogs/confirm-provider", () => ({
  useConfirm: () => vi.fn(),
}))

let host: HTMLElement
let root: Root
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  api.listRuntimeHooks.mockResolvedValue([
    {
      id: "noisy",
      event: "on_commit",
      command: "npm run lint",
      enabled: false,
    },
  ])
  api.saveRuntimeHook.mockResolvedValue(undefined)
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
  await act(async () => root.render(<SettingsHooksSection />))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

const button = (label: string) =>
  [...host.querySelectorAll("button")].filter(
    (item) =>
      item.getAttribute("aria-label")?.startsWith(label) ||
      item.textContent?.trim() === label
  )
const click = (label: string, index = 0) =>
  act(async () => button(label)[index]!.click())
const command = () => host.querySelector<HTMLInputElement>("#hook-command")!
const type = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(command(), value)
    command().dispatchEvent(new Event("input", { bubbles: true }))
  })

it("keeps a hook switched off when its command is corrected", async () => {
  await click("Edit")
  await type("npm run lint:fix")
  await click("Save Hook")
  expect(api.saveRuntimeHook).toHaveBeenCalledWith({
    id: "noisy",
    event: "on_commit",
    command: "npm run lint:fix",
    enabled: false,
  })
})

it("starts a new hook empty after another one was edited", async () => {
  await click("Edit")
  expect(command().value).toBe("npm run lint")
  await click("Cancel")
  await click("Add Hook")
  expect(host.textContent).toContain("New Hook")
  expect(command().value).toBe("")

  await type("echo done")
  await click("Add Hook", 1)
  expect(api.saveRuntimeHook).toHaveBeenCalledWith({
    id: undefined,
    event: "on_message_send",
    command: "echo done",
    enabled: true,
  })
})
