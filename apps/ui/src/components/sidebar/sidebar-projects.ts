import type { ChatThread } from "@betterc0de/schema"
import { checkoutKey } from "@/lib/checkout-path"
import { resolveThreadRuntimePath } from "@/lib/thread-context"

export interface SidebarProject {
  key: string
  label: string
  path?: string
  threads: ChatThread[]
}

/** Project names are aliases. Two repositories (and two worktrees) can
 * share an alias, but must never share a filter or a bulk action. */
export function sidebarProjects(threads: readonly ChatThread[]) {
  const groups = new Map<string, SidebarProject>()
  const names = new Map<string, SidebarProject[]>()
  for (const thread of threads) {
    const path = resolveThreadRuntimePath(thread) || thread.session?.cwd?.trim()
    const label =
      thread.projectName?.trim() ||
      path?.split(/[/\\]/).filter(Boolean).at(-1) ||
      "BetterC0de"
    const key = path ? "path:" + checkoutKey(path) : "name:" + label
    let group = groups.get(key)
    if (!group) {
      group = { key, label, path, threads: [] }
      groups.set(key, group)
      const aliases = names.get(label) ?? []
      aliases.push(group)
      names.set(label, aliases)
    }
    group.threads.push(thread)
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
  return groups
}
