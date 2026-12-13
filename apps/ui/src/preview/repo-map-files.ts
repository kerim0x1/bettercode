import type { WorkspaceDiffStats } from "@/lib/workspace-git-store"
import type { WorkspaceMapOverview } from "@/services/backend/workspaceApi"
import type { RepoAgent, RepoFile } from "./repo-map"
import { repoPath } from "./repo-map-layout"

type Change = "staged" | "unstaged" | "untracked"

interface MapData {
  projectPath: string
  overview: WorkspaceMapOverview
  changes: ReadonlyMap<string, Change>
  stats: WorkspaceDiffStats | null
  stagedStats?: Pick<WorkspaceDiffStats, "byFile">
  agents: readonly RepoAgent[]
  editors: ReadonlyMap<string, readonly string[]>
  localOnly: boolean
}

function relativeFile(path: string) {
  return (
    path &&
    !/^(?:\/|[a-z]:)|\/$|\0/i.test(path) &&
    !path.split("/").includes("..")
  )
}

/** Join only workspace-relative paths. Never infer the editor from a Git change. */
export function repoMapFiles({
  projectPath,
  overview,
  changes,
  stats,
  stagedStats,
  agents,
  editors,
  localOnly,
}: MapData) {
  const windows = /^[a-z]:[/\\]|^\\\\/i.test(projectPath)
  const key = (value: string) =>
    windows ? repoPath(value).toLowerCase() : repoPath(value)
  const indexed = new Map<string, RepoFile>()
  // The index preserves the spelling on disk. A diff must instead match the
  // path reported by Git, even after a case-only rename on Windows.
  const reviews = new Map<
    string,
    { path: string; source: "staged" | "unstaged" }
  >()
  for (const item of overview.files) {
    const path = repoPath(item.path)
    if (relativeFile(path))
      indexed.set(key(path), {
        path,
        lines: item.lineCount,
        sizeBytes: item.sizeBytes,
      })
  }
  // Git can coalesce a new directory, or report a deleted file that the
  // scanner no longer sees. Never hand a folder or deleted path to the editor.
  const untrackedDirs = new Set<string>()
  const prefix = overview.gitPrefix ? key(overview.gitPrefix) + "/" : ""
  for (const [raw, source] of changes) {
    const gitPath = repoPath(raw)
    if (prefix && !key(gitPath).startsWith(prefix)) continue
    const path = gitPath.slice(prefix.length)
    if (source === "untracked" && path.endsWith("/"))
      untrackedDirs.add(key(path))
    if (!relativeFile(path)) continue
    const id = key(path)
    const file = indexed.get(id) ?? { path }
    if (source !== "untracked") reviews.set(file.path, { path: raw, source })
    file.status = source
    const index =
      source === "unstaged"
        ? stats
        : source === "staged"
          ? stagedStats
          : undefined
    const delta = index?.byFile[gitPath] ?? index?.byFile[raw]
    if (delta && (delta.additions || delta.deletions)) {
      file.added = delta.additions
      file.removed = delta.deletions
    }
    indexed.set(id, file)
  }
  for (const [path, ids] of editors) {
    const file = indexed.get(key(path))
    if (!file || !ids.length) continue
    file.agentIds = ids
    if (localOnly) file.status = "changed"
  }
  const active = new Set<string>()
  const people = agents.map((agent) => {
    if (!agent.file) return agent
    const file = indexed.get(key(agent.file))
    if (!file) return agent
    active.add(file.path)
    return { ...agent, file: file.path }
  })
  // Keep the scanner's path order within each priority band. This avoids
  // shuffling a busy map every time a partial tool result arrives.
  const groups: RepoFile[][] = [[], [], [], [], []]
  const missing = new Set<string>()
  const priority = new Set(
    overview.importantFiles.map((file) => key(file.path))
  )
  let changed = 0
  for (const [id, file] of indexed) {
    if (!file.status && untrackedDirs.size) {
      for (
        let end = id.indexOf("/");
        end >= 0;
        end = id.indexOf("/", end + 1)
      ) {
        if (untrackedDirs.has(id.slice(0, end + 1))) {
          file.status = "untracked"
          break
        }
      }
    }
    if (file.sizeBytes === undefined) missing.add(file.path)
    if (file.status) changed++
    const band = active.has(file.path)
      ? 0
      : file.status
        ? 1
        : file.agentIds?.length
          ? 2
          : priority.has(id)
            ? 3
            : 4
    groups[band]!.push(file)
  }
  return { files: groups.flat(), agents: people, changed, missing, reviews }
}
