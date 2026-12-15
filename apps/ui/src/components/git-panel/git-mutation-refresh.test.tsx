// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import {
  resetWorkspaceGitStore,
  refreshWorkspaceGit,
} from "@/lib/workspace-git-store"
import { useGitActions } from "./use-git-actions"
import { useGitRepoState } from "./use-git-repo-state"

const api = vi.hoisted(() => vi.fn())
vi.mock("@/services/backend/contracts", () => ({ invokeContract: api }))
vi.mock("@/lib/chat-store", () => ({
  useChatStore: { getState: () => ({ activeThreadId: null }) },
}))
vi.mock("@/lib/git-commit-message", () => ({
  generateWorkspaceCommitMessage: vi.fn(),
}))

it("uses the mutation event once and keeps a fetched status over an older poll", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  resetWorkspaceGitStore()
  const cwd = "/project"
  const root = createRoot(document.createElement("div"))
  const status = {
    branch: "main",
    modified: [],
    staged: [],
    untracked: [],
    is_clean: true,
    ahead: 0,
    behind: 0,
    upstream: null,
  }
  let finish!: (value: typeof status) => void
  let pendingPoll = false
  api.mockImplementation(async (name: string) => {
    switch (name) {
      case "gitIsRepo":
        return { is_repo: true }
      case "gitStage":
        return {}
      case "gitStatus":
        return pendingPoll
          ? new Promise<typeof status>((resolve) => {
              finish = resolve
            })
          : status
      case "gitFetch":
        return {
          status: {
            ...status,
            behind: 1,
            modified: ["update.ts"],
            is_clean: false,
          },
        }
      case "gitDiff":
        return { diffText: "" }
      default:
        throw new Error(name)
    }
  })
  let current!: ReturnType<typeof useGitRepoState>
  let actions!: ReturnType<typeof useGitActions>
  function Probe() {
    current = useGitRepoState(cwd)
    actions = useGitActions({ cwd, ...current })
    return null
  }
  try {
    await act(async () => root.render(<Probe />))
    expect(current.status).toEqual(status)
    api.mockClear()
    await act(async () => actions.handleStageFile("update.ts"))
    expect(api.mock.calls.map(([name]) => name)).toEqual([
      "gitStage",
      "gitStatus",
    ])
    pendingPoll = true
    const poll = refreshWorkspaceGit(cwd)
    api.mockClear()
    await act(async () => actions.handleFetch())
    expect(api.mock.calls.map(([name]) => name)).toEqual([
      "gitFetch",
      "gitDiff",
    ])
    await act(async () => {
      finish(status)
      await poll
    })
    expect(current.status?.behind).toBe(1)
  } finally {
    await act(async () => root.unmount())
    resetWorkspaceGitStore()
    vi.unstubAllGlobals()
  }
})
