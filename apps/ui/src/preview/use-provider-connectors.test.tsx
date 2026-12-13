// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { builtinProviders } from "@/lib/builtin-providers"
import { HttpError } from "@/lib/errors"
import { PROVIDER_METADATA_CHANGED_EVENT } from "@/lib/provider-metadata-events"
import {
  listProviderConnectors,
  type ConnectorSnapshot,
} from "@/services/backend/providersApi"
import { useProviderConnectors } from "./use-provider-connectors"

vi.mock("@/services/backend/providersApi", () => ({
  listProviderConnectors: vi.fn(),
}))

const snapshot = (
  name: string,
  status: "available" | "reported" = "available"
): ConnectorSnapshot => ({
  items: [{ name, source: "codex-app", status }],
  partial: false,
})
function defer() {
  let resolve!: (value: ConnectorSnapshot) => void
  const promise = new Promise<ConnectorSnapshot>((done) => {
    resolve = done
  })
  return { resolve, promise }
}

describe("Provider app synchronization", () => {
  const request = vi.mocked(listProviderConnectors)
  let root: Root
  let host: HTMLDivElement
  function Probe({
    id,
    revision,
    enabled,
  }: {
    id: string
    revision: number
    enabled: boolean
  }) {
    const provider = builtinProviders.find((p) => p.id === "codex")!
    const state = useProviderConnectors(
      { ...provider, providerInstanceId: id },
      enabled,
      revision,
      "workspace"
    )
    return (
      <span
        data-syncing={state.syncing}
        data-error={!!state.failed}
        data-status={state.items[0]?.status}
      >
        {state.items.map((i) => i.name).join(",")}
      </span>
    )
  }
  async function mount(id = "one", revision = 0, enabled = true) {
    await act(async () =>
      root.render(<Probe id={id} revision={revision} enabled={enabled} />)
    )
  }
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    host = document.createElement("div")
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    vi.unstubAllGlobals()
    request.mockReset()
  })

  it("shows a quick report, replaces it with the authoritative list and applies force only to the selected instance", async () => {
    const sync = defer()
    request
      .mockResolvedValueOnce(snapshot("Old", "reported"))
      .mockReturnValueOnce(sync.promise)
      .mockResolvedValue(snapshot("New"))
    await mount()
    expect(host.textContent).toBe("Old")
    expect(host.firstElementChild?.getAttribute("data-syncing")).toBe("true")
    expect(request.mock.calls.map((args) => args[3])).toEqual([
      undefined,
      "auto",
    ])
    await act(async () => sync.resolve({ items: [], partial: false }))
    expect(host.textContent).toBe("")
    expect(host.firstElementChild?.getAttribute("data-syncing")).toBe("false")
    await mount("one", 1)
    expect(request).toHaveBeenLastCalledWith(
      "one",
      "workspace",
      expect.any(AbortSignal),
      "force"
    )
    await mount("two", 1)
    expect(request).toHaveBeenLastCalledWith(
      "two",
      "workspace",
      expect.any(AbortSignal),
      "auto"
    )
    await mount("two", 1, false)
    expect(host.textContent).toBe("")
    expect(request).toHaveBeenCalledTimes(6)
  })

  it("discards late local reads and live replies from a previous provider", async () => {
    const old = defer(),
      current = defer()
    request
      .mockResolvedValueOnce(snapshot("One", "reported"))
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise)
      .mockResolvedValueOnce(snapshot("Two"))
    await mount()
    expect(host.textContent).toBe("One")
    await mount("two")
    expect(request.mock.calls[0]?.[2]?.aborted).toBe(true)
    await act(async () => {
      old.resolve(snapshot("One"))
      current.resolve(snapshot("Earlier", "reported"))
    })
    expect(host.textContent).toBe("Two")
  })

  it("downgrades cached confirmations after a network error and removes them on revoked access", async () => {
    request
      .mockResolvedValueOnce(snapshot("Cached"))
      .mockRejectedValueOnce(new Error("timeout"))
    await mount()
    expect(host.firstElementChild?.getAttribute("data-status")).toBe("reported")
    const late = defer()
    request
      .mockReturnValueOnce(late.promise)
      .mockRejectedValueOnce(
        new HttpError("workspace changed", 409, "/connectors")
      )
    await mount("one", 1)
    await act(async () => late.resolve(snapshot("Other account")))
    expect(host.textContent).toBe("")
  })

  it("keeps a late cached record if refresh failed and invalidates on an account change", async () => {
    const offline = defer()
    request
      .mockReturnValueOnce(offline.promise)
      .mockRejectedValueOnce(new Error("offline"))
    await mount()
    await act(async () => offline.resolve(snapshot("Last report", "reported")))
    expect(host.textContent).toBe("Last report")
    expect(host.firstElementChild?.getAttribute("data-error")).toBe("true")
    const notify = async (providerInstanceId: string) =>
      act(async () => {
        window.dispatchEvent(
          new CustomEvent(PROVIDER_METADATA_CHANGED_EVENT, {
            detail: { providerInstanceId },
          })
        )
      })
    await notify("two")
    expect(request).toHaveBeenCalledTimes(2)
    request.mockResolvedValue({ items: [], partial: false })
    await notify("one")
    expect(request).toHaveBeenCalledTimes(4)
    expect(host.textContent).toBe("")
    expect(host.firstElementChild?.getAttribute("data-error")).toBe("false")
  })
})
