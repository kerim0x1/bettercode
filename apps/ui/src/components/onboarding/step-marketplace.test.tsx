// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { MarketplaceStep } from "@/components/onboarding/step-marketplace"
import { getElectronApi } from "@/services/ipc-facade"

vi.mock("@/services/ipc-facade", () => ({ getElectronApi: vi.fn() }))

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it("installs a server and lists only what it can install", async () => {
  const installed: { id: string }[] = []
  const mcpInstall = vi.fn(async (server: { id: string }) => {
    installed.push(server)
    return { ok: true }
  })
  vi.mocked(getElectronApi).mockReturnValue({
    mcpInstall,
    mcpList: async () => [...installed],
  } as unknown as ReturnType<typeof getElectronApi>)
  await act(async () => root.render(<MarketplaceStep />))
  expect(host.textContent).not.toContain("PlanetScale")

  const card = [...host.querySelectorAll("p")]
    .find((node) => node.textContent === "Context7")!
    .closest(".rounded-xl")!
  await act(async () => card.querySelector("button")!.click())

  expect(mcpInstall).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      id: "mcp-context7",
      args: ["-y", "@upstash/context7-mcp"],
    })
  )
  expect(card.textContent).toContain("Installed")
})
