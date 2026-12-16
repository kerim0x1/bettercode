// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { resolveCliScanContext } from "@/lib/cli-scan-context"
import { getElectronApi } from "@/services/ipc-facade"
import { useCliAutoSync } from "./use-cli-auto-sync"

vi.mock("@/lib/cli-scan-context", () => ({
  resolveCliScanContext: vi.fn(),
}))
vi.mock("@/services/ipc-facade", () => ({
  getElectronApi: vi.fn(),
}))

function Harness({
  projectPath,
  enabled,
}: {
  projectPath: string | null
  enabled: boolean
}) {
  useCliAutoSync(projectPath, { enabled })
  return null
}

describe("useCliAutoSync startup scheduling", () => {
  let host: HTMLDivElement
  let root: Root
  let cliAutoSync: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    cliAutoSync = vi.fn().mockResolvedValue({
      ok: true,
      imported: { mcpServers: 0, skills: 0, agents: 0 },
      total: { mcpServers: 0, skills: 0, agents: 0 },
    })
    vi.mocked(getElectronApi).mockReturnValue({
      cliAutoSync,
    } as unknown as ReturnType<typeof getElectronApi>)
    vi.mocked(resolveCliScanContext).mockImplementation(async (projectPath) =>
      projectPath ? { projectPath, workspaceTrusted: true } : undefined
    )
    host = document.createElement("div")
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it("waits until enabled and coalesces initial null -> restored project into one scan", async () => {
    await act(async () => {
      root.render(<Harness projectPath={null} enabled={false} />)
    })
    await act(async () => {
      await vi.runAllTimersAsync()
    })
    expect(resolveCliScanContext).not.toHaveBeenCalled()
    expect(cliAutoSync).not.toHaveBeenCalled()

    // Threads finish loading and immediately restore a workspace before idle fires.
    await act(async () => {
      root.render(<Harness projectPath={null} enabled={true} />)
    })
    expect(cliAutoSync).not.toHaveBeenCalled()

    await act(async () => {
      root.render(<Harness projectPath="/repo/app" enabled={true} />)
    })
    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(resolveCliScanContext).toHaveBeenCalledTimes(1)
    expect(resolveCliScanContext).toHaveBeenCalledWith("/repo/app")
    expect(cliAutoSync).toHaveBeenCalledTimes(1)
    expect(cliAutoSync).toHaveBeenCalledWith({
      projectPath: "/repo/app",
      workspaceTrusted: true,
    })
  })

  it("cancels scheduled idle callbacks and skips IPC if unmounted mid-resolution", async () => {
    let idleCallback: IdleRequestCallback | null = null
    const cancelIdleCallback = vi.fn(() => {
      idleCallback = null
    })
    vi.stubGlobal(
      "requestIdleCallback",
      vi.fn((cb: IdleRequestCallback) => {
        idleCallback = cb
        return 42
      })
    )
    vi.stubGlobal("cancelIdleCallback", cancelIdleCallback)

    let resolveContext!: (
      value: { projectPath: string; workspaceTrusted: boolean } | undefined
    ) => void
    vi.mocked(resolveCliScanContext).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveContext = resolve
      })
    )

    await act(async () => {
      root.render(<Harness projectPath="/repo/one" enabled={true} />)
    })
    expect(idleCallback).not.toBeNull()

    await act(async () => {
      root.render(<Harness projectPath="/repo/two" enabled={true} />)
    })
    expect(cancelIdleCallback).toHaveBeenCalledWith(42)

    await act(async () => {
      idleCallback?.({
        didTimeout: false,
        timeRemaining: () => 50,
      })
    })
    expect(resolveCliScanContext).toHaveBeenCalledTimes(1)
    expect(resolveCliScanContext).toHaveBeenCalledWith("/repo/two")

    await act(async () => root.unmount())
    await act(async () => {
      resolveContext({ projectPath: "/repo/two", workspaceTrusted: true })
    })
    expect(cliAutoSync).not.toHaveBeenCalled()
  })
})
