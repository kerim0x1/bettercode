import { useCallback, useRef } from "react"
import { useChatStore } from "../chat-store"
import { emptyStreamState, type ThreadStreamState } from "./types"
import { lastRecordedModelId } from "./pure-helpers"
import { shouldShowThreadInSidebar } from "@/lib/sidebar-thread-visibility"
import type {
  ChatMessage,
  ChatThread,
  ThreadActivity,
} from "@betterc0de/schema"

const emptyMessages: ChatMessage[] = []
const emptyActivities: ThreadActivity[] = []

/**
 * Thread metadata without the volatile `messages` / `usage` / `updatedAt` /
 * `messageCount` fields. Consumers that only care about thread identity,
 * workspace path, title or provider session subscribe to this so hydrating,
 * appending or evicting messages never triggers shell-wide re-renders.
 */
export type ThreadMeta = Omit<
  ChatThread,
  | "messages"
  | "usage"
  | "updatedAt"
  | "messageCount"
  | "lastMessage"
  | "lastTurn"
>

function sameThreadMeta(a: ThreadMeta | null, b: ChatThread | null): boolean {
  if (a === null || b === null) return a === b
  return (
    a.id === b.id &&
    a.title === b.title &&
    a.projectName === b.projectName &&
    a.projectPath === b.projectPath &&
    a.createdAt === b.createdAt &&
    a.envMode === b.envMode &&
    a.branch === b.branch &&
    a.worktreePath === b.worktreePath &&
    a.baseBranch === b.baseBranch &&
    a.worktreeState === b.worktreeState &&
    a.parentThreadId === b.parentThreadId &&
    a.lastModelId === b.lastModelId &&
    a.importedFrom?.importedAt === b.importedFrom?.importedAt &&
    a.importedFrom?.provider === b.importedFrom?.provider &&
    a.importedFrom?.sessionId === b.importedFrom?.sessionId &&
    a.session?.providerKind === b.session?.providerKind &&
    a.session?.providerInstanceId === b.session?.providerInstanceId &&
    a.session?.cwd === b.session?.cwd &&
    a.session?.continuationKey === b.session?.continuationKey &&
    a.session?.activeTurnId === b.session?.activeTurnId &&
    a.session?.status === b.session?.status
  )
}

function toThreadMeta(thread: ChatThread): ThreadMeta {
  const {
    messages: _messages,
    usage: _usage,
    updatedAt: _updatedAt,
    messageCount: _messageCount,
    lastMessage: _lastMessage,
    lastTurn: _lastTurn,
    ...meta
  } = thread
  return meta
}

/** Get a thread's streaming state (returns empty defaults for unknown threads) */
export function getThreadStream(
  state: { streamingByThread: Record<string, ThreadStreamState> },
  threadId: string | null
): ThreadStreamState {
  if (!threadId) return emptyStreamState
  return state.streamingByThread[threadId] ?? emptyStreamState
}

/** Hook selector for the currently-active thread, or null. */
export function useActiveThread() {
  const activeThreadId = useChatStore((s) => s.activeThreadId)
  return useThreadById(activeThreadId)
}

/**
 * Metadata-only selector for one thread. Returns a referentially stable
 * `ThreadMeta` object as long as non-message fields stay equal, so message
 * hydration, streaming appends, attachment loads and LRU eviction do not
 * re-render subscribers like `AppShell`, `LeftSidebar`, `WorkspaceRightPanel`
 * or `ChatColumn`.
 */
export function useThreadMetaById(
  threadId: string | null | undefined
): ThreadMeta | null {
  const cacheRef = useRef<ThreadMeta | null>(null)
  const selectMeta = useCallback(
    (s: ReturnType<typeof useChatStore.getState>): ThreadMeta | null => {
      const thread = threadId
        ? (s.threads.find((t) => t.id === threadId) ?? null)
        : null
      if (!thread) {
        cacheRef.current = null
        return null
      }
      if (sameThreadMeta(cacheRef.current, thread)) {
        return cacheRef.current
      }
      const next = toThreadMeta(thread)
      cacheRef.current = next
      return next
    },
    [threadId]
  )
  return useChatStore(selectMeta)
}

/** Metadata-only selector for the active thread. */
export function useActiveThreadMeta(): ThreadMeta | null {
  const activeThreadId = useChatStore((s) => s.activeThreadId)
  return useThreadMetaById(activeThreadId)
}

/** Same as `useActiveThread()` but for an arbitrary threadId — used by
 *  split-mode chat columns that each render their own thread independent of
 *  the globally-active one. */
export function useThreadById(threadId: string | null | undefined) {
  const selectThread = useCallback(
    (s: ReturnType<typeof useChatStore.getState>) =>
      threadId ? (s.threads.find((t) => t.id === threadId) ?? null) : null,
    [threadId]
  )
  return useChatStore(selectThread)
}

export function useThreadMessages(threadId: string | null | undefined) {
  const selectMessages = useCallback(
    (s: ReturnType<typeof useChatStore.getState>) =>
      threadId
        ? (s.threads.find((t) => t.id === threadId)?.messages ?? emptyMessages)
        : emptyMessages,
    [threadId]
  )
  return useChatStore(selectMessages)
}

export function useThreadActivities(threadId: string | null | undefined) {
  const selectActivities = useCallback(
    (s: ReturnType<typeof useChatStore.getState>) =>
      threadId
        ? (s.activitiesByThread[threadId] ?? emptyActivities)
        : emptyActivities,
    [threadId]
  )
  return useChatStore(selectActivities)
}

export function useActiveMessages() {
  const activeThreadId = useChatStore((s) => s.activeThreadId)
  return useThreadMessages(activeThreadId)
}

interface SidebarThreadSnapshot {
  readonly threads: ChatThread[]
  readonly messagesLoadedByThread: Record<string, boolean>
}

interface SidebarThreadEntrySig {
  readonly id: string
  readonly title: string
  readonly projectName: string
  readonly projectPath: string
  readonly worktreePath: string | null | undefined
  readonly branch: string | null | undefined
  readonly parentThreadId: string | null | undefined
  readonly updatedAt: string
  readonly createdAt: string
  readonly messageCount: number | undefined
  readonly lastModel: string | undefined
  readonly lastMessage: ChatThread["lastMessage"]
  readonly lastTurn: ChatThread["lastTurn"]
  readonly sessionStatus: string | null | undefined
  readonly sessionUpdatedAt: string | null | undefined
  readonly sessionError: string | null | undefined
  readonly activeTurnId: string | null | undefined
  readonly providerKind: string | null | undefined
  readonly providerInstanceId: string | null | undefined
  readonly sidebarVisible: boolean
}

function threadSidebarSig(
  thread: ChatThread,
  isHydrated: boolean
): SidebarThreadEntrySig {
  return {
    id: thread.id,
    title: thread.title,
    projectName: thread.projectName,
    projectPath: thread.projectPath,
    worktreePath: thread.worktreePath,
    branch: thread.branch,
    parentThreadId: thread.parentThreadId,
    updatedAt: thread.updatedAt,
    createdAt: thread.createdAt,
    messageCount: thread.messageCount,
    lastModel: lastRecordedModelId(thread),
    lastMessage: thread.lastMessage,
    lastTurn: thread.lastTurn,
    sessionStatus: thread.session?.status,
    sessionUpdatedAt: thread.session?.updatedAt,
    sessionError: thread.session?.lastError,
    activeTurnId: thread.session?.activeTurnId,
    providerKind: thread.session?.providerKind,
    providerInstanceId: thread.session?.providerInstanceId,
    sidebarVisible: shouldShowThreadInSidebar(thread, isHydrated),
  }
}

function sameSidebarSigs(
  a: readonly SidebarThreadEntrySig[],
  b: readonly SidebarThreadEntrySig[]
): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!
    const y = b[i]!
    if (
      x.id !== y.id ||
      x.title !== y.title ||
      x.projectName !== y.projectName ||
      x.projectPath !== y.projectPath ||
      x.worktreePath !== y.worktreePath ||
      x.branch !== y.branch ||
      x.parentThreadId !== y.parentThreadId ||
      x.updatedAt !== y.updatedAt ||
      x.createdAt !== y.createdAt ||
      x.messageCount !== y.messageCount ||
      x.lastModel !== y.lastModel ||
      x.lastMessage?.role !== y.lastMessage?.role ||
      x.lastMessage?.createdAt !== y.lastMessage?.createdAt ||
      x.lastMessage?.dispatchStatus !== y.lastMessage?.dispatchStatus ||
      x.lastTurn?.kind !== y.lastTurn?.kind ||
      x.lastTurn?.createdAt !== y.lastTurn?.createdAt ||
      x.sessionStatus !== y.sessionStatus ||
      x.sessionUpdatedAt !== y.sessionUpdatedAt ||
      x.sessionError !== y.sessionError ||
      x.activeTurnId !== y.activeTurnId ||
      x.providerKind !== y.providerKind ||
      x.providerInstanceId !== y.providerInstanceId ||
      x.sidebarVisible !== y.sidebarVisible
    ) {
      return false
    }
  }
  return true
}

/**
 * Sidebar-focused snapshot of `threads` + `messagesLoadedByThread` that keeps
 * referential stability across message hydrations, neighbor prefetches,
 * attachment fetches and LRU evictions whenever no sidebar-visible metadata
 * (title, timestamps, model, visibility, active turn, etc.) changed.
 *
 * When `includeMessages` is true (e.g. active search query filtering message
 * bodies), returns fresh state whenever `threads` changes.
 */
export function useSidebarThreads(
  includeMessages = false
): SidebarThreadSnapshot {
  const cacheRef = useRef<{
    rawThreads: ChatThread[]
    rawLoaded: Record<string, boolean>
    includeMessages: boolean
    sigs: SidebarThreadEntrySig[]
    snapshot: SidebarThreadSnapshot
  } | null>(null)

  const select = useCallback(
    (s: ReturnType<typeof useChatStore.getState>): SidebarThreadSnapshot => {
      const prev = cacheRef.current
      if (
        prev &&
        prev.includeMessages === includeMessages &&
        prev.rawThreads === s.threads &&
        prev.rawLoaded === s.messagesLoadedByThread
      ) {
        return prev.snapshot
      }
      if (includeMessages) {
        const snapshot: SidebarThreadSnapshot = {
          threads: sidebarTitles(s.threads),
          messagesLoadedByThread: s.messagesLoadedByThread,
        }
        cacheRef.current = {
          rawThreads: s.threads,
          rawLoaded: s.messagesLoadedByThread,
          includeMessages,
          sigs: [],
          snapshot,
        }
        return snapshot
      }
      const nextSigs = s.threads.map((thread) =>
        threadSidebarSig(thread, s.messagesLoadedByThread[thread.id] === true)
      )
      if (
        prev &&
        !prev.includeMessages &&
        sameSidebarSigs(prev.sigs, nextSigs)
      ) {
        cacheRef.current = {
          ...prev,
          rawThreads: s.threads,
          rawLoaded: s.messagesLoadedByThread,
        }
        return prev.snapshot
      }
      const snapshot: SidebarThreadSnapshot = {
        threads: sidebarTitles(s.threads),
        messagesLoadedByThread: s.messagesLoadedByThread,
      }
      cacheRef.current = {
        rawThreads: s.threads,
        rawLoaded: s.messagesLoadedByThread,
        includeMessages,
        sigs: nextSigs,
        snapshot,
      }
      return snapshot
    },
    [includeMessages]
  )
  return useChatStore(select)
}

/** Present legacy worker titles consistently without renaming stored chats. */
function sidebarTitles(threads: ChatThread[]) {
  const legacy = (thread: ChatThread) =>
    thread.parentThreadId && thread.title?.startsWith("[Agent] ")
  if (!threads.some(legacy)) return threads
  return threads.map((thread) =>
    legacy(thread)
      ? { ...thread, title: thread.title.replace(/^\[Agent\]/, "[Sub Agent]") }
      : thread
  )
}
