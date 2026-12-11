import { useCallback, useEffect, useRef } from "react"
import { useWorkspaceGit } from "@/lib/workspace-git-store"

type BranchStatus = "ready" | "loading" | "not-repo" | "unavailable"

/**
 * Live Git branch label for a workspace path (used by Design canvas project
 * frames). Backed by the shared workspace git store so multiple cards pointing
 * at the same checkout share one poller and stay in sync on branch switches.
 */
export function useWorkspaceBranch(path: string | null, refreshKey: string) {
  const {
    isRepo,
    status: gitStatus,
    error,
    loading,
    refresh: refreshGit,
  } = useWorkspaceGit(path, { enabled: Boolean(path) })
  const prevRefreshKeyRef = useRef(refreshKey)

  useEffect(() => {
    if (prevRefreshKeyRef.current === refreshKey) return
    prevRefreshKeyRef.current = refreshKey
    if (path) void refreshGit({ force: false })
  }, [path, refreshKey, refreshGit])

  const refresh = useCallback(() => {
    if (path) void refreshGit({ force: true })
  }, [path, refreshGit])

  let status: BranchStatus
  let branch = ""
  if (!path) {
    status = "loading"
  } else if (isRepo === false) {
    status = "not-repo"
  } else if (isRepo === true && gitStatus?.branch?.trim()) {
    status = "ready"
    branch = gitStatus.branch.trim()
  } else if (error || (isRepo === true && !loading)) {
    status = "unavailable"
  } else {
    status = "loading"
  }

  const label = !path
    ? "No folder"
    : status === "ready"
      ? branch === "HEAD (no branch)"
        ? "Detached HEAD"
        : branch
      : status === "not-repo"
        ? "No Git repository"
        : status === "unavailable"
          ? "Branch unavailable"
          : "Loading branch…"

  return { label, status, refresh }
}
