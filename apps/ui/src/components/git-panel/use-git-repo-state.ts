import { useCallback, useEffect, useRef, useState } from "react"
import type { GitStatus } from "@betterc0de/schema"
import { gitLog } from "@/services/backend/gitApi"
import { useChatStore } from "@/lib/chat-store"
import { resolveLiveThreadBranchUpdate } from "@/lib/git-thread-branch"
import { createLogger } from "@/lib/logger"
import { useWorkspaceGit } from "@/lib/workspace-git-store"
import {
  threadMatchesPanelCwd,
  type FileDiffStats,
  type GitLogEntry,
} from "./git-panel-utils"

const log = createLogger("git-panel")
const EMPTY_DIFF_STATS: Record<string, FileDiffStats> = {}
const EMPTY_BRANCHES: string[] = []

/** Load the checked-out branch on demand, independently of status polling. */
export function useGitHistory(cwd: string, branch?: string, count = 30) {
  const [history, setHistory] = useState<{
    cwd: string
    branch?: string
    entries: GitLogEntry[] | null
  } | null>(null)
  const logRequest = useRef(0)
  const refreshLog = useCallback(async () => {
    // A previous checkout or manual refresh can finish after the latest one.
    const request = ++logRequest.current
    try {
      const { commits } = await gitLog(cwd, count)
      if (request === logRequest.current) {
        setHistory({ cwd, branch, entries: commits })
      }
    } catch (err) {
      if (request !== logRequest.current) return
      log.warn("Failed to load git log", err)
      setHistory({ cwd, branch, entries: null })
    }
  }, [cwd, branch, count])
  return {
    logEntries:
      history?.cwd === cwd && history.branch === branch
        ? history.entries
        : undefined,
    refreshLog,
  }
}

/**
 * The git panel's data layer: backed by the shared workspace git store for
 * repo detection, status, diff stats and branch list, plus on-demand commit
 * log loading.
 *
 * Also keeps the active thread's recorded branch in step with the checked-out
 * branch when the thread works in this folder.
 */
export function useGitRepoState(cwd: string) {
  const {
    isRepo,
    status,
    error: statusError,
    diffStats: workspaceDiffStats,
    branches: workspaceBranches,
    refresh: refreshWorkspaceGit,
    loadBranches: loadWorkspaceBranches,
  } = useWorkspaceGit(cwd, {
    enabled: Boolean(cwd),
    includeDiffStats: true,
  })

  // Optimistic override while a branch checkout is settling.
  const [optimisticBranch, setOptimisticBranch] = useState<{
    cwd: string
    branch: string
  } | null>(null)

  const { logEntries, refreshLog } = useGitHistory(cwd, status?.branch)

  const diffStats = workspaceDiffStats?.byFile ?? EMPTY_DIFF_STATS
  const branches = workspaceBranches?.branches ?? EMPTY_BRANCHES
  const storeBranch = workspaceBranches?.current || status?.branch || ""
  const currentBranch =
    optimisticBranch?.cwd === cwd ? optimisticBranch.branch : storeBranch

  const setCurrentBranch = useCallback(
    (branch: string) => {
      setOptimisticBranch({ cwd, branch })
    },
    [cwd]
  )

  useEffect(() => {
    setOptimisticBranch(null)
  }, [cwd, storeBranch])

  const syncActiveThreadBranch = useCallback(
    (branch: string | null | undefined) => {
      const store = useChatStore.getState()
      const activeThread = store.activeThreadId
        ? store.threads.find((thread) => thread.id === store.activeThreadId)
        : null
      if (!activeThread || !threadMatchesPanelCwd(activeThread, cwd)) return
      const update = resolveLiveThreadBranchUpdate({
        threadBranch: activeThread.branch,
        gitBranch: branch,
      })
      if (!update) return
      store.updateThreadContext(activeThread.id, { branch: update.branch })
    },
    [cwd]
  )

  const refresh = useCallback(
    async (silent = false) => {
      await refreshWorkspaceGit({ force: !silent })
    },
    [refreshWorkspaceGit]
  )

  const refreshBranches = useCallback(async () => {
    try {
      await loadWorkspaceBranches({ force: true })
    } catch (err) {
      log.warn("Failed to list git branches", err)
    }
  }, [loadWorkspaceBranches])

  /**
   * Publish the status a remote fetch returned to the shared workspace git store.
   */
  const applyFetchedStatus = useCallback(
    (next: GitStatus) => {
      if (typeof window !== "undefined" && cwd) {
        window.dispatchEvent(
          new CustomEvent("betterc0de:git-mutated", {
            detail: { cwd, kind: "fetch", status: next },
          })
        )
      }
    },
    [cwd]
  )

  useEffect(() => {
    syncActiveThreadBranch(status?.branch)
  }, [status?.branch, syncActiveThreadBranch])

  return {
    isRepo,
    status,
    statusError,
    diffStats,
    diffStatsTruncated: workspaceDiffStats?.truncated ?? false,
    branches,
    currentBranch,
    setCurrentBranch,
    logEntries,
    refresh,
    refreshBranches,
    refreshLog,
    syncActiveThreadBranch,
    applyFetchedStatus,
  }
}
