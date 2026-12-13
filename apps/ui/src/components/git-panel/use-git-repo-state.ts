import { useCallback, useEffect, useState } from "react"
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

  // Git log
  const [logEntries, setLogEntries] = useState<GitLogEntry[]>([])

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

  const refreshLog = useCallback(async () => {
    try {
      const result = await gitLog(cwd, 30)
      setLogEntries((result.commits || []) as GitLogEntry[])
    } catch (err) {
      log.warn("Failed to load git log", err)
    }
  }, [cwd])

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
