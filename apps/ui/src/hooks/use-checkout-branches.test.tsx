// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { gitListBranches, isGitRepo } from "@/services/backend/gitApi"
import { checkoutKey } from "@/lib/checkout-path"
import { useCheckoutBranches } from "./use-checkout-branches"

vi.mock("@/lib/runtime-config", () => ({ canManageRuntimeConfig: () => true }))
vi.mock("@/services/backend/gitApi", () => ({
  isGitRepo: vi.fn(),
  gitListBranches: vi.fn(),
}))

function Panel({ paths }: { paths: string[] }) {
  const branches = useCheckoutBranches(paths)
  return (
    <output>
      {paths.map((path) => branches.get(checkoutKey(path)) || "–").join(",")}
    </output>
  )
}
let host: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  host = document.createElement("div")
  root = createRoot(host)
  vi.mocked(isGitRepo).mockResolvedValue(true)
  vi.mocked(gitListBranches).mockResolvedValue({
    current: "main",
    branches: ["main"],
  })
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})
const mutate = (cwd: string, kind?: string) => {
  const event = kind
    ? "betterc0de:git-mutated"
    : "betterc0de:workspace-turn-finished"
  window.dispatchEvent(new CustomEvent(event, { detail: { cwd, kind } }))
}

it("shares reads across views, normalizes Windows paths, and skips nonlocal locations", async () => {
  const paths = [
    "C:\\repo",
    "c:/REPO/",
    "//server/share",
    "\\\\host\\repo",
    "/\\host\\repo",
    "../repo",
    "https://host/path",
  ]
  await act(async () =>
    root.render(
      <>
        <Panel paths={paths} />
        <Panel paths={["C:/repo"]} />
      </>
    )
  )
  expect(isGitRepo).toHaveBeenCalledExactlyOnceWith("C:\\repo")
  expect(gitListBranches).toHaveBeenCalledTimes(1)
  expect(host.firstElementChild?.textContent).toBe("main,main,–,–,–,–,–")
  expect(host.lastElementChild?.textContent).toBe("main")
  await act(async () => {
    mutate("C:/unrelated", "checkout")
    mutate("C:/repo", "stage")
  })
  expect(gitListBranches).toHaveBeenCalledTimes(1)
  vi.mocked(gitListBranches).mockResolvedValue({ current: "new", branches: [] })
  await act(async () => mutate("c:/repo", "checkout"))
  expect(gitListBranches).toHaveBeenCalledTimes(2)
  expect(host.lastElementChild?.textContent).toBe("new")
  await act(async () => root.render(null))
  await act(async () => mutate("c:/repo"))
  expect(gitListBranches).toHaveBeenCalledTimes(2)
})

it("probes only three folders at a time and advances after failures and empty results", async () => {
  const paths = ["/a", "/b", "/c", "/A", "/d"]
  const proceed: Array<(yes: boolean) => void> = []
  vi.mocked(isGitRepo).mockImplementation(
    () => new Promise((resolve) => proceed.push(resolve))
  )
  await act(async () => root.render(<Panel paths={paths} />))
  expect(proceed).toHaveLength(3)
  await act(async () => proceed[1](false))
  expect(proceed).toHaveLength(4)
  vi.mocked(gitListBranches).mockRejectedValueOnce(new Error("moved"))
  await act(async () => proceed[0](true))
  expect(proceed).toHaveLength(5)
  vi.mocked(gitListBranches).mockResolvedValueOnce({
    current: "HEAD",
    branches: [],
  })
  await act(async () => proceed.slice(2).forEach((fn) => fn(true)))
  expect(host.textContent).toBe("–,–,–,main,main")
  expect(isGitRepo).toHaveBeenCalledTimes(5)
})

it("ignores an obsolete read that finishes after the agent switches branches", async () => {
  let first!: (res: { current: string; branches: string[] }) => void
  vi.mocked(gitListBranches).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        first = resolve
      })
  )
  await act(async () => root.render(<Panel paths={["/worktree"]} />))
  await act(async () => mutate("/worktree"))
  expect(gitListBranches).toHaveBeenCalledTimes(2)
  expect(host.textContent).toBe("main")
  await act(async () => first({ current: "obsolete", branches: [] }))
  expect(host.textContent).toBe("main")
})
