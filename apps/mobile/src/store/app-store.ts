import { create } from "zustand"
import {
  assistantParagraphSeparator,
  missingAssistantItemText,
  normalizeProviderGoal,
  parseGoalCommand,
  type PermissionUpdate,
} from "@betterc0de/schema"
import type { ChatAttachment } from "@betterc0de/schema/chat-attachment"
import {
  affectsPendingRequests,
  derivePendingRequests,
  requestIdFromActivity,
  settledRequestIds,
  settlesPendingRequest,
  stripProposedPlanWrapper,
  type PendingProviderRequest,
} from "@betterc0de/schema/pending-requests"
import {
  PERMISSION_MODE_FAILED,
  PERMISSION_MODE_QUEUED,
  type PermissionLevel,
} from "@betterc0de/schema/chat-controls"
import type {
  ChatMessage,
  ChatThread,
  ModelOption,
  PendingRequest,
  ProjectSummary,
  ThreadActivity,
} from "@/types/remote"
import { bypassUnavailableNotice, presetWithoutBypass } from "@/lib/bypass"
import { createId } from "@/lib/ids"
import { describeRemoteError, remoteErrorMessage } from "@/lib/remote-errors"
import { maxRequestBytesNow } from "@/lib/request-limit"
import { historyThatFits, requestBytes } from "@/lib/request-size"
import { RemoteApiError } from "@/transport/live/http"
import type { ThreadMetadataUpdate } from "@betterc0de/schema/http-contracts"
import type { ChatRequestBody, RemoteApi } from "@/transport/types"
import { useComposerSettings } from "./composer-settings-store"
import { useQueueStore } from "./queue-store"
import {
  completedAssistantItem,
  decodeActivityFrame,
  type DecodedRuntimeEvent,
  decodeRuntimeFrame,
  decodeThreadMetadataFrame,
  eventDelta,
  isTurnStarted,
  isTurnTerminal,
  pendingRequestFromEvent,
  pendingRequestOfKind,
  reasoningDelta,
  replacementText,
  resolvedRequestId,
  runtimeItemId,
  runtimeToolId,
  terminalError,
} from "@/lib/runtime-events"

export interface TurnOptions {
  thinkingMode: string | null
  fastMode: boolean
}

export interface StreamState {
  turnId: string | null
  content: string
  reasoning: string
  isReasoning?: boolean
  observedToolIds?: string[]
  assistantItemId?: string
  completedAssistantIds?: string[]
  assistantBoundaryPending?: boolean
  running: boolean
  error: string | null
  startedAt: string
  /** The provider running this turn; Stop must reach this one, whatever the picker shows now. */
  providerKind?: string | null
  providerInstanceId?: string | null
}

/** Messages are loaded newest first, this many at a time. */
export const MESSAGE_PAGE_SIZE = 200

/** After a turn only this many of the newest are read again. */
export const TURN_PAGE_SIZE = 10

/** Catching up on requests loads the activities of this many chats at a time. */
export const ATTENTION_REFRESH_PARALLEL = 4

/** Why a message is not sent: it is larger than one request to the desktop may be. */
export const MESSAGE_TOO_LARGE =
  "This message is larger than the desktop accepts in one request. Remove a photo or shorten the text."

export interface RuntimeOutcome {
  threadId: string
  terminal: boolean
  refreshThreads: boolean
}

/**
 * A message the desktop has not confirmed yet. Its request is kept exactly
 * as it was first sent: the desktop recognises a retry by the message id
 * and refuses one whose request differs, and the chat's title in it can
 * change while the message waits.
 */
export interface OutboxEntry {
  threadId: string
  /** "queue" when the message queue sends it and shows its failures. */
  owner: "chat" | "queue"
  body: ChatRequestBody
  selection: ModelOption
  /** Why the last attempt failed; `null` while one is under way. */
  error: string | null
  /** `false` once the desktop has said it will never accept this id. */
  retryable: boolean
}

/**
 * A message sent under an id it already has: a queued one keeps the id and
 * time it was queued with, and a retry those of the first attempt.
 */
export interface SendDelivery {
  messageId: string
  createdAt: string
  owner: OutboxEntry["owner"]
  /** The thinking and Fast Mode choice queued with the message. */
  turnOptions?: TurnOptions
}

/**
 * `busy`: the chat was running another turn and nothing was recorded (only
 * a queued message gets this; a message typed in the chat fails instead).
 */
export type SendOutcome =
  | { status: "sent" }
  | { status: "busy" }
  | { status: "failed"; error: string }

/**
 * A notice the chat shows after a permission change: the desktop's words
 * (`PERMISSION_MODE_QUEUED`, `PERMISSION_MODE_FAILED`), or why Bypass was
 * refused (`bypassUnavailableNotice`).
 */
export interface PermissionNotice {
  readonly title: string
  readonly description: string
}

interface AppStore {
  threads: ChatThread[]
  /** Cursor of the next page of chats, or `null` when all are loaded. */
  nextThreadsCursor: string | null
  loadingMoreThreads: boolean
  threadsError: string | null
  projects: ProjectSummary[]
  projectsError: string | null
  messagesByThread: Record<string, ChatMessage[]>
  /** Whether the desktop has older messages than the loaded ones. */
  earlierMessagesByThread: Record<string, boolean>
  messagesErrorByThread: Record<string, string | null>
  activitiesByThread: Record<string, ThreadActivity[]>
  streamsByThread: Record<string, StreamState>
  /** The chat on screen, which is kept up to date. */
  openThreadId: string | null
  /** Loaded chats that may miss something; read again when they are shown. */
  staleThreads: Record<string, true>
  requestsByThread: Record<string, PendingRequest[]>
  selectedModels: Record<string, ModelOption>
  turnOptionsByThread: Record<string, TurnOptions>
  /** Messages the desktop has not confirmed, by message id. */
  outbox: Record<string, OutboxEntry>
  loadingThreads: boolean
  loadingProjects: boolean
  loadingMessages: Record<string, boolean>
  error: string | null
  refreshThreads: (
    api: RemoteApi,
    options?: { reconcileStreams: boolean }
  ) => Promise<void>
  loadMoreThreads: (api: RemoteApi) => Promise<void>
  /** Fetches one chat that is not in the loaded pages (a deep link, a notification). */
  ensureThread: (api: RemoteApi, threadId: string) => Promise<ChatThread | null>
  refreshProjects: (api: RemoteApi) => Promise<void>
  /**
   * Loads the newest `limit` messages. A small page that does not reach the
   * loaded ones is replaced by a page of the usual size.
   */
  loadMessages: (
    api: RemoteApi,
    threadId: string,
    clearCompletedStream?: boolean,
    limit?: number
  ) => Promise<void>
  loadEarlierMessages: (api: RemoteApi, threadId: string) => Promise<void>
  loadActivities: (api: RemoteApi, threadId: string) => Promise<void>
  /** The chat is on screen: loads it when `reload` is set or it may be out of date. */
  showThread: (
    api: RemoteApi,
    threadId: string,
    reload: boolean
  ) => Promise<void>
  hideThread: (threadId: string) => void
  /**
   * After a turn: reads the newest messages of a chat in use again. Any
   * other chat is only marked, so work elsewhere on the desktop does not
   * download chats nobody looks at.
   */
  refreshAfterTurn: (api: RemoteApi, threadId: string) => Promise<void>
  /** Live frames were missed: every loaded chat may be out of date. */
  markThreadsStale: () => void
  /** Loads the chats in use again and returns their ids at once. */
  reloadThreadsInUse: (api: RemoteApi) => Set<string>
  /**
   * Loads the activities of the chats that may wait for the user: those a
   * turn runs in, and those with an open request, except the ones the caller
   * loads itself. Live activity frames are not replayed after a reconnect, so
   * this catches up on what they missed.
   */
  refreshAttention: (
    api: RemoteApi,
    alreadyLoaded?: ReadonlySet<string>
  ) => Promise<void>
  createThread: (api: RemoteApi, project: ProjectSummary) => Promise<ChatThread>
  /**
   * Starts a chat in its own git worktree, on a new branch from
   * `baseBranch` (the checked-out branch when omitted), as the desktop's
   * worktree mode does. A chat whose worktree could not be made is deleted
   * again, and the error is passed on.
   */
  createWorktreeChat: (
    api: RemoteApi,
    project: ProjectSummary,
    baseBranch?: string
  ) => Promise<ChatThread>
  /**
   * Returns the chat and its whole project folder to the checkpoint after
   * turn `turnCount`, then loads the chat again.
   */
  restoreCheckpoint: (
    api: RemoteApi,
    threadId: string,
    turnCount: number
  ) => Promise<void>
  /** Renames a chat on the desktop, which tells every other client. */
  renameThread: (
    api: RemoteApi,
    threadId: string,
    title: string
  ) => Promise<void>
  /**
   * Deletes a chat on the desktop (its worktree too) and forgets everything
   * this phone kept for it: messages, requests, queue and settings.
   */
  deleteThread: (api: RemoteApi, threadId: string) => Promise<void>
  /**
   * Sends a message, or runs a /goal command. A message that fails stays in
   * the chat, marked, with its request in the outbox; a queued message's
   * failure is the queue's to show, so it leaves the chat. A message larger
   * than the desktop accepts is refused before anything is recorded
   * (`MESSAGE_TOO_LARGE`).
   */
  send: (
    api: RemoteApi,
    threadId: string,
    content: string,
    selection: ModelOption,
    delivery?: SendDelivery,
    /** Photos and files the message carries, as the desktop sends them. */
    attachments?: readonly ChatAttachment[]
  ) => Promise<SendOutcome>
  /** Sends a failed message again, unchanged and under the same id. */
  retrySend: (api: RemoteApi, messageId: string) => Promise<SendOutcome>
  /** Removes a failed message from the chat. */
  discardFailed: (messageId: string) => void
  /** Sends a failed message's text and attachments again as a new message. */
  sendAgainAsNew: (api: RemoteApi, messageId: string) => Promise<SendOutcome>
  /** Drops the saved requests of queued messages the queue no longer holds. */
  pruneQueueOutbox: (queuedIds: ReadonlySet<string>) => void
  /**
   * Saves the chat's permission preset and tells the desktop, which also
   * switches a running turn where the provider can. Resolves with the
   * notice to show while a turn runs, or `null`.
   */
  changePermissionLevel: (
    api: RemoteApi,
    threadId: string,
    level: PermissionLevel
  ) => Promise<PermissionNotice | null>
  interrupt: (api: RemoteApi, threadId: string) => Promise<void>
  resolveRequest: (
    api: RemoteApi,
    request: PendingRequest,
    response: {
      decision?: "approve" | "deny"
      answers?: Record<string, unknown>
      message?: string
      /**
       * "Allow for this session": the session rule the desktop applies with
       * the approval. It drops lasting rules from a paired phone.
       */
      updatedPermissions?: PermissionUpdate[]
    }
  ) => Promise<void>
  setSelectedModel: (threadId: string, option: ModelOption) => void
  setTurnOptions: (threadId: string, patch: Partial<TurnOptions>) => void
  applyFrame: (frame: unknown) => RuntimeOutcome | null
  clearStream: (threadId: string) => void
  reset: () => void
}

const initialState = {
  threads: [] as ChatThread[],
  nextThreadsCursor: null as string | null,
  loadingMoreThreads: false,
  threadsError: null as string | null,
  projects: [] as ProjectSummary[],
  projectsError: null as string | null,
  messagesByThread: {} as Record<string, ChatMessage[]>,
  earlierMessagesByThread: {} as Record<string, boolean>,
  messagesErrorByThread: {} as Record<string, string | null>,
  activitiesByThread: {} as Record<string, ThreadActivity[]>,
  streamsByThread: {} as Record<string, StreamState>,
  openThreadId: null as string | null,
  staleThreads: {} as Record<string, true>,
  requestsByThread: {} as Record<string, PendingRequest[]>,
  selectedModels: {} as Record<string, ModelOption>,
  turnOptionsByThread: {} as Record<string, TurnOptions>,
  outbox: {} as Record<string, OutboxEntry>,
  loadingThreads: false,
  loadingProjects: false,
  loadingMessages: {} as Record<string, boolean>,
  error: null as string | null,
}

/** Counts the newest-page loads; an older one never replaces a newer one's. */
let messageLoads = 0
const shownMessageLoads = new Map<string, number>()

// Reset retires all awaited writes owned by the previous session.
let generation = 0

/** Running activity loads, with what the desktop pushed meanwhile. */
const activityLoads = new Set<{
  threadId: string
  arrived: ThreadActivity[]
}>()

export const useAppStore = create<AppStore>((set, get) => ({
  ...initialState,

  refreshThreads: async (api, options) => {
    const owner = generation
    const beforeStreams = options?.reconcileStreams
      ? get().streamsByThread
      : null
    set({ loadingThreads: true, threadsError: null, error: null })
    try {
      const beforeLoad = new Map(
        get().threads.map((thread) => [thread.id, thread])
      )
      const page = await api.listThreadsPage()
      if (owner !== generation) return
      set((state) => {
        const current = new Map(
          state.threads.map((thread) => [thread.id, thread])
        )
        const first = page.threads.map((thread) => {
          const live = current.get(thread.id)
          return live &&
            live !== beforeLoad.get(thread.id) &&
            live.goal !== undefined
            ? { ...thread, goal: live.goal }
            : thread
        })
        // Chats from later pages stay, so a refresh never drops the pages
        // the user already scrolled through. Without later pages only a chat
        // added since the request started can be missing from the answer.
        const firstIds = new Set(first.map((thread) => thread.id))
        const beyond = state.threads.filter(
          (thread) =>
            !firstIds.has(thread.id) &&
            (page.nextCursor !== null || !beforeLoad.has(thread.id))
        )
        // A replay gap may hide a terminal event. Retire only streams that
        // were idle on the host's fresh page and have not received live data
        // since this request started. Later pages are cached, not evidence.
        let streamsByThread = state.streamsByThread
        if (beforeStreams) {
          for (const thread of first) {
            const stream = beforeStreams[thread.id]
            if (
              !stream?.running ||
              stream !== streamsByThread[thread.id] ||
              thread.session?.activeTurnId
            )
              continue
            if (streamsByThread === state.streamsByThread)
              streamsByThread = { ...streamsByThread }
            delete streamsByThread[thread.id]
          }
        }
        return {
          streamsByThread,
          threads: sortByUpdated([...first, ...beyond]),
          nextThreadsCursor:
            page.nextCursor && beyond.length > 0
              ? (state.nextThreadsCursor ?? page.nextCursor)
              : page.nextCursor,
          loadingThreads: false,
        }
      })
    } catch (error) {
      if (owner !== generation) return
      const message = remoteErrorMessage(error)
      set({ loadingThreads: false, threadsError: message, error: message })
      throw error
    }
  },

  loadMoreThreads: async (api) => {
    const owner = generation
    const cursor = get().nextThreadsCursor
    if (!cursor || get().loadingMoreThreads) return
    set({ loadingMoreThreads: true })
    try {
      const page = await api.listThreadsPage(cursor)
      if (owner !== generation) return
      set((state) => {
        const known = new Set(state.threads.map((thread) => thread.id))
        return {
          threads: sortByUpdated([
            ...state.threads,
            ...page.threads.filter((thread) => !known.has(thread.id)),
          ]),
          nextThreadsCursor: page.nextCursor,
          loadingMoreThreads: false,
        }
      })
    } catch (error) {
      if (owner !== generation) return
      set({
        loadingMoreThreads: false,
        threadsError: remoteErrorMessage(error),
      })
      throw error
    }
  },

  ensureThread: async (api, threadId) => {
    const known = get().threads.find((thread) => thread.id === threadId)
    if (known) return known
    const owner = generation
    const thread = await api.getThread(threadId)
    if (owner !== generation || !thread) return null
    set((state) =>
      state.threads.some((item) => item.id === thread.id)
        ? {}
        : { threads: sortByUpdated([...state.threads, thread]) }
    )
    return get().threads.find((item) => item.id === threadId) ?? thread
  },

  refreshProjects: async (api) => {
    const owner = generation
    set({ loadingProjects: true, projectsError: null })
    try {
      const projects = await api.listProjects()
      if (owner !== generation) return
      projects.sort((a, b) => a.name.localeCompare(b.name))
      set({ projects, loadingProjects: false })
    } catch (error) {
      if (owner !== generation) return
      set({ loadingProjects: false, projectsError: remoteErrorMessage(error) })
      throw error
    }
  },

  loadMessages: async (
    api,
    threadId,
    clearCompletedStream = false,
    limit = MESSAGE_PAGE_SIZE
  ) => {
    const owner = generation
    const load = ++messageLoads
    const outdated = () =>
      owner !== generation || load < (shownMessageLoads.get(threadId) ?? 0)
    set((state) => ({
      loadingMessages: { ...state.loadingMessages, [threadId]: true },
      messagesErrorByThread: {
        ...state.messagesErrorByThread,
        [threadId]: null,
      },
    }))
    try {
      let pageSize = limit
      let newest = await api.listMessages(threadId, { limit })
      if (outdated()) return
      if (
        limit < MESSAGE_PAGE_SIZE &&
        newest.length >= limit &&
        !reachesLoaded(newest, get().messagesByThread[threadId] ?? [])
      ) {
        pageSize = MESSAGE_PAGE_SIZE
        newest = await api.listMessages(threadId, { limit: pageSize })
        if (outdated()) return
      }
      shownMessageLoads.set(threadId, load)
      set((state) => {
        const loaded = state.messagesByThread[threadId] ?? []
        const stream = state.streamsByThread[threadId]
        const page = clearCompletedStream
          ? recoverPartialReply(stream, newest)
          : newest
        const merged =
          newest.length < pageSize ? page : mergeNewestPage(loaded, page)
        let streamsByThread = state.streamsByThread
        if (
          clearCompletedStream &&
          stream &&
          shouldClearCompletedStream(stream, page)
        ) {
          // A durable reply carries the partial answer but not the CLI error.
          // Keep the failure visible once without rendering the same text twice.
          streamsByThread = stream.error
            ? {
                ...streamsByThread,
                [threadId]: { ...stream, content: "", reasoning: "" },
              }
            : omitKey(streamsByThread, threadId)
        }
        return {
          messagesByThread: {
            ...state.messagesByThread,
            [threadId]: keepUnconfirmed(merged, loaded, state.outbox, threadId),
          },
          earlierMessagesByThread: {
            ...state.earlierMessagesByThread,
            // A full page from a desktop that numbers its messages may have
            // more before it; earlier pages the user loaded keep their answer.
            [threadId]:
              newest.length >= pageSize &&
              (merged.length > newest.length || pageSize < MESSAGE_PAGE_SIZE
                ? (state.earlierMessagesByThread[threadId] ?? false)
                : messageSequence(newest[0]) !== null),
          },
          loadingMessages: { ...state.loadingMessages, [threadId]: false },
          streamsByThread,
        }
      })
    } catch (error) {
      if (outdated()) return
      set((state) => ({
        loadingMessages: { ...state.loadingMessages, [threadId]: false },
        messagesErrorByThread: {
          ...state.messagesErrorByThread,
          [threadId]: remoteErrorMessage(error),
        },
      }))
      throw error
    }
  },

  loadEarlierMessages: async (api, threadId) => {
    const owner = generation
    const loaded = get().messagesByThread[threadId] ?? []
    const oldest = messageSequence(loaded[0])
    if (oldest === null || !get().earlierMessagesByThread[threadId]) return
    const earlier = await api.listMessages(threadId, {
      limit: MESSAGE_PAGE_SIZE,
      beforeSequence: oldest,
    })
    if (owner !== generation) return
    set((state) => {
      const current = state.messagesByThread[threadId] ?? []
      const known = new Set(current.map((message) => message.id))
      return {
        messagesByThread: {
          ...state.messagesByThread,
          [threadId]: [
            ...earlier.filter((message) => !known.has(message.id)),
            ...current,
          ],
        },
        earlierMessagesByThread: {
          ...state.earlierMessagesByThread,
          [threadId]: earlier.length >= MESSAGE_PAGE_SIZE,
        },
      }
    })
  },

  loadActivities: async (api, threadId) => {
    const owner = generation
    const load = { threadId, arrived: [] as ThreadActivity[] }
    activityLoads.add(load)
    let activities: ThreadActivity[]
    try {
      activities = await api.listActivities(threadId)
    } finally {
      activityLoads.delete(load)
    }
    if (owner !== generation) return
    set((state) => {
      let next: AppStore = {
        ...state,
        activitiesByThread: {
          ...state.activitiesByThread,
          [threadId]: activities,
        },
        requestsByThread: {
          ...state.requestsByThread,
          [threadId]: pendingRequestsFromActivities(activities),
        },
      }
      // The desktop may have read the list before these happened.
      for (const activity of load.arrived) {
        next = { ...next, ...applyActivity(next, activity) }
      }
      return next
    })
  },

  showThread: async (api, threadId, reload) => {
    set({ openThreadId: threadId })
    if (reload || !isUpToDate(get(), threadId))
      await reloadThread(api, threadId)
  },

  hideThread: (threadId) => {
    if (get().openThreadId === threadId) set({ openThreadId: null })
  },

  refreshAfterTurn: async (api, threadId) => {
    const state = get()
    const { loadMessages, loadActivities } = state
    const requests = state.requestsByThread[threadId]?.length
      ? [loadActivities(api, threadId)]
      : []
    if (!threadsInUse(state).has(threadId)) {
      if (isLoaded(state, threadId))
        set({ staleThreads: { ...state.staleThreads, [threadId]: true } })
      await Promise.allSettled(requests)
    } else if (isUpToDate(state, threadId)) {
      await Promise.allSettled([
        loadMessages(api, threadId, true, TURN_PAGE_SIZE),
        ...requests,
      ])
    } else await reloadThread(api, threadId)
  },

  markThreadsStale: () =>
    set((state) => ({
      staleThreads: Object.fromEntries(
        [
          ...Object.keys(state.messagesByThread),
          ...Object.keys(state.activitiesByThread),
        ].map((threadId) => [threadId, true as const])
      ),
    })),

  reloadThreadsInUse: (api) => {
    const inUse = threadsInUse(get())
    for (const threadId of inUse) void reloadThread(api, threadId)
    return inUse
  },

  refreshAttention: async (api, alreadyLoaded) => {
    const owner = generation
    const state = get()
    const ids = new Set([
      // First what the phone shows as waiting: it may be answered by now.
      ...Object.entries(state.requestsByThread)
        .filter(([, requests]) => requests.length > 0)
        .map(([threadId]) => threadId),
      ...state.threads
        .filter((thread) => thread.session?.activeTurnId)
        .map((thread) => thread.id),
    ])
    const queue = [...ids].filter((id) => !alreadyLoaded?.has(id))
    const loadNext = async (): Promise<void> => {
      const threadId = queue.shift()
      if (!threadId || owner !== generation) return
      await get()
        .loadActivities(api, threadId)
        .catch(() => undefined)
      return loadNext()
    }
    await Promise.all(
      Array.from({ length: ATTENTION_REFRESH_PARALLEL }, loadNext)
    )
  },

  createThread: async (api, project) => {
    const owner = generation
    const now = new Date().toISOString()
    const thread: ChatThread = {
      id: createId("mobile-thread"),
      title: "New Chat",
      projectName: project.name,
      projectPath: project.path,
      envMode: "local",
      messages: [],
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
    }
    await api.createThread(thread)
    if (owner !== generation)
      throw new Error("The session changed while creating the chat.")
    set((state) => ({ threads: [thread, ...state.threads] }))
    return thread
  },

  createWorktreeChat: async (api, project, baseBranch) => {
    const thread = await get().createThread(api, project)
    const owner = generation
    try {
      const worktree = await api.createWorktree(thread.id, {
        baseRepoPath: project.path,
        ...(baseBranch ? { baseBranch } : {}),
      })
      const updated: ChatThread = {
        ...thread,
        envMode: "worktree",
        worktreePath: worktree.worktreePath,
        branch: worktree.branch,
        baseBranch: worktree.baseBranch,
        worktreeState: "ready",
      }
      if (owner === generation)
        set((state) => ({
          threads: state.threads.map((item) =>
            item.id === thread.id ? { ...item, ...updated } : item
          ),
        }))
      return updated
    } catch (error) {
      // An empty chat without the worktree it was made for is only in the
      // way; if deleting it fails too, it stays and can be deleted by hand.
      await get()
        .deleteThread(api, thread.id)
        .catch(() => undefined)
      throw error
    }
  },

  restoreCheckpoint: async (api, threadId, turnCount) => {
    const owner = generation
    const result = await api.revertCheckpoint(threadId, turnCount)
    if (!result.reverted) {
      throw new Error(
        result.reason ??
          `The checkpoint after turn ${turnCount} could not be restored.`
      )
    }
    if (owner !== generation) return
    // The messages after the checkpoint are gone on the desktop; none of
    // the loaded pages may keep them.
    set((state) => ({
      messagesByThread: { ...state.messagesByThread, [threadId]: [] },
      earlierMessagesByThread: omitKey(state.earlierMessagesByThread, threadId),
      streamsByThread: omitKey(state.streamsByThread, threadId),
    }))
    await Promise.allSettled([
      get().loadMessages(api, threadId),
      get().loadActivities(api, threadId),
      get().refreshThreads(api),
    ])
  },

  renameThread: async (api, threadId, title) => {
    const owner = generation
    const update = await api.renameThread(threadId, title)
    if (owner === generation) set((state) => applyThreadMetadata(state, update))
  },

  deleteThread: async (api, threadId) => {
    const owner = generation
    await api.deleteThread(threadId)
    if (owner !== generation) return
    set((state) => forgetThread(state, threadId))
    useQueueStore.getState().discardThread(threadId)
    useComposerSettings.getState().forget(threadId)
  },

  send: async (api, threadId, content, selection, delivery, attachments) => {
    const owner = generation
    const thread = get().threads.find((candidate) => candidate.id === threadId)
    if (!thread) throw new Error("Chat not found.")
    // Same parser as the desktop and the backend: a malformed command is
    // rejected here with the desktop's wording instead of a round trip.
    if (parseGoalCommand(content) !== null) {
      const options = get().turnOptionsByThread[threadId]
      const result = await api.goal({
        threadId,
        message: content,
        modelId: selection.modelId,
        providerKind: selection.providerKind,
        providerInstanceId: selection.providerInstanceId,
        projectPath: thread.worktreePath || thread.projectPath,
        appMode: "agent",
        reasoningEffort: options?.thinkingMode ?? null,
        fastMode: options?.fastMode ?? null,
        // As a message: the desktop's hooks and instruction (sendBody).
        prepareTurn: true,
      })
      if (owner !== generation) return { status: "sent" }
      set((state) => ({
        threads: state.threads.map((item) =>
          item.id === threadId && item.goal === thread.goal
            ? { ...item, goal: result.goal }
            : item
        ),
      }))
      return { status: "sent" }
    }
    const messageId = delivery?.messageId ?? createId("mobile-message")
    const createdAt = delivery?.createdAt ?? new Date().toISOString()
    // A message sent before keeps the request it was first sent with.
    const sentBefore = get().outbox[messageId]
    const entry: OutboxEntry = sentBefore ?? {
      threadId,
      owner: delivery?.owner ?? "chat",
      selection,
      error: null,
      retryable: true,
      body: sendBody({
        thread,
        messageId,
        content,
        createdAt,
        selection,
        turnOptions:
          delivery?.turnOptions ?? get().turnOptionsByThread[threadId],
        attachments: attachments ?? [],
      }),
    }
    // Measured with an empty history: the history is trimmed to fit when it
    // is added (dispatchOutboxMessage).
    if (
      !sentBefore &&
      requestBytes({ ...entry.body, history: [] }) > maxRequestBytesNow()
    )
      throw new Error(MESSAGE_TOO_LARGE)
    const sentAttachments = attachmentsOf(entry.body)
    const now = new Date().toISOString()
    set((state) => ({
      outbox: { ...state.outbox, [messageId]: { ...entry, error: null } },
      messagesByThread: {
        ...state.messagesByThread,
        [threadId]: [
          ...(state.messagesByThread[threadId] ?? []).filter(
            (message) => message.id !== messageId
          ),
          {
            id: messageId,
            role: "user",
            content,
            createdAt,
            dispatchStatus: "pending",
            ...(sentAttachments.length > 0
              ? { attachments: sentAttachments }
              : {}),
          },
        ],
      },
      streamsByThread: {
        ...state.streamsByThread,
        [threadId]: {
          turnId: null,
          content: "",
          reasoning: "",
          running: true,
          error: null,
          startedAt: now,
          providerKind: entry.selection.providerKind,
          providerInstanceId: entry.selection.providerInstanceId,
        },
      },
      threads: state.threads.map((item) =>
        item.id === threadId ? { ...item, updatedAt: now } : item
      ),
      error: null,
    }))
    return dispatchOutboxMessage(api, messageId)
  },

  retrySend: async (api, messageId) => {
    const entry = get().outbox[messageId]
    if (!entry?.error || !entry.retryable)
      throw new Error("This message cannot be sent again as it is.")
    return get().send(
      api,
      entry.threadId,
      String(entry.body.userMessageContent ?? ""),
      entry.selection,
      {
        messageId,
        createdAt: String(entry.body.userMessageCreatedAt ?? ""),
        owner: entry.owner,
      }
    )
  },

  discardFailed: (messageId) =>
    set((state) => {
      const entry = state.outbox[messageId]
      if (!entry || entry.error === null) return {}
      return {
        outbox: omitKey(state.outbox, messageId),
        messagesByThread: {
          ...state.messagesByThread,
          [entry.threadId]: (
            state.messagesByThread[entry.threadId] ?? []
          ).filter((message) => message.id !== messageId),
        },
      }
    }),

  sendAgainAsNew: async (api, messageId) => {
    const entry = get().outbox[messageId]
    if (!entry || entry.error === null)
      throw new Error("This message is not waiting to be sent again.")
    get().discardFailed(messageId)
    return get().send(
      api,
      entry.threadId,
      String(entry.body.userMessageContent ?? ""),
      entry.selection,
      undefined,
      attachmentsOf(entry.body)
    )
  },

  pruneQueueOutbox: (queuedIds) =>
    set((state) => {
      const stale = Object.entries(state.outbox).filter(
        ([id, entry]) => entry.owner === "queue" && !queuedIds.has(id)
      )
      if (stale.length === 0) return {}
      const outbox = { ...state.outbox }
      for (const [id] of stale) delete outbox[id]
      return { outbox }
    }),

  changePermissionLevel: async (api, threadId, level) => {
    const previous = useComposerSettings
      .getState()
      .settingsFor(threadId).permissionLevel
    useComposerSettings.getState().update(threadId, { permissionLevel: level })
    const thread = get().threads.find((candidate) => candidate.id === threadId)
    if (!thread) return null
    const stream = get().streamsByThread[threadId]
    const target = interruptTarget(
      stream,
      thread,
      get().selectedModels[threadId]
    )
    if (!target) return null
    // Every message carries the preset, so outside a turn the change needs
    // no notice; during one, the user must know whether it took effect.
    const running = Boolean(stream?.running || thread.session?.activeTurnId)
    try {
      const result = await api.setPermissionMode({
        ...target,
        threadId,
        permissionLevel: level,
      })
      if (result.status === "failed") throw new Error(result.error)
      return running && result.applied !== "live"
        ? PERMISSION_MODE_QUEUED
        : null
    } catch (error) {
      // The desktop refuses Bypass to a phone without the terminal grant
      // and would run the next message as Ask first anyway: the chat keeps
      // the preset it had, and the user learns why, running turn or not.
      if (
        error instanceof RemoteApiError &&
        error.code === "remote_bypass_disabled"
      ) {
        const settings = useComposerSettings.getState()
        // Unless the user already chose another preset meanwhile.
        if (settings.settingsFor(threadId).permissionLevel !== level) {
          return null
        }
        const kept = presetWithoutBypass(previous)
        settings.update(threadId, { permissionLevel: kept })
        return bypassUnavailableNotice(kept)
      }
      return running ? PERMISSION_MODE_FAILED : null
    }
  },

  interrupt: async (api, threadId) => {
    const thread = get().threads.find((candidate) => candidate.id === threadId)
    if (!thread) throw new Error("Chat not found.")
    const target = interruptTarget(
      get().streamsByThread[threadId],
      thread,
      get().selectedModels[threadId]
    )
    if (!target) throw new Error("It is not known which agent runs this chat.")
    await api.interrupt({ ...target, threadId })
  },

  resolveRequest: async (api, request, response) => {
    const owner = generation
    const body = {
      providerKind: request.providerKind,
      providerInstanceId: request.providerInstanceId,
      threadId: request.threadId,
      requestId: request.id,
    }
    const result =
      request.kind === "user-input"
        ? response.decision === "deny"
          ? await api.rejectUserInput(body)
          : await api.respondUserInput({
              ...body,
              answers: response.answers ?? {},
            })
        : request.kind === "plan"
          ? await api.respondPlan({
              ...body,
              decision: response.decision ?? "deny",
              message: response.message ?? null,
              permissionMode:
                response.decision === "approve" ? "acceptEdits" : "default",
            })
          : await api.respondApproval({
              ...body,
              decision: response.decision ?? "deny",
              message: response.message ?? null,
              ...(response.updatedPermissions?.length
                ? { updatedPermissions: response.updatedPermissions }
                : {}),
            })
    if (result.status === "failed")
      throw new Error(result.error || "Response failed.")
    if (owner !== generation) return
    set((state) => ({
      requestsByThread: {
        ...state.requestsByThread,
        [request.threadId]: (
          state.requestsByThread[request.threadId] ?? []
        ).filter((candidate) => candidate.id !== request.id),
      },
    }))
  },

  setSelectedModel: (threadId, option) =>
    set((state) => ({
      selectedModels: { ...state.selectedModels, [threadId]: option },
    })),

  setTurnOptions: (threadId, patch) =>
    set((state) => ({
      turnOptionsByThread: {
        ...state.turnOptionsByThread,
        [threadId]: {
          thinkingMode: null,
          fastMode: false,
          ...state.turnOptionsByThread[threadId],
          ...patch,
        },
      },
    })),

  applyFrame: (frame) => {
    const activity = decodeActivityFrame(frame)
    if (activity) {
      for (const load of activityLoads) {
        if (load.threadId === activity.threadId) load.arrived.push(activity)
      }
      set((state) => applyActivity(state, activity))
      return null
    }
    const metadata = decodeThreadMetadataFrame(frame)
    if (metadata) {
      set((state) => applyThreadMetadata(state, metadata))
      return null
    }
    const event = decodeRuntimeFrame(frame)
    if (!event) return null
    const request = pendingRequestFromEvent(event)
    const resolvedId = resolvedRequestId(event)
    const terminal = isTurnTerminal(event.type)
    const started = isTurnStarted(event.type)

    set((state) => {
      const update: Partial<AppStore> = {}
      if (event.type === "thread.metadata.updated") {
        const metadata = event.payload.metadata ?? event.payload
        const thread = state.threads.find((item) => item.id === event.threadId)
        let patch: Partial<ChatThread> = {}
        if (metadata && typeof metadata === "object" && "goal" in metadata) {
          const goal = normalizeProviderGoal(
            metadata.goal,
            thread?.goal,
            event.providerKind ?? undefined
          )
          if (goal !== undefined) patch = { ...patch, goal }
        }
        // Providers name a thread mid-turn (`name`, the compat adapter's
        // `title`). The desktop applies it live; the list here would
        // otherwise say "New Chat" until the next full refresh.
        const title = metadataTitle(event.payload)
        if (title && title !== thread?.title) patch = { ...patch, title }
        if (thread && Object.keys(patch).length > 0) {
          update.threads = state.threads.map((item) =>
            item.id === event.threadId ? { ...item, ...patch } : item
          )
        }
      }
      const existing = state.streamsByThread[event.threadId]
      const stream = applyStreamEvent(existing, event)
      if (stream && stream !== existing) {
        update.streamsByThread = {
          ...state.streamsByThread,
          [event.threadId]: stream,
        }
      }
      let requests = state.requestsByThread[event.threadId] ?? []
      let requestsChanged = false
      if (request) {
        requests = [
          ...requests.filter((item) => item.id !== request.id),
          request,
        ]
        requestsChanged = true
      }
      if (resolvedId && requests.some((item) => item.id === resolvedId)) {
        requests = requests.filter((item) => item.id !== resolvedId)
        requestsChanged = true
      }
      if (requestsChanged) {
        update.requestsByThread = {
          ...state.requestsByThread,
          [event.threadId]: requests,
        }
      }
      return update
    })

    return {
      threadId: event.threadId,
      terminal,
      refreshThreads: terminal || started,
    }
  },

  clearStream: (threadId) =>
    set((state) => ({
      streamsByThread: omitKey(state.streamsByThread, threadId),
    })),

  reset: () => {
    generation += 1
    set({ ...initialState })
  },
}))

/** The chat on screen, and those whose queue sends their history next. */
function threadsInUse(state: AppStore): Set<string> {
  const inUse = new Set(
    useQueueStore.getState().messages.map((message) => message.threadId)
  )
  if (state.openThreadId) inUse.add(state.openThreadId)
  return inUse
}

function isLoaded(state: AppStore, threadId: string): boolean {
  return Boolean(
    state.messagesByThread[threadId] || state.activitiesByThread[threadId]
  )
}

function isUpToDate(state: AppStore, threadId: string): boolean {
  return Boolean(
    state.messagesByThread[threadId] &&
    state.activitiesByThread[threadId] &&
    !state.staleThreads[threadId]
  )
}

/** Loads a chat again; it stays marked when that fails or it is marked meanwhile. */
async function reloadThread(api: RemoteApi, threadId: string): Promise<void> {
  const owner = generation
  const { loadMessages, loadActivities } = useAppStore.getState()
  useAppStore.setState((state) => ({
    staleThreads: omitKey(state.staleThreads, threadId),
  }))
  const results = await Promise.allSettled([
    loadMessages(api, threadId, true),
    loadActivities(api, threadId),
  ])
  if (
    owner === generation &&
    results.some((result) => result.status === "rejected")
  )
    useAppStore.setState((state) => ({
      staleThreads: { ...state.staleThreads, [threadId]: true },
    }))
}

function applyStreamEvent(
  existing: StreamState | undefined,
  event: DecodedRuntimeEvent
): StreamState | undefined {
  const started = isTurnStarted(event.type)
  const terminal = isTurnTerminal(event.type)
  const error = terminalError(event)
  const toolId = runtimeToolId(event)
  const item = completedAssistantItem(event)
  const delta = eventDelta(event)
  const thought = reasoningDelta(event)
  const replacement = replacementText(event)
  const hasText = Boolean(delta || thought || replacement)
  const anotherTurn =
    existing?.turnId && event.turnId && existing.turnId !== event.turnId
  if (!started && !hasText && !terminal && !item && !toolId) return existing
  if (!existing && !started && !hasText && !item?.text && !error)
    return existing
  // A late delta or completion cannot replace a newer live reply. A
  // duplicate start must not clear the text that already arrived.
  if (anotherTurn && !started && (existing.running || terminal || toolId))
    return existing
  if (event.turnId && existing?.turnId === event.turnId) {
    if (started || (!existing.running && hasText)) return existing
  }
  if (existing && !existing.running && !anotherTurn && (item || toolId))
    return existing
  const current: StreamState =
    !existing || started || anotherTurn
      ? {
          turnId: event.turnId,
          content: "",
          reasoning: "",
          running: true,
          error: null,
          startedAt: new Date().toISOString(),
          providerKind: event.providerKind,
          providerInstanceId: event.providerInstanceId,
        }
      : existing
  if (terminal) {
    return {
      ...current,
      turnId: event.turnId ?? current.turnId,
      running: false,
      isReasoning: false,
      error: current.error ?? error,
    }
  }
  if (toolId) {
    if (current.observedToolIds?.includes(toolId)) return current
    return {
      ...current,
      isReasoning: false,
      observedToolIds: [...(current.observedToolIds ?? []), toolId],
      assistantBoundaryPending: true,
    }
  }
  if (started) return current

  const itemId = runtimeItemId(event)
  if (item && itemId && current.completedAssistantIds?.includes(itemId))
    return current
  const stream: StreamState = {
    ...current,
    turnId: event.turnId ?? current.turnId,
    running: true,
    error: null,
    isReasoning: thought !== null || replacement?.kind === "reasoning",
  }
  if (replacement?.kind === "reasoning" || thought !== null) {
    stream.reasoning = replacement?.text ?? current.reasoning + thought
    return stream
  }
  if (replacement) {
    // The host sends a whole-turn snapshot, even when it carries an item ID.
    stream.content = replacement.text
    stream.assistantItemId = itemId ?? current.assistantItemId
    stream.assistantBoundaryPending = false
    return stream
  }

  const changedItem = Boolean(
    itemId && current.assistantItemId && itemId !== current.assistantItemId
  )
  const text = item
    ? missingAssistantItemText(
        item,
        current.content,
        current.assistantItemId,
        current.assistantBoundaryPending === true
      )
    : delta
  if (text) {
    const boundary = item || changedItem || current.assistantBoundaryPending
    const separator =
      boundary && current.content
        ? assistantParagraphSeparator(current.content, text)
        : ""
    stream.content = current.content + separator + text
    stream.assistantBoundaryPending = false
  }
  if (item || text) stream.assistantItemId = itemId ?? current.assistantItemId
  if (item) {
    stream.assistantBoundaryPending = true
    if (itemId)
      stream.completedAssistantIds = [
        ...(current.completedAssistantIds ?? []),
        itemId,
      ]
  }
  return stream
}

/**
 * The /chat/send request for a message, built once: retries resend it as
 * it is. The chat's permission preset and mode are the ones set on this
 * phone when the message is first sent, as on the desktop.
 */
function sendBody({
  thread,
  messageId,
  content,
  createdAt,
  selection,
  turnOptions,
  attachments,
}: {
  thread: ChatThread
  messageId: string
  content: string
  createdAt: string
  selection: ModelOption
  turnOptions: TurnOptions | undefined
  attachments: readonly ChatAttachment[]
}): ChatRequestBody {
  const settings = useComposerSettings.getState().settingsFor(thread.id)
  return {
    providerKind: selection.providerKind,
    providerInstanceId: selection.providerInstanceId,
    threadId: thread.id,
    userMessageId: messageId,
    userMessageContent: content,
    userMessageCreatedAt: createdAt,
    ...(thread.title ? { threadTitle: thread.title } : {}),
    ...(thread.projectName ? { threadProjectName: thread.projectName } : {}),
    threadCreatedAt: thread.createdAt,
    message: content,
    modelId: selection.modelId,
    projectPath: thread.worktreePath || thread.projectPath,
    attachments: [...attachments],
    // The desktop prepares the turn as it prepares its own messages: its
    // "on message send" hooks, and the system instruction it builds.
    prepareTurn: true,
    appMode: "agent",
    chatMode: settings.chatMode,
    permissionLevel: settings.permissionLevel,
    reasoningEffort: turnOptions?.thinkingMode ?? null,
    fastMode: turnOptions?.fastMode ?? null,
  }
}

/** The attachments a request carries. */
function attachmentsOf(body: ChatRequestBody): ChatAttachment[] {
  return Array.isArray(body.attachments)
    ? (body.attachments as ChatAttachment[])
    : []
}

/**
 * One attempt at delivering a message from the outbox. Everything but the
 * history goes out exactly as the first time: the desktop leaves the
 * history out when it recognises a retry, and a fresh one includes the
 * replies that arrived since. The history gives way first when the request
 * would be larger than the desktop accepts (with photos, say): its oldest
 * entries are left out.
 */
async function dispatchOutboxMessage(
  api: RemoteApi,
  messageId: string
): Promise<SendOutcome> {
  const owner = generation
  const entry = useAppStore.getState().outbox[messageId]
  if (!entry) throw new Error("The message is no longer waiting to be sent.")
  const { threadId } = entry
  const history = historyThatFits(
    entry.body,
    providerHistory(
      (useAppStore.getState().messagesByThread[threadId] ?? []).filter(
        (message) => message.id !== messageId
      )
    ),
    maxRequestBytesNow()
  )
  try {
    const result = await api.sendMessage({ ...entry.body, history })
    if (owner === generation) settleOutboxMessage(messageId, result.turnId)
    return { status: "sent" }
  } catch (error) {
    const description = describeRemoteError(error)
    if (owner !== generation)
      return { status: "failed", error: description.message }
    const code = error instanceof RemoteApiError ? error.code : undefined
    // The desktop already has the message and is still starting its turn.
    if (code === "dispatch_in_progress") {
      settleOutboxMessage(messageId, null)
      return { status: "sent" }
    }
    const failed: OutboxEntry = {
      ...entry,
      error: description.message,
      retryable: description.action !== "send_as_new",
    }
    useAppStore.setState((state) => {
      const messages = state.messagesByThread[threadId] ?? []
      const stream = state.streamsByThread[threadId]
      return {
        outbox:
          entry.owner === "queue" && code === "turn_active"
            ? // Nothing was recorded; the queue sends it after this turn.
              omitKey(state.outbox, messageId)
            : { ...state.outbox, [messageId]: failed },
        messagesByThread: {
          ...state.messagesByThread,
          // The queue shows its own failures and keeps the message; the
          // chat shows it only while it is on its way.
          [threadId]:
            entry.owner === "queue"
              ? messages.filter((message) => message.id !== messageId)
              : messages.map((message) =>
                  message.id === messageId
                    ? {
                        ...message,
                        dispatchStatus: "failed",
                        dispatchFailed: true,
                      }
                    : message
                ),
        },
        streamsByThread: isPlaceholderStream(stream)
          ? omitKey(state.streamsByThread, threadId)
          : state.streamsByThread,
      }
    })
    if (entry.owner === "queue" && code === "turn_active")
      return { status: "busy" }
    return { status: "failed", error: description.message }
  }
}

/** A chat's new title, from a rename here or a `thread.metadata` frame. */
function applyThreadMetadata(
  state: AppStore,
  update: ThreadMetadataUpdate
): Partial<AppStore> {
  if (!state.threads.some((thread) => thread.id === update.threadId)) return {}
  return {
    threads: sortByUpdated(
      state.threads.map((thread) =>
        thread.id === update.threadId
          ? { ...thread, title: update.title, updatedAt: update.updatedAt }
          : thread
      )
    ),
  }
}

/** Everything the phone keeps for a chat, gone with it. */
function forgetThread(state: AppStore, threadId: string): Partial<AppStore> {
  return {
    threads: state.threads.filter((thread) => thread.id !== threadId),
    messagesByThread: omitKey(state.messagesByThread, threadId),
    earlierMessagesByThread: omitKey(state.earlierMessagesByThread, threadId),
    messagesErrorByThread: omitKey(state.messagesErrorByThread, threadId),
    activitiesByThread: omitKey(state.activitiesByThread, threadId),
    streamsByThread: omitKey(state.streamsByThread, threadId),
    staleThreads: omitKey(state.staleThreads, threadId),
    requestsByThread: omitKey(state.requestsByThread, threadId),
    selectedModels: omitKey(state.selectedModels, threadId),
    turnOptionsByThread: omitKey(state.turnOptionsByThread, threadId),
    loadingMessages: omitKey(state.loadingMessages, threadId),
    outbox: Object.fromEntries(
      Object.entries(state.outbox).filter(
        ([, entry]) => entry.threadId !== threadId
      )
    ),
  }
}

/** The desktop accepted the message: it leaves the outbox. */
function settleOutboxMessage(messageId: string, turnId: string | null) {
  useAppStore.setState((state) => {
    const entry = state.outbox[messageId]
    if (!entry) return {}
    const { threadId } = entry
    const stream = state.streamsByThread[threadId]
    return {
      outbox: omitKey(state.outbox, messageId),
      messagesByThread: {
        ...state.messagesByThread,
        [threadId]: (state.messagesByThread[threadId] ?? []).map((message) =>
          message.id === messageId
            ? { ...message, dispatchStatus: "accepted", dispatchFailed: false }
            : message
        ),
      },
      // A turn that already finished and was cleared stays cleared; one
      // whose start event came first keeps the id it brought.
      streamsByThread:
        stream && turnId && !stream.turnId
          ? { ...state.streamsByThread, [threadId]: { ...stream, turnId } }
          : state.streamsByThread,
    }
  })
}

/** Whether the stream is still only what a send put up: nothing arrived for it yet. */
function isPlaceholderStream(stream: StreamState | undefined): boolean {
  return Boolean(
    stream &&
    stream.turnId === null &&
    !stream.content &&
    !stream.reasoning &&
    !stream.observedToolIds?.length
  )
}

/**
 * Messages still in the outbox that a reload does not list yet: the
 * desktop has not recorded them (or not yet), and the chat must not lose
 * them, or their Retry.
 */
function keepUnconfirmed(
  merged: ChatMessage[],
  loaded: ChatMessage[],
  outbox: Record<string, OutboxEntry>,
  threadId: string
): ChatMessage[] {
  const listed = new Set(merged.map((message) => message.id))
  const unconfirmed = loaded.filter(
    (message) =>
      outbox[message.id]?.threadId === threadId && !listed.has(message.id)
  )
  return unconfirmed.length > 0 ? [...merged, ...unconfirmed] : merged
}

function metadataTitle(payload: Record<string, unknown>): string | null {
  const raw = payload.name ?? payload.title
  const title = typeof raw === "string" ? raw.trim() : ""
  return title.length > 0 ? title : null
}

function incompleteReply(live: string, saved = ""): boolean {
  return saved.length < live.length && live.startsWith(saved)
}

// A terminal refresh can race the last host flush. When the single durable
// row for this turn still has a prefix, show the full live text on that row
// alongside its tools. This affects only the local copy of this page.
function recoverPartialReply(
  stream: StreamState | undefined,
  messages: ChatMessage[]
): ChatMessage[] {
  if (!stream?.turnId || stream.running) return messages
  const replies = messages.filter(
    (message) =>
      message.role === "assistant" &&
      !message.internalContext &&
      message.turnId === stream.turnId
  )
  const reply = replies[0]
  if (!reply || replies.length !== 1 || reply.transcriptTruncated)
    return messages
  const content = incompleteReply(stream.content, reply.content)
  const reasoning = incompleteReply(stream.reasoning, reply.reasoning)
  if (!content && !reasoning) return messages
  return messages.map((message) =>
    message === reply
      ? {
          ...message,
          ...(content ? { content: stream.content } : {}),
          ...(reasoning ? { reasoning: stream.reasoning } : {}),
        }
      : message
  )
}

/**
 * Whether a finished stream can be dropped in favour of the reloaded
 * messages. The terminal event races the backend's persistence of the
 * reply: reloading 180 ms later usually finds it, but when the list does
 * not yet hold an assistant message from this turn the streamed text is
 * the only copy the user has, so it stays until a later reload finds one.
 *
 * The reply is recognised by its turn id. Only when the desktop stores no
 * turn ids does the time decide, and the phone's clock may be off from the
 * desktop's, so that is the fallback, not the rule.
 */
export function shouldClearCompletedStream(
  stream: StreamState | undefined,
  messages: readonly ChatMessage[]
): boolean {
  if (!stream) return false
  if (stream.running) return false
  if (!stream.content && !stream.reasoning) return !stream.error
  const assistant = messages.filter(
    (message) => message.role === "assistant" && !message.internalContext
  )
  // The host can flush an intermediate copy of this very turn. A shorter
  // prefix (including a tool-only row) is not yet a substitute for the reply.
  const caughtUp = (message: ChatMessage) =>
    message.transcriptTruncated ||
    (!incompleteReply(stream.content, message.content) &&
      !incompleteReply(stream.reasoning, message.reasoning))
  if (stream.turnId && assistant.some((message) => message.turnId)) {
    return assistant.some(
      (message) => message.turnId === stream.turnId && caughtUp(message)
    )
  }
  const startedAt = Date.parse(stream.startedAt)
  return assistant.some(
    (message) =>
      (Number.isNaN(startedAt) || Date.parse(message.createdAt) >= startedAt) &&
      caughtUp(message)
  )
}

/**
 * Which agent Stop must reach: the one running the turn (recorded when it
 * was sent or started), then the chat's session, and only then the model
 * picker, which may already show a different provider for the next message.
 */
export function interruptTarget(
  stream: StreamState | undefined,
  thread: ChatThread,
  selected: ModelOption | undefined
): { providerKind: string; providerInstanceId: string | null } | null {
  if (stream?.providerKind) {
    return {
      providerKind: stream.providerKind,
      providerInstanceId: stream.providerInstanceId ?? null,
    }
  }
  if (thread.session?.providerKind) {
    return {
      providerKind: thread.session.providerKind,
      providerInstanceId: thread.session.providerInstanceId ?? null,
    }
  }
  if (selected) {
    return {
      providerKind: selected.providerKind,
      providerInstanceId: selected.providerInstanceId,
    }
  }
  return null
}

function sortByUpdated(threads: ChatThread[]): ChatThread[] {
  return [...threads].sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
  )
}

/** The desktop numbers messages when asked for a page; older desktops do not. */
function messageSequence(message: ChatMessage | undefined): number | null {
  const sequence = (message as { sequence?: unknown } | undefined)?.sequence
  return typeof sequence === "number" && Number.isFinite(sequence)
    ? sequence
    : null
}

/**
 * Whether a page holds a message the desktop sent before, so none is missing
 * between the page and the loaded ones. A desktop that does not number its
 * messages cannot say.
 */
function reachesLoaded(page: ChatMessage[], loaded: ChatMessage[]): boolean {
  const known = new Set(
    loaded
      .filter((message) => messageSequence(message) !== null)
      .map((message) => message.id)
  )
  return page.some(
    (message) => messageSequence(message) !== null && known.has(message.id)
  )
}

/**
 * The newest page replaces the newest part of what is loaded; earlier pages
 * the user already fetched stay in front of it. A message inserted or removed
 * on the desktop shifts the numbers after it, so the page's place is where
 * its first message is loaded, and only without that where its number is.
 */
function mergeNewestPage(
  loaded: ChatMessage[],
  newest: ChatMessage[]
): ChatMessage[] {
  const first = messageSequence(newest[0])
  if (first === null) return newest
  const listed = new Set(newest.map((message) => message.id))
  const place = loaded.findIndex((message) => message.id === newest[0]!.id)
  const earlier = loaded.filter((message, index) => {
    const sequence = messageSequence(message)
    if (sequence === null || listed.has(message.id)) return false
    return place === -1 ? sequence < first : index < place
  })
  return [...earlier, ...newest]
}

function omitKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  const next = { ...record }
  delete next[key]
  return next
}

/**
 * The requests these activities leave open. Which ones are open is derived
 * by `derivePendingRequests`, shared with the desktop, so the phone and the
 * desktop agree; the phone only maps each one to its card.
 */
export function pendingRequestsFromActivities(
  activities: ThreadActivity[]
): PendingRequest[] {
  return derivePendingRequests(activities).map(pendingRequestCard)
}

/**
 * The card for a request a thread's activities left open. A plan approval
 * shows the plan `derivePendingRequests` found for it, from the request or
 * else from the plan proposed in its turn (a provider may open the approval
 * without the plan, e.g. after a session resume), as the desktop does.
 */
function pendingRequestCard(request: PendingProviderRequest): PendingRequest {
  const { activity, payload } = request
  const plan =
    request.kind === "plan-approval" ? (request.planMarkdown ?? "") : ""
  return pendingRequestOfKind(
    {
      threadId: activity.threadId,
      type: activity.kind,
      payload: {
        ...payload,
        detail:
          typeof payload.detail === "string"
            ? payload.detail
            : activity.summary,
        ...(plan.trim() ? { planMarkdown: plan } : {}),
      },
      // Never guessed: a request that names no provider gets an empty
      // kind, which the desktop refuses (see `pendingRequestOfKind`).
      providerKind: request.providerKind ?? null,
      providerInstanceId: request.providerInstanceId ?? null,
      turnId: request.turnId ?? null,
      requestId: request.requestId,
    },
    request.requestId,
    request.kind === "plan-approval" ? "plan" : request.kind
  )
}

/**
 * Plan cards with the plan their thread's activities now provide. A provider
 * can open a plan approval before it streams the plan
 * (`turn.proposed.completed`, e.g. after a session resume); the open card
 * shows the plan once it arrives instead of waiting for a reload.
 */
function withRecoveredPlans(
  requests: PendingRequest[],
  activities: ThreadActivity[]
): PendingRequest[] {
  if (!requests.some((request) => request.kind === "plan")) return requests
  const plans = new Map<string, string>()
  for (const request of derivePendingRequests(activities, {
    kinds: ["plan-approval"],
  })) {
    const plan = stripProposedPlanWrapper(request.planMarkdown ?? "")
    if (plan) plans.set(request.requestId, plan)
  }
  let changed = false
  const next = requests.map((request) => {
    const plan = request.kind === "plan" ? plans.get(request.id) : undefined
    if (!plan || plan === request.detail) return request
    changed = true
    return { ...request, detail: plan }
  })
  return changed ? next : requests
}

/**
 * An activity the desktop just recorded (a `thread.activity` frame). A chat
 * whose activities are loaded keeps them all and derives its open requests
 * again, as after a load. For any other chat only its requests are tracked,
 * so a chat never opened on the phone still shows that it waits for an
 * answer, and its activity history does not pile up in memory.
 */
function applyActivity(
  state: AppStore,
  activity: ThreadActivity
): Partial<AppStore> {
  const { threadId } = activity
  const current = state.requestsByThread[threadId] ?? []
  const loaded = state.activitiesByThread[threadId]
  if (loaded) {
    const activities = [
      ...loaded.filter((item) => item.id !== activity.id),
      activity,
    ]
    // Tool output arrives many times a second; only a request's own
    // activities can change what the chat waits for, and a proposed plan
    // what an open plan card shows.
    if (!affectsPendingRequests(activity)) {
      const requests =
        activity.kind === "turn.proposed.completed"
          ? withRecoveredPlans(current, activities)
          : current
      return {
        activitiesByThread: {
          ...state.activitiesByThread,
          [threadId]: activities,
        },
        ...(requests === current
          ? {}
          : {
              requestsByThread: {
                ...state.requestsByThread,
                [threadId]: requests,
              },
            }),
      }
    }
    const open = pendingRequestsFromActivities(activities)
    const settled = settledRequestIds(activities)
    // A request only a runtime event has announced so far stays until an
    // activity settles it; the order the chat shows them in is kept.
    const kept = withRecoveredPlans(
      current.filter((request) => !settled.has(request.id)),
      activities
    )
    const added = open.filter(
      (request) => !current.some((item) => item.id === request.id)
    )
    return {
      activitiesByThread: {
        ...state.activitiesByThread,
        [threadId]: activities,
      },
      requestsByThread: {
        ...state.requestsByThread,
        [threadId]: [...kept, ...added],
      },
    }
  }
  let requests = current
  if (settlesPendingRequest(activity)) {
    const id = requestIdFromActivity(activity)
    requests = requests.filter((request) => request.id !== id)
  } else {
    const [opened] = pendingRequestsFromActivities([activity])
    if (opened && !requests.some((request) => request.id === opened.id))
      requests = [...requests, opened]
  }
  return requests === current
    ? {}
    : { requestsByThread: { ...state.requestsByThread, [threadId]: requests } }
}

function providerHistory(messages: ChatMessage[]): Array<{
  role: "user" | "assistant"
  content: string
}> {
  const history: Array<{ role: "user" | "assistant"; content: string }> = []
  let remainingCharacters = 100_000
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (history.length >= 160 || remainingCharacters <= 0) break
    const message = messages[index]
    if (!message || (message.role !== "user" && message.role !== "assistant"))
      continue
    if (message.dispatchFailed || !message.content) continue
    const content = message.content.slice(-remainingCharacters)
    if (!content) continue
    history.push({ role: message.role, content })
    remainingCharacters -= content.length
  }
  return history.reverse()
}
