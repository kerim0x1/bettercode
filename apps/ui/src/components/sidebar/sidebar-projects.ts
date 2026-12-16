import type { ChatThread } from "@betterc0de/schema"
import { checkoutKey } from "@/lib/checkout-path"
import type { ThreadSettings } from "@/lib/chat/types"
import { buildSessionTree, type SessionTreeNode } from "@/lib/session-tree"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import { isWorkerThread } from "@/lib/worker-chats"

export interface SidebarProject {
  key: string
  label: string
  path?: string
  threads: ChatThread[]
  tree: SessionTreeNode<ChatThread>[]
}

// Folderless turns run in scratch/<lead id>. Keep the runtime path on the
// chat for tools, Git and hover details, but don't expose it as a project.
export function isScratchWorkspace(thread: ChatThread) {
  const path = resolveThreadRuntimePath(thread) || thread.session?.cwd
  const parts = path?.split(/[/\\]/).filter(Boolean)
  return (
    !thread.worktreePath &&
    parts?.at(-2) === "scratch" &&
    (parts.at(-1) === thread.id || parts.at(-1) === thread.parentThreadId)
  )
}

function collectChats(node: SessionTreeNode<ChatThread>, chats: ChatThread[]) {
  chats.push(node.value)
  for (const child of node.children) collectChats(child, chats)
}

/** Project names are aliases. Two repositories (and two worktrees) can
 * share an alias, but must never share a filter or a bulk action. */
export function sidebarFolders(
  threads: readonly ChatThread[],
  settingsByThread: Readonly<Record<string, ThreadSettings>> = {},
  placedIds: ReadonlySet<string> = new Set()
) {
  const placed = new Map<string, SessionTreeNode<ChatThread>>()
  const groups = new Map<string, SidebarProject>()
  const names = new Map<string, SidebarProject[]>()
  // Resolve the family before bucketing by checkout. A worker can report
  // the lead's scratch directory or an isolated worktree as its own cwd.
  const roots = buildSessionTree(
    threads,
    (thread) =>
      placedIds.has(thread.id) ||
      !isWorkerThread(thread, settingsByThread[thread.id])
  )
  for (const root of roots) {
    // A pin or a manual move wins over automatic placement. Unfiled
    // workers stay with their lead even when the lead itself was moved.
    if (placedIds.has(root.id)) {
      placed.set(root.id, root)
      continue
    }
    const thread = root.value
    const scratch = isScratchWorkspace(thread)
    const path = scratch
      ? undefined
      : resolveThreadRuntimePath(thread) || thread.session?.cwd?.trim()
    const label =
      (!scratch && thread.projectName?.trim()) ||
      path?.split(/[/\\]/).filter(Boolean).at(-1) ||
      "BetterC0de"
    const key = path ? "path:" + checkoutKey(path) : "name:" + label
    let group = groups.get(key)
    if (!group) {
      group = { key, label, path, threads: [], tree: [] }
      groups.set(key, group)
      const aliases = names.get(label) ?? []
      aliases.push(group)
      names.set(label, aliases)
    }
    group.tree.push(root)
    collectChats(root, group.threads)
  }
  // Only repeated names need a qualifier. Use the shortest distinguishing
  // tail so a long home directory does not push the difference off-screen.
  for (const [label, projects] of names) {
    if (projects.length < 2) continue
    const parts = projects.map(
      (project) => project.path?.split(/[/\\]/).filter(Boolean) ?? []
    )
    const omitName = parts.every(
      (segments) => !segments.length || segments.at(-1) === label
    )
    const counts = new Map<string, number>()
    for (const segments of parts) {
      if (omitName) segments.pop()
      for (let count = 1; count <= segments.length; count++) {
        const tail = segments.slice(-count).join("/")
        counts.set(tail, (counts.get(tail) ?? 0) + 1)
      }
    }
    for (const [index, project] of projects.entries()) {
      if (!project.path) continue
      const segments = parts[index]!
      let suffix = segments.slice(-1).join("/")
      for (
        let count = 2;
        count <= segments.length && counts.get(suffix) !== 1;
        count++
      ) {
        suffix = segments.slice(-count).join("/")
      }
      project.label += " · " + (suffix || project.path)
    }
  }
  return { projects: groups, placed }
}
