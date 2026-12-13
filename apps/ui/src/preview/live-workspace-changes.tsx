import type { GitStatus } from "@betterc0de/schema"
import { ArrowUpRight, ChevronRight, GitBranch } from "lucide-react"
import { useMemo } from "react"
import { fileIcon } from "@/components/file-tree/file-decorations"
import { Button } from "@/components/ui/button"
import type { EditorDiffTarget } from "@/lib/editor-diff"
import type { WorkspaceTab } from "@/lib/preferences-store"
import {
  useWorkspaceGit,
  type WorkspaceDiffStats,
} from "@/lib/workspace-git-store"

export interface WorkspaceFileActions {
  projectPath: string
  openFile: (path: string) => void
  review: (target: EditorDiffTarget) => void
}

export function changedPaths(status: GitStatus | null) {
  const paths = new Map<string, "staged" | "unstaged" | "untracked">()
  if (status) {
    for (const path of status.modified) paths.set(path, "unstaged")
    for (const path of status.staged)
      if (!paths.has(path)) paths.set(path, "staged")
    for (const path of status.untracked) paths.set(path, "untracked")
  }
  return paths
}

export function useWorkspaceChanges(cwd: string) {
  const git = useWorkspaceGit(cwd, { includeDiffStats: true })
  const paths = useMemo(() => changedPaths(git.status), [git.status])
  return { ...git, paths }
}

/** Line counts from the shared Git snapshot cover only unstaged differences. */
export function ChangeLabel({
  path,
  source,
  stats,
}: {
  path: string
  source: "staged" | "unstaged" | "untracked"
  stats: WorkspaceDiffStats | null
}) {
  const counts = source === "unstaged" && stats?.byFile[path]
  if (!counts || (!counts.additions && !counts.deletions)) {
    return (
      <span className="text-[11px] text-muted-foreground">
        {source === "untracked"
          ? "New"
          : source === "staged"
            ? "Staged"
            : "Modified"}
      </span>
    )
  }
  return (
    <span className="patch-delta" title="Unstaged changes">
      <span>+{counts.additions}</span>
      <span>−{counts.deletions}</span>
    </span>
  )
}

export function WorkspaceChanges({
  projectPath,
  openFile,
  review,
  setWorkspaceTab,
}: WorkspaceFileActions & { setWorkspaceTab: (tab: WorkspaceTab) => void }) {
  const { status, diffStats, error, isRepo, paths, refresh } =
    useWorkspaceChanges(projectPath)
  const first = paths.keys().next().value
  const open = (path: string) => {
    const source = paths.get(path)
    if (!source || path.endsWith("/")) return setWorkspaceTab("git")
    if (source === "untracked") return openFile(path)
    review({ cwd: projectPath, path, source })
  }
  return (
    <>
      <div className="desk-heading">
        <h3>Latest changes {status && <small>{paths.size}</small>}</h3>
        {first && (
          <Button
            variant="ghost"
            size="xs"
            onClick={() =>
              paths.get(first) === "untracked"
                ? setWorkspaceTab("git")
                : open(first)
            }
          >
            Review <ArrowUpRight />
          </Button>
        )}
      </div>
      <div className="run-changes">
        {error ? (
          <div
            className="flex items-center justify-between gap-2 p-3 text-xs text-destructive"
            role="alert"
          >
            <span className="min-w-0 break-words">{error}</span>
            <Button size="xs" variant="outline" onClick={() => void refresh()}>
              Retry
            </Button>
          </div>
        ) : !paths.size ? (
          <p role="status" className="p-3 text-xs text-muted-foreground">
            {isRepo === false
              ? "This folder is not a Git repository."
              : !status
                ? "Checking Git status…"
                : "Working tree is clean."}
          </p>
        ) : (
          <div className="patch-summary">
            <div className="patch-list">
              {[...paths].slice(0, 5).map(([path, source]) => (
                <button
                  type="button"
                  key={path}
                  title={path}
                  onClick={() => open(path)}
                >
                  {fileIcon(path)}
                  <span className="patch-name">{path}</span>
                  <ChangeLabel path={path} source={source} stats={diffStats} />
                  <ChevronRight />
                </button>
              ))}
            </div>
            {diffStats?.truncated && (
              <p className="px-3 pb-2 text-xs text-muted-foreground">
                Line counts cover a partial diff.
              </p>
            )}
          </div>
        )}
        <button
          className="run-check"
          type="button"
          onClick={() => setWorkspaceTab("git")}
        >
          <GitBranch />
          {paths.size > 5 ? "Show all changes" : "Source control"}
          <span className="truncate" title={status?.branch || undefined}>
            {status?.branch}
          </span>
          <ChevronRight />
        </button>
      </div>
    </>
  )
}
