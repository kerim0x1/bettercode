// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useOnboardingStore } from "@/lib/onboarding-store"
import { ImportStep } from "./step-import"

const bridge = vi.hoisted(() => ({
  onboardingScan: vi.fn(),
  onboardingImport: vi.fn(),
}))
vi.mock("@/services/ipc-facade", () => ({ getElectronApi: () => bridge }))
vi.mock("@/services/backend/providersApi", () => ({
  getCliStatus: async () => null,
}))

const initial = useOnboardingStore.getState()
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
  useOnboardingStore.setState(initial, true)
  vi.unstubAllGlobals()
})

it("leaves out one of two servers with the same name", async () => {
  const server = (source: string) => ({
    id: "github",
    name: "github",
    source,
    type: "command",
  })
  const found = (source: string) => ({
    found: true,
    plugins: [],
    skills: [],
    agents: [],
    mcpServers: [server(source)],
  })
  bridge.onboardingScan.mockResolvedValue({
    ok: true,
    claude: found("claude"),
    codex: found("codex"),
  })
  await act(async () => root.render(<ImportStep />))
  const codex = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "githubcodex"
  )!
  act(() => codex.click())
  expect(host.textContent).toContain("1/2")

  await act(() => useOnboardingStore.getState().importSelected())
  expect(bridge.onboardingImport).toHaveBeenCalledWith(
    expect.objectContaining({ mcpServers: [server("claude")] })
  )
})
