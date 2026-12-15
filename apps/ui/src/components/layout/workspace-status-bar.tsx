import { useState } from "react"
import { affectUI } from "@/lib/ui-preview"
import { FileGlyph } from "@/preview/patch-ui"
import {
  ArrowDownIcon,
  ArrowUpIcon,
  FolderIcon,
  GitBranchIcon,
  RefreshCwIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { gitInit } from "@/services/backend/gitApi"
import { useWorkspaceGit } from "@/lib/workspace-git-store"
import { createLogger } from "@/lib/logger"
import { toast } from "@/lib/toast"

const log = createLogger("workspace-status-bar")

/**
 * Status bar pinned to the bottom of the workspace panel.
 *
 * Surfaces the workspace the panel is currently bound to (it follows the
 * focused chat) plus a live git summary: branch, working-tree state and how
 * far the branch has drifted from its upstream. When the folder isn't a git
 * repository yet it offers a one-click `git init` instead of going blank —
 * that's the one case where the bar is actionable rather than informational.
 *
 * Backed by the shared workspace git store so all visible git surfaces stay
 * in sync from a single visibility-aware poller and event subscription.
 */
export function WorkspaceStatusBar({
  projectName,
  projectPath,
  isWorktree,
  active = true,
}: {
  projectName: string
  projectPath: string | null
  isWorktree: boolean
  active?: boolean
}) {
  const [initializing, setInitializing] = useState(false)
  const { isRepo, status, error, refresh } = useWorkspaceGit(projectPath, {
    enabled: active,
  })

  const handleInit = async () => {
    if (!projectPath || initializing) return
    setInitializing(true)
    try {
      await gitInit(projectPath)
      await refresh({ force: true })
    } catch (error) {
      log.warn("Failed to initialize git repository", error)
      toast.error(
        error instanceof Error ? error.message : "Could not initialize Git."
      )
    } finally {
      setInitializing(false)
    }
  }

  const branch = status?.branch ?? ""
  const changes = status
    ? new Set([...status.staged, ...status.modified, ...status.untracked]).size
    : 0
  const ahead = status?.ahead ?? 0
  const behind = status?.behind ?? 0
  const upstream = status?.upstream ?? null
  const clean = isRepo === true && changes === 0

  return (
    <div
      data-workspace-status=""
      className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border bg-sidebar px-3 py-1.5 text-[10.5px] text-muted-foreground"
    >
      {/* Workspace */}
      <span
        className="flex min-w-0 items-center gap-1.5"
        title={projectPath ?? undefined}
      >
        {affectUI ? (
          <FileGlyph name={projectPath || projectName} root size={15} />
        ) : (
          <FolderIcon
            className="size-3 shrink-0 text-muted-foreground/60"
            strokeWidth={1.75}
          />
        )}
        <span className="truncate font-medium text-foreground">
          {projectName}
        </span>
        {isWorktree && (
          <span
            className="shrink-0 rounded bg-muted px-1 text-[9px] tracking-wide uppercase"
            title="This chat runs in a git worktree"
          >
            wt
          </span>
        )}
      </span>

      {/* Git summary */}
      {error && (
        <span role="status" title={error} className="text-destructive">
          Git status unavailable
        </span>
      )}
      {!error && isRepo === false && (
        <button
          type="button"
          onClick={handleInit}
          disabled={initializing}
          className="flex items-center gap-1.5 rounded-md border border-border/60 px-1.5 py-0.5 text-[10px] text-warning transition-colors hover:bg-accent disabled:opacity-60"
          title="Run git init in this folder"
        >
          <GitBranchIcon className="size-3" strokeWidth={1.75} />
          {initializing ? "Initializing…" : "Not a Git repository — Initialize"}
        </button>
      )}

      {!error && isRepo === true && status && (
        <>
          <span
            data-workspace-branch=""
            title={branch || "detached HEAD"}
            className="flex min-w-0 items-center gap-1.5"
          >
            <GitBranchIcon className="size-3 shrink-0" strokeWidth={1.75} />
            <span className="truncate font-medium text-foreground">
              {branch || "detached HEAD"}
            </span>
          </span>

          <span
            className="flex shrink-0 items-center gap-1.5"
            title={
              clean
                ? "Working tree is clean"
                : `${changes} uncommitted change${changes === 1 ? "" : "s"}`
            }
          >
            <span
              aria-hidden
              className={cn(
                "size-1.5 rounded-full",
                clean ? "bg-success" : "bg-warning"
              )}
            />
            <span className="tabular-nums">
              {clean ? "Clean" : `${changes} change${changes === 1 ? "" : "s"}`}
            </span>
          </span>

          {/* Upstream drift. No tracking branch is worth calling out — it's
              why Push shows "Publish" over in the Git tab. */}
          {!upstream ? (
            <span
              className="shrink-0 text-muted-foreground/60"
              title="This branch has no upstream yet"
            >
              No upstream
            </span>
          ) : (
            (ahead > 0 || behind > 0) && (
              <span
                className="flex shrink-0 items-center gap-2 tabular-nums"
                title={`${ahead} to push, ${behind} to pull (${upstream})`}
              >
                {ahead > 0 && (
                  <span className="flex items-center gap-0.5">
                    <ArrowUpIcon className="size-2.5" strokeWidth={2} />
                    {ahead}
                  </span>
                )}
                {behind > 0 && (
                  <span className="flex items-center gap-0.5">
                    <ArrowDownIcon className="size-2.5" strokeWidth={2} />
                    {behind}
                  </span>
                )}
              </span>
            )
          )}
        </>
      )}

      <button
        type="button"
        onClick={() => void refresh()}
        className="ml-auto inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground/50 transition-colors hover:bg-accent hover:text-accent-foreground"
        title="Refresh git status"
        aria-label="Refresh git status"
      >
        <RefreshCwIcon className="size-3" strokeWidth={1.75} />
      </button>
    </div>
  )
}
