// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { MarketplaceItem } from "@/lib/marketplace-data"
import { useMarketplaceCatalog } from "./use-marketplace-catalog"

const api = vi.hoisted(() => ({
  servers: [] as { id: string; name: string; command: string }[],
  mcpList: vi.fn(),
  mcpInstall: vi.fn(),
  mcpRemove: vi.fn(),
}))
vi.mock("@/services/ipc-facade", () => ({ getElectronApi: () => api }))

const item = {
  id: "files",
  name: "Files",
  category: "mcp",
  command: "npx",
  args: ["files-server"],
} as unknown as MarketplaceItem

let catalog: ReturnType<typeof useMarketplaceCatalog>
function Probe() {
  catalog = useMarketplaceCatalog({ includeSkills: false })
  return null
}

let host: HTMLElement
let root: Root
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  api.servers = []
  api.mcpList.mockImplementation(async () => api.servers)
  api.mcpInstall.mockImplementation(async () => {
    api.servers = [{ id: "files", name: "Files", command: "npx" }]
    return { ok: true }
  })
  api.mcpRemove.mockImplementation(async () => {
    api.servers = []
    return { ok: true }
  })
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
  await act(async () => root.render(<Probe />))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it("offers a server again after it was removed", async () => {
  expect(catalog.isInstalled(item)).toBe(false)
  await act(async () => catalog.install(item))
  expect(catalog.isInstalled(item)).toBe(true)

  await act(async () => catalog.removeServer(catalog.servers[0]!))
  await act(async () => catalog.confirmRequest!.onConfirm())
  expect(catalog.servers).toEqual([])
  expect(catalog.isInstalled(item)).toBe(false)
})
