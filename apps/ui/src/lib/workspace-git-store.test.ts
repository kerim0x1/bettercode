import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { GitStatus } from "@betterc0de/schema"

const gitApiMocks = vi.hoisted(() => ({
  isGitRepo: vi.fn(),
  gitStatus: vi.fn(),
  gitDiff: vi.fn(),
  gitListBranches: vi.fn(),
}))

const coreApiMocks = vi.hoisted(() => ({
  listProjects: vi.fn(),
}))

vi.mock("@/services/backend/gitApi", () => gitApiMocks)
vi.mock("@/services/backend/coreApi", () => coreApiMocks)

import {
  getWorkspaceGitSnapshot,
  invalidateWorkspaceGit,
  isPathInWorkspace,
  loadWorkspaceBranches,
  normalizeWorkspaceGitKey,
  refreshWorkspaceGit,
  prefetchWorkspaceGit,
  resetWorkspaceGitStore,
} from "./workspace-git-store"
import {
  getCachedProjects,
  invalidateProjectsCache,
  loadProjectsCached,
  resetProjectsCache,
} from "./projects-store"

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function makeStatus(overrides: Partial<GitStatus> = {}): GitStatus {
  return {
    branch: "main",
    is_clean: true,
    staged: [],
    modified: [],
    untracked: [],
    ahead: 0,
    behind: 0,
    upstream: "origin/main",
    ...overrides,
  }
}

describe("workspace-git-store", () => {
  beforeEach(() => {
    resetWorkspaceGitStore()
    vi.clearAllMocks()
  })

  afterEach(() => {
    resetWorkspaceGitStore()
  })

  it("normalizes paths and checks workspace boundaries without prefix false positives", () => {
    expect(normalizeWorkspaceGitKey("C:\\Users\\Dev\\Repo\\")).toBe(
      "c:/users/dev/repo"
    )
    expect(normalizeWorkspaceGitKey("c:/users/dev/repo")).toBe(
      "c:/users/dev/repo"
    )
    const root = normalizeWorkspaceGitKey("/work/repo")!
    expect(isPathInWorkspace(root, "/work/repo")).toBe(true)
    expect(isPathInWorkspace(root, "/work/repo/src/index.ts")).toBe(true)
    expect(isPathInWorkspace(root, "/work/repo2/src/index.ts")).toBe(false)
    expect(isPathInWorkspace(root, "/work/other")).toBe(false)
  })

  it("retries a failed prefetch immediately and shares the retry", async () => {
    gitApiMocks.isGitRepo
      .mockRejectedValueOnce(new Error("Backend unavailable"))
      .mockResolvedValue(true)
    gitApiMocks.gitStatus.mockResolvedValue(makeStatus())
    await refreshWorkspaceGit("/repo")
    expect(getWorkspaceGitSnapshot("/repo").error).toBe("Backend unavailable")
    prefetchWorkspaceGit("/repo")
    expect(gitApiMocks.isGitRepo).toHaveBeenCalledTimes(2)
    await refreshWorkspaceGit("/repo")
    expect(gitApiMocks.gitStatus).toHaveBeenCalledTimes(1)
    expect(getWorkspaceGitSnapshot("/repo")).toMatchObject({
      isRepo: true,
      error: null,
    })
  })

  it("deduplicates concurrent refreshes and skips isGitRepo on subsequent polls", async () => {
    gitApiMocks.isGitRepo.mockResolvedValue(true)
    gitApiMocks.gitStatus.mockResolvedValue(makeStatus({ branch: "feat/fast" }))

    await Promise.all([
      refreshWorkspaceGit("/repo"),
      refreshWorkspaceGit("/repo/"),
      refreshWorkspaceGit("/repo"),
    ])

    expect(gitApiMocks.isGitRepo).toHaveBeenCalledTimes(1)
    expect(gitApiMocks.gitStatus).toHaveBeenCalledTimes(1)
    expect(getWorkspaceGitSnapshot("/repo")).toMatchObject({
      isRepo: true,
      loading: false,
      status: expect.objectContaining({ branch: "feat/fast" }),
    })

    // Second refresh skips `/git/is-repo` because the workspace is already known to be a repo.
    gitApiMocks.gitStatus.mockResolvedValueOnce(
      makeStatus({ branch: "feat/next", modified: ["a.ts"], is_clean: false })
    )
    await refreshWorkspaceGit("/repo", { force: true })

    expect(gitApiMocks.isGitRepo).toHaveBeenCalledTimes(1)
    expect(gitApiMocks.gitStatus).toHaveBeenCalledTimes(2)
    expect(getWorkspaceGitSnapshot("/repo").status?.branch).toBe("feat/next")
  })

  it("skips gitDiff completely when the working tree has no modified files, and parses stats when dirty", async () => {
    gitApiMocks.isGitRepo.mockResolvedValue(true)
    gitApiMocks.gitStatus.mockResolvedValueOnce(makeStatus({ modified: [] }))

    await refreshWorkspaceGit("/repo", { includeDiffStats: true })
    expect(gitApiMocks.gitDiff).not.toHaveBeenCalled()
    expect(getWorkspaceGitSnapshot("/repo").diffStats).toEqual({
      additions: 0,
      deletions: 0,
      byFile: {},
      truncated: false,
    })

    gitApiMocks.gitStatus.mockResolvedValueOnce(
      makeStatus({ is_clean: false, modified: ["src/app.ts"] })
    )
    gitApiMocks.gitDiff.mockResolvedValueOnce({
      diffText: [
        "diff --git a/src/app.ts b/src/app.ts",
        "--- a/src/app.ts",
        "+++ b/src/app.ts",
        "@@ -1 +1,2 @@",
        "-old",
        "+new1",
        "+new2",
      ].join("\n"),
      truncated: false,
      totalBytes: 120,
    })

    await refreshWorkspaceGit("/repo", { force: true, includeDiffStats: true })
    expect(gitApiMocks.gitDiff).toHaveBeenCalledTimes(1)
    expect(getWorkspaceGitSnapshot("/repo").diffStats).toEqual({
      additions: 2,
      deletions: 1,
      byFile: { "src/app.ts": { additions: 2, deletions: 1 } },
      truncated: false,
    })
  })

  it("polls for counts without patches, preserving odd paths, binary files and renames", async () => {
    gitApiMocks.isGitRepo.mockResolvedValue(true)
    gitApiMocks.gitStatus.mockResolvedValueOnce(
      makeStatus({
        is_clean: false,
        modified: ["a\tb\nc", "bin", "new", "__proto__"],
      })
    )
    gitApiMocks.gitDiff.mockResolvedValueOnce({
      diffText: [
        "3\t8\ta\tb\nc",
        "-\t-\tbin",
        "7\t2\t",
        "old",
        "new",
        "1\t1\t__proto__",
        "2\t1\t",
        "old2",
        "",
      ].join("\0"),
      truncated: true,
    })
    await refreshWorkspaceGit("/repo", { includeDiffStats: true })
    expect(gitApiMocks.gitDiff).toHaveBeenCalledWith("/repo", "numstat")
    expect(getWorkspaceGitSnapshot("/repo").diffStats).toEqual({
      additions: 11,
      deletions: 11,
      byFile: {
        "a\tb\nc": { additions: 3, deletions: 8 },
        bin: { additions: 0, deletions: 0 },
        new: { additions: 7, deletions: 2 },
        ["__proto__"]: { additions: 1, deletions: 1 },
      },
      truncated: true,
    })
  })

  it("does not restore dirty totals after a newer clean checkout", async () => {
    const diff = deferred<{ diffText: string }>()
    gitApiMocks.isGitRepo.mockResolvedValue(true)
    gitApiMocks.gitStatus
      .mockResolvedValueOnce(
        makeStatus({ modified: ["a.ts"], is_clean: false })
      )
      .mockResolvedValueOnce(makeStatus())
    gitApiMocks.gitDiff.mockReturnValueOnce(diff.promise)
    const first = refreshWorkspaceGit("/repo", { includeDiffStats: true })
    await vi.waitFor(() => expect(gitApiMocks.gitDiff).toHaveBeenCalledOnce())
    await refreshWorkspaceGit("/repo", { force: true, includeDiffStats: true })
    diff.resolve({ diffText: "@@ -1 +1,2 @@\n-old\n+one\n+two" })
    await first
    expect(getWorkspaceGitSnapshot("/repo").diffStats?.additions).toBe(0)
  })

  it("upgrades a pending status prefetch to include one requested diff", async () => {
    const repo = deferred<boolean>()
    gitApiMocks.isGitRepo.mockReturnValueOnce(repo.promise)
    gitApiMocks.gitStatus.mockResolvedValueOnce(
      makeStatus({ modified: ["a.ts"], is_clean: false })
    )
    gitApiMocks.gitDiff.mockResolvedValueOnce({ diffText: "" })
    const pending = refreshWorkspaceGit("/repo")
    const totals = refreshWorkspaceGit("/repo", { includeDiffStats: true })
    const second = refreshWorkspaceGit("/repo", { includeDiffStats: true })
    repo.resolve(true)
    await Promise.all([pending, totals, second])
    expect(gitApiMocks.gitStatus).toHaveBeenCalledOnce()
    expect(gitApiMocks.gitDiff).toHaveBeenCalledOnce()
  })

  it.each(["force", "invalidate"])(
    "keeps the newest branch listing after %s",
    async (mode) => {
      const old = deferred<{ branches: string[]; current: string }>()
      const fresh = { branches: ["main", "next"], current: "next" }
      gitApiMocks.gitListBranches
        .mockReturnValueOnce(old.promise)
        .mockResolvedValueOnce(fresh)
      const first = loadWorkspaceBranches("/repo")
      if (mode === "invalidate")
        invalidateWorkspaceGit("/repo", { branches: true })
      const next = loadWorkspaceBranches("/repo", { force: mode === "force" })
      expect(gitApiMocks.gitListBranches).toHaveBeenCalledTimes(2)
      await next
      old.resolve({ branches: ["main"], current: "main" })
      await first
      expect(getWorkspaceGitSnapshot("/repo").branches).toEqual(fresh)
      expect(await loadWorkspaceBranches("/repo")).toEqual(fresh)
      expect(gitApiMocks.gitListBranches).toHaveBeenCalledTimes(2)
    }
  )

  it("caches and deduplicates branch listings and reloads after invalidation", async () => {
    gitApiMocks.gitListBranches.mockResolvedValue({
      branches: ["main", "feat/a"],
      current: "main",
    })

    const [first, second] = await Promise.all([
      loadWorkspaceBranches("/repo"),
      loadWorkspaceBranches("/repo"),
    ])
    expect(gitApiMocks.gitListBranches).toHaveBeenCalledTimes(1)
    expect(first).toEqual({ branches: ["main", "feat/a"], current: "main" })
    expect(second).toEqual(first)

    // Subsequent call within staleness window hits cache.
    await loadWorkspaceBranches("/repo")
    expect(gitApiMocks.gitListBranches).toHaveBeenCalledTimes(1)

    // Invalidation with `branches: true` forces a fresh backend read on next open.
    invalidateWorkspaceGit("/repo", { branches: true })
    gitApiMocks.gitListBranches.mockResolvedValueOnce({
      branches: ["main", "feat/a", "feat/b"],
      current: "feat/b",
    })
    const refreshed = await loadWorkspaceBranches("/repo")
    expect(gitApiMocks.gitListBranches).toHaveBeenCalledTimes(2)
    expect(refreshed?.current).toBe("feat/b")
  })
})

describe("projects-store", () => {
  beforeEach(() => {
    resetProjectsCache()
    vi.clearAllMocks()
  })

  afterEach(() => {
    resetProjectsCache()
  })

  it.each(["force", "invalidate"])(
    "keeps the newest project list after %s",
    async (mode) => {
      const old = deferred<unknown[]>()
      const fresh = [{ name: "new", path: "/work/new" }]
      coreApiMocks.listProjects
        .mockReturnValueOnce(old.promise)
        .mockResolvedValueOnce(fresh)
      const first = loadProjectsCached()
      if (mode === "invalidate") invalidateProjectsCache()
      const next = loadProjectsCached({ force: mode === "force" })
      expect(coreApiMocks.listProjects).toHaveBeenCalledTimes(2)
      await next
      old.resolve([])
      await first
      expect(getCachedProjects()).toEqual(fresh)
      expect(await loadProjectsCached()).toEqual(fresh)
      expect(coreApiMocks.listProjects).toHaveBeenCalledTimes(2)
    }
  )

  it("caches and deduplicates listProjects reads and reloads after invalidation", async () => {
    coreApiMocks.listProjects.mockResolvedValue([
      { name: "alpha", path: "/work/alpha" },
    ])

    const [a, b] = await Promise.all([
      loadProjectsCached(),
      loadProjectsCached(),
    ])
    expect(coreApiMocks.listProjects).toHaveBeenCalledTimes(1)
    expect(a).toEqual([{ name: "alpha", path: "/work/alpha" }])
    expect(b).toEqual(a)
    expect(getCachedProjects()).toEqual([
      { name: "alpha", path: "/work/alpha" },
    ])

    await loadProjectsCached()
    expect(coreApiMocks.listProjects).toHaveBeenCalledTimes(1)

    invalidateProjectsCache()
    coreApiMocks.listProjects.mockResolvedValueOnce([
      { name: "alpha", path: "/work/alpha" },
      { name: "beta", path: "/work/beta" },
    ])
    const refreshed = await loadProjectsCached()
    expect(coreApiMocks.listProjects).toHaveBeenCalledTimes(2)
    expect(refreshed).toHaveLength(2)
  })
})
