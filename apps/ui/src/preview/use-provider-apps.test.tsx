// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  listProviderApps,
  type AppDirectoryPage,
} from "@/services/backend/providersApi"
import { useProviderApps } from "./use-provider-apps"

vi.mock("@/services/backend/providersApi", () => ({
  listProviderApps: vi.fn(),
}))
const page = (...names: string[]) => ({
  items: names.map((name) => ({
    name,
    slug: name.toLowerCase(),
    id: "connector_" + name,
  })),
  total: 4,
})
function Probe({ account, q }: { account: string | null; q: string }) {
  const result = useProviderApps(account, account ?? "", q, "Project")
  return (
    <button
      data-loading={result.loading}
      data-more={result.more}
      data-failed={!!result.failed}
      onClick={result.loadMore}
    >
      {result.page?.items.map((i) => i.name).join(",")}
    </button>
  )
}
describe("Codex public app search", () => {
  const request = vi.mocked(listProviderApps)
  let host: HTMLDivElement
  let root: Root
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    host = document.createElement("div")
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    vi.unstubAllGlobals()
    vi.useRealTimers()
    request.mockReset()
  })
  const render = async (q = "", account: string | null = "a") =>
    act(async () => root.render(<Probe account={account} q={q} />))
  const el = () => host.querySelector("button")!
  const run = async () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
  it("appends unique records and restarts the directory after a search", async () => {
    request
      .mockResolvedValueOnce(page("A", "B"))
      .mockResolvedValueOnce(page("B", "C", "D"))
      .mockResolvedValueOnce(page("D"))
      .mockResolvedValueOnce(page("A", "B"))
    await render()
    await run()
    expect(el().textContent).toBe("A,B")
    act(() => el().click())
    await run()
    expect(request.mock.calls[1]?.[2]).toBe(2)
    expect(el().textContent).toBe("A,B,C,D")
    expect(el().dataset.more).toBe("false")
    await render("Design")
    expect(el().textContent).toBe("")
    await run()
    expect(el().textContent).toBe("D")
    await render()
    await run()
    expect(request.mock.calls[3]?.[2]).toBe(0)
    expect(el().textContent).toBe("A,B")
  })
  it("debounces searches and ignores late replies from other accounts", async () => {
    let late!: (page: AppDirectoryPage) => void
    request
      .mockReturnValueOnce(
        new Promise((done) => {
          late = done
        })
      )
      .mockResolvedValueOnce(page("Editor"))
    await render("Ar")
    await render("Art")
    await run()
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0]?.[1]).toBe("Art")
    await render("Editor", "b")
    await run()
    expect(request.mock.calls[0]?.[4]?.aborted).toBe(true)
    await act(async () => late(page("Artist")))
    expect(el().textContent).toBe("Editor")
    await render("", null)
    await run()
    expect(el().textContent).toBe("")
    expect(request).toHaveBeenCalledTimes(2)
  })
  it("offers a retry after a failed page and stops on a shortened index", async () => {
    request
      .mockResolvedValueOnce(page("A", "B"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(page())
    await render()
    await run()
    act(() => el().click())
    await run()
    expect(el().textContent).toBe("A,B")
    expect(el().dataset.failed).toBe("true")
    act(() => el().click())
    await run()
    expect(el().dataset.failed).toBe("false")
    expect(el().dataset.more).toBe("false")
  })
})
