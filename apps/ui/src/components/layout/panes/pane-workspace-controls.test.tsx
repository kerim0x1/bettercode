// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PaneWorkspaceControls } from "./pane-workspace-controls"

const state = vi.hoisted(() => ({
  projectPath: "/project-a",
  status: {} as Record<string, unknown>,
}))
const git = vi.hoisted(() => ({
  gitCheckoutBranch: vi.fn(),
  gitCommit: vi.fn(),
  gitPush: vi.fn(),
  gitStageAll: vi.fn(),
  openInEditor: vi.fn(),
}))
const branches = vi.hoisted(() => vi.fn())
vi.mock("@/services/backend/gitApi", () => git)
vi.mock("@/services/backend/coreApi", () => ({
  getRuntimeDebugInfo: async () => ({ system: { hostname: "desk" } }),
}))
vi.mock("@/lib/chat-store", () => ({
  useActiveThreadMeta: () => ({ id: "chat", projectPath: state.projectPath }),
}))
vi.mock("@/hooks/use-open-targets", () => ({
  useOpenTargets: () => ({ targets: [] }),
}))
vi.mock("@/lib/workspace-git-store", () => ({
  loadWorkspaceBranches: branches,
  useWorkspaceGit: () => ({
    isRepo: true,
    status: state.status,
    diffStats: null,
    branches: null,
    error: null,
    refresh: vi.fn(),
  }),
}))

const status = {
  branch: "feat/usage",
  staged: [],
  modified: ["a.ts"],
  untracked: [],
  is_clean: false,
  ahead: 0,
  behind: 0,
  upstream: "origin/feat/usage",
}

describe("project card", () => {
  let host: HTMLElement
  let root: Root
  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    state.projectPath = "/project-a"
    state.status = status
    host = document.body.appendChild(document.createElement("section"))
    root = createRoot(host)
    await render()
    if (!button("Commit options")) await click("Project")
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  const render = () => act(async () => root.render(<PaneWorkspaceControls />))
  const button = (label: string) =>
    [...document.querySelectorAll("button")].find(
      (item) =>
        item.getAttribute("aria-label") === label ||
        item.textContent?.trim() === label
    )
  const click = (label: string) =>
    act(async () => {
      button(label)!.click()
    })
  const messageField = () =>
    document.querySelector<HTMLInputElement>('[aria-label="Commit message"]')!

  it("starts the next project without the commit message of the last one", async () => {
    await click("Commit options")
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(messageField(), "fix: project a")
      messageField().dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(messageField().value).toBe("fix: project a")

    state.projectPath = "/project-b"
    await render()
    await click("Commit options")
    expect(messageField().value).toBe("")
  })

  it("does not offer the branches of the last project while the next list loads", async () => {
    branches.mockImplementation((path: string) =>
      path === "/project-a"
        ? Promise.resolve({ branches: ["only-in-a"] })
        : new Promise(() => {})
    )
    await click("Switch branch")
    expect(button("only-in-a")).toBeDefined()

    state.projectPath = "/project-b"
    await render()
    await click("Switch branch")
    expect(button("only-in-a")).toBeUndefined()
  })

  it("publishes a branch that has no upstream yet", async () => {
    state.status = { ...status, modified: [], is_clean: true, upstream: null }
    await render()
    await click("Commit options")
    await click("Publish branch")
    expect(git.gitPush).toHaveBeenCalledWith("/project-a", {
      setUpstream: true,
      branch: "feat/usage",
    })
  })

  it("offers no push for a detached checkout or a pushed branch", async () => {
    await click("Commit options")
    expect(button("Publish branch")).toBeUndefined()
    state.status = { ...status, branch: "HEAD (no branch)", upstream: null }
    await render()
    expect(button("Publish branch")).toBeUndefined()
  })
})
