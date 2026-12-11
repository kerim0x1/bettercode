import { create } from "zustand"

/**
 * Chats under the chat they came from: forks under their source, an
 * orchestration's agent chats under the lead chat. The task list nests a
 * chat under its parent while both are listed; a chat the user placed
 * somewhere itself (pinned, filed, snoozed) stays where it was put.
 */

export interface ChatTreeThread {
  id: string
  parentThreadId?: string | null
  createdAt: string
  updatedAt: string
}

export interface ChatTree<T extends ChatTreeThread> {
  /** Chats with no listed parent, in the input order. */
  roots: T[]
  /** A parent's listed children, oldest first, so a team keeps its order. */
  childrenOf: ReadonlyMap<string, T[]>
  /** The top chat each nested chat hangs under. */
  rootOf: ReadonlyMap<string, string>
  /** The newest update anywhere in a root's branch, by root id. */
  latestUpdate: ReadonlyMap<string, string>
}

export function buildChatTree<T extends ChatTreeThread>(
  threads: readonly T[],
  standalone: (thread: T) => boolean = () => false
): ChatTree<T> {
  const byId = new Map(threads.map((thread) => [thread.id, thread]))
  const parentOf = new Map<string, string>()
  for (const thread of threads) {
    const parentId = thread.parentThreadId
    if (!parentId || parentId === thread.id || !byId.has(parentId)) continue
    if (standalone(thread)) continue
    parentOf.set(thread.id, parentId)
  }
  // A cycle in stored data would hide its chats; its first member found
  // becomes a root instead.
  for (const thread of threads) {
    const seen = new Set([thread.id])
    let current = parentOf.get(thread.id)
    while (current) {
      if (seen.has(current)) {
        parentOf.delete(thread.id)
        break
      }
      seen.add(current)
      current = parentOf.get(current)
    }
  }

  const roots: T[] = []
  const childrenOf = new Map<string, T[]>()
  for (const thread of threads) {
    const parentId = parentOf.get(thread.id)
    if (!parentId) {
      roots.push(thread)
      continue
    }
    const siblings = childrenOf.get(parentId)
    if (siblings) siblings.push(thread)
    else childrenOf.set(parentId, [thread])
  }
  for (const siblings of childrenOf.values()) {
    siblings.sort(
      (a, b) =>
        Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
        a.id.localeCompare(b.id)
    )
  }

  const rootOf = new Map<string, string>()
  const latestUpdate = new Map<string, string>()
  for (const root of roots) {
    let latest = root.updatedAt
    const stack = [...(childrenOf.get(root.id) ?? [])]
    while (stack.length > 0) {
      const child = stack.pop()!
      rootOf.set(child.id, root.id)
      if (Date.parse(child.updatedAt) > Date.parse(latest)) {
        latest = child.updatedAt
      }
      stack.push(...(childrenOf.get(child.id) ?? []))
    }
    latestUpdate.set(root.id, latest)
  }
  return { roots, childrenOf, rootOf, latestUpdate }
}

/** Every listed chat under `id`, depth first, in display order. */
export function chatTreeDescendants<T extends ChatTreeThread>(
  tree: Pick<ChatTree<T>, "childrenOf">,
  id: string,
  isOpen: (id: string) => boolean = () => true
): T[] {
  if (!isOpen(id)) return []
  return (tree.childrenOf.get(id) ?? []).flatMap((child) => [
    child,
    ...chatTreeDescendants(tree, child.id, isOpen),
  ])
}

/*
 * Which parents show their children. Shares its storage keys with the
 * project-folder list (`thread-list.tsx`), so a branch folded in one list is
 * folded in the other. Branches start open.
 */
const STORAGE_PREFIX = "betterc0de:session-tree:expanded:"

function readExpanded(threadId: string): boolean {
  try {
    return window.localStorage.getItem(STORAGE_PREFIX + threadId) !== "false"
  } catch {
    return true
  }
}

interface ChatTreeExpansionState {
  /** Overrides read this session; unset ids fall back to storage. */
  byId: Record<string, boolean>
  set: (threadId: string, expanded: boolean) => void
}

export const useChatTreeExpansion = create<ChatTreeExpansionState>((set) => ({
  byId: {},
  set: (threadId, expanded) => {
    try {
      window.localStorage.setItem(STORAGE_PREFIX + threadId, String(expanded))
    } catch {
      // Storage is optional; the branch still folds for this session.
    }
    set((state) => ({ byId: { ...state.byId, [threadId]: expanded } }))
  },
}))

export function isChatBranchOpen(
  byId: Readonly<Record<string, boolean>>,
  threadId: string
): boolean {
  return byId[threadId] ?? readExpanded(threadId)
}
