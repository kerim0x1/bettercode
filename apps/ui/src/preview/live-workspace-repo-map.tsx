import { useEffect, useMemo, useRef, useState } from "react"
import { parseDiffStats } from "@/components/git-panel/git-panel-utils"
import { Button } from "@/components/ui/button"
import {
  isPathInWorkspace,
  normalizeWorkspaceGitKey,
} from "@/lib/workspace-git-store"
import { gitDiffStaged } from "@/services/backend/gitApi"
import {
  getWorkspaceMap,
  type WorkspaceMapOverview,
} from "@/services/backend/workspaceApi"
import {
  useWorkspaceChanges,
  type WorkspaceFileActions,
} from "./live-workspace-changes"
import { useRepoMapActivity } from "./repo-map-activity"
import { repoMapFiles } from "./repo-map-files"
import { RepoMapPanel } from "./repo-map-panel"

// One scan at a time, only while the map is mounted. Coalesce bursts of file
// events from the editor, agent and file tree into a single follow-up scan.
function useMapInventory(projectPath: string) {
  const [inventory, setInventory] = useState<WorkspaceMapOverview>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const refresh = useRef<() => void>(() => {})
  useEffect(() => {
    const workspace = normalizeWorkspaceGitKey(projectPath)
    let stale = false
    let busy = false
    let queued = false
    let timer: ReturnType<typeof setTimeout> | undefined
    function schedule() {
      clearTimeout(timer)
      timer = setTimeout(() => void load(), 900)
    }
    const load = async () => {
      if (stale) return
      clearTimeout(timer)
      if (busy) {
        queued = true
        return
      }
      busy = true
      setLoading(true)
      setError("")
      try {
        const result = await getWorkspaceMap(projectPath, 20000, {
          includeLineCounts: true,
        })
        if (!stale) setInventory(result)
      } catch (e) {
        if (!stale)
          setError(
            e instanceof Error && e.message
              ? e.message
              : "Could not load the repo map."
          )
      } finally {
        busy = false
        if (!stale) {
          setLoading(false)
          if (queued) {
            queued = false
            schedule()
          }
        }
      }
    }
    refresh.current = () => void load()
    // Let a synchronous unmount (including Strict Mode's probe) cancel a scan.
    queueMicrotask(() => void load())
    const changed = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          path?: string
          projectPath?: string
          source?: string
        }>
      ).detail
      if (
        workspace &&
        detail?.source !== "diff-review" &&
        (isPathInWorkspace(workspace, detail?.path) ||
          isPathInWorkspace(workspace, detail?.projectPath))
      )
        schedule()
    }
    const checkoutChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ cwd?: string; kind?: string }>)
        .detail
      if (
        workspace &&
        normalizeWorkspaceGitKey(detail?.cwd) === workspace &&
        ["checkout", "pull", "discard", "stash", "hunk", "init"].includes(
          detail?.kind ?? ""
        )
      )
        schedule()
    }
    window.addEventListener("betterc0de:file-changed", changed)
    window.addEventListener("betterc0de:git-mutated", checkoutChanged)
    return () => {
      stale = true
      clearTimeout(timer)
      window.removeEventListener("betterc0de:file-changed", changed)
      window.removeEventListener("betterc0de:git-mutated", checkoutChanged)
    }
  }, [projectPath])
  return { inventory, loading, error, refresh }
}

// The shared snapshot includes working-tree stats. Request an index diff only
// while the map needs it. Never add those counts to a working-tree diff.
function useStagedStats(cwd: string, needed: boolean, updatedAt: number) {
  const [stats, setStats] = useState<{
    byFile: ReturnType<typeof parseDiffStats>
    truncated: boolean
  }>()
  useEffect(() => {
    if (!needed) {
      setStats(undefined)
      return
    }
    let active = true
    void gitDiffStaged(cwd).then(
      ({ diffText, truncated }) => {
        if (active) setStats({ byFile: parseDiffStats(diffText), truncated })
      },
      () => {
        // A missing diff still has an accurate "Staged" label.
        if (active) setStats(undefined)
      }
    )
    return () => {
      active = false
    }
  }, [cwd, needed, updatedAt])
  return needed ? stats : undefined
}

type LiveMapProps = WorkspaceFileActions & { threadId: string | null }

export function useWorkspaceRepoMap({
  projectPath,
  threadId,
  openFile,
  review,
}: LiveMapProps) {
  const { inventory, loading, error, refresh } = useMapInventory(projectPath)
  const git = useWorkspaceChanges(projectPath)
  const stagedStats = useStagedStats(
    projectPath,
    !!git.status?.staged.some((path) => git.paths.get(path) === "staged"),
    git.updatedAt
  )
  const { agents, editors } = useRepoMapActivity(projectPath, threadId)
  const model = useMemo(
    () =>
      inventory &&
      repoMapFiles({
        projectPath,
        overview: inventory,
        changes: git.paths,
        stats: git.diffStats,
        stagedStats,
        localOnly: git.isRepo === false,
        agents,
        editors,
      }),
    [
      inventory,
      git.paths,
      git.diffStats,
      stagedStats,
      git.isRepo,
      agents,
      editors,
      projectPath,
    ]
  )
  const reload = () => {
    refresh.current()
    void git.refresh()
  }
  const openDiff = (path: string) => {
    const target = model?.reviews.get(path)
    if (target) review({ cwd: projectPath, ...target })
    else openFile(path)
  }
  const problem = error || git.error
  const notice = (
    <>
      {problem && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 text-xs"
        >
          <span className="min-w-0 wrap-anywhere text-destructive">
            {problem}
          </span>
          <Button type="button" size="xs" variant="outline" onClick={reload}>
            Retry
          </Button>
        </div>
      )}
      {inventory?.truncated && (
        <p className="text-xs text-muted-foreground" role="status">
          Partial map. The scan stopped after{" "}
          {inventory.scannedFiles.toLocaleString()} files.
        </p>
      )}
      {git.diffStats?.truncated && (
        <p className="text-xs text-muted-foreground">
          Line changes cover a partial unstaged diff.
        </p>
      )}
      {stagedStats?.truncated && (
        <p className="text-xs text-muted-foreground">
          Line changes cover a partial staged diff.
        </p>
      )}
    </>
  )
  const panel =
    inventory && model
      ? {
          title: inventory.rootName,
          branch: git.status?.branch || undefined,
          files: model.files,
          agents: model.agents,
          changedFiles: model.changed,
          onOpenFile: (path: string) =>
            model.missing.has(path) ? openDiff(path) : openFile(path),
          onReviewFile: git.status ? openDiff : undefined,
          refresh: reload,
          refreshing: loading,
          notice,
        }
      : undefined
  return { inventory, panel, loading, notice }
}

export default function LiveWorkspaceRepoMap(props: LiveMapProps) {
  const { panel, loading, notice } = useWorkspaceRepoMap(props)
  return (
    <div className="inspect-panel h-full">
      {panel ? (
        <RepoMapPanel {...panel} />
      ) : loading ? (
        <p
          role="status"
          className="py-5 text-center text-xs text-muted-foreground"
        >
          Mapping project files…
        </p>
      ) : (
        notice
      )}
    </div>
  )
}
