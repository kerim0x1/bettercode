import type { ChatThread, ThreadSettingsPatch } from "@betterc0de/schema"
import type {
  DeepgramAccessToken,
  ProjectSummary,
  ProviderUsageReport,
  RuntimeDebugInfo,
  RuntimeHeapSnapshotResult,
  ThreadActivityFullOutput,
  ThreadCheckpointSummary,
  ThreadDiffsPage,
  ThreadFileRestoreResult,
  ThreadMessageSearchResult,
  ThreadRestorePoint,
  ThreadUsageStats,
} from "@betterc0de/schema/http-contracts"
import { HttpError } from "@/lib/errors"
import { invokeContract } from "./contracts"
import { getConfig } from "./runtime"

// Every call goes through its shared contract
// (`@betterc0de/schema/http-contracts`): the request is checked before it is
// sent and the response validated before a caller sees it. The read models
// are defined once, in `@betterc0de/schema`, and re-exported here.
export type {
  DeepgramAccessToken,
  ProjectSummary,
  ProviderUsageReport,
  RuntimeCompatDebugInfo,
  RuntimeDebugInfo,
  RuntimeHeapSnapshotResult,
  ThreadActivityFullOutput,
  ThreadCheckpointSummary,
  ThreadDiffsPage,
  ThreadFileRestoreResult,
  ThreadMessageSearchHit,
  ThreadMessageSearchResult,
  ThreadRestorePoint,
  ThreadUsageStats,
  UsageDailyPoint,
  UsageEntry,
  UsageInsight,
  UsageLimit,
  UsageList,
  UsagePricing,
  UsageProviderId,
  UsageStatus,
  UsageSummary,
} from "@betterc0de/schema/http-contracts"

export type SettingsResponse = Record<string, unknown>

let inFlightSettingsRequest: Promise<SettingsResponse> | null = null

export const getSettings = (): Promise<SettingsResponse> => {
  if (inFlightSettingsRequest) return inFlightSettingsRequest
  const request = invokeContract("getSettings").finally(() => {
    if (inFlightSettingsRequest === request) inFlightSettingsRequest = null
  })
  inFlightSettingsRequest = request
  return request
}

export const getWsPort = async () => {
  const config = getConfig()
  if (config.port && config.port !== 3773) return config.port
  return invokeContract("wsPort").catch(() => config.port || 3773)
}

export const updateSettings = (patch: Record<string, unknown>) => {
  inFlightSettingsRequest = null
  return invokeContract("updateSettings", {
    args: { patch },
    method: "PATCH",
    body: { patch },
  })
}

/**
 * The user's rules (`rules.md`), to read: how a paired browser shows them.
 * A read-only session gets a 403 (`remote_read_only`), which the caller
 * explains, so it is not logged as a failure.
 */
export const getUserRules = (): Promise<{ content: string }> =>
  invokeContract("getUserRules", { silentStatuses: [403] })

export const createDeepgramAccessToken = (): Promise<DeepgramAccessToken> =>
  invokeContract("deepgramToken", { silentStatuses: [403] })

export const getRuntimeDebugInfo = (): Promise<RuntimeDebugInfo> =>
  invokeContract("runtimeDebugInfo")

export const writeRuntimeHeapSnapshot =
  (): Promise<RuntimeHeapSnapshotResult> =>
    invokeContract("runtimeHeapSnapshot")

export const saveThread = (thread: unknown) =>
  invokeContract("saveThread", {
    args: { thread },
    method: "POST",
    body: thread,
  })

// Messages have their own endpoint. Re-sending them on every metadata PATCH
// would exhaust the request limit as soon as a chat contains large files.
export const upsertThreadMeta = ({
  messages: _messages,
  ...thread
}: ChatThread) =>
  invokeContract("updateThread", {
    id: thread.id,
    args: { thread },
    method: "PATCH",
    body: thread,
  })

/**
 * Changes a chat's own settings kept by the backend (permission level,
 * model selection, orchestration); `null` clears a key. Nothing else of
 * the chat changes.
 */
export const updateThreadSettings = (
  threadId: string,
  settings: ThreadSettingsPatch
) =>
  invokeContract("updateThread", {
    id: threadId,
    args: { threadId, settings },
    method: "PATCH",
    body: { settings },
    // A chat the backend has not stored yet is retried by the caller.
    silentStatuses: [404],
  })

export const saveThreadMessage = (threadId: string, message: unknown) =>
  invokeContract("saveMessage", {
    id: threadId,
    args: { threadId, message },
    method: "POST",
    body: message,
  })

export const truncateThreadMessages = (
  threadId: string,
  messageId: string
): Promise<{ deletedMessages: number }> =>
  invokeContract("truncateThread", {
    id: threadId,
    body: { messageId, updatedAt: new Date().toISOString() },
  })

export const loadThreadRestorePoint = (
  threadId: string,
  messageId: string
): Promise<ThreadRestorePoint | null> =>
  invokeContract("threadRestorePoint", { id: threadId, params: { messageId } })

export const restoreThreadCheckpointFiles = (
  threadId: string,
  turnCount: number,
  checkpointRef: string,
  messageId: string
): Promise<ThreadFileRestoreResult> =>
  invokeContract("restoreThreadCheckpointFiles", {
    id: threadId,
    body: { turnCount, checkpointRef, messageId },
  })

export const revertThreadCheckpoint = (
  threadId: string,
  turnCount: number,
  options: {
    preserveFuture?: boolean
    expectedMessageId?: string
    expectedLastMessageId?: string
  } = {}
) =>
  invokeContract("revertThreadCheckpoint", {
    id: threadId,
    body: {
      turnCount,
      expectedMessageId: options.expectedMessageId,
      expectedLastMessageId: options.expectedLastMessageId,
      updatedAt: new Date().toISOString(),
      preserveFuture: options.preserveFuture ?? false,
    },
  })

export interface ThreadWorktreeCreateResult {
  worktreeId: string
  threadId: string
  worktreePath: string
  branch: string
  baseBranch: string
  headSha: string | null
}

export const createThreadWorktree = (
  threadId: string,
  input: {
    baseRepoPath: string
    baseBranch?: string
    firstMessage?: string | null
  }
): Promise<ThreadWorktreeCreateResult> =>
  invokeContract("createThreadWorktree", { id: threadId, body: input })

export const removeThreadWorktree = (
  threadId: string,
  input: {
    deleteBranch?: boolean
    force?: boolean
  } = {}
): Promise<{ ok: true }> =>
  invokeContract("removeThreadWorktree", { id: threadId, body: input })

export const resetThreadWorktree = (
  threadId: string,
  input: {
    clean?: boolean
    updateSubmodules?: boolean
  } = {}
): Promise<ThreadWorktreeCreateResult> =>
  invokeContract("resetThreadWorktree", { id: threadId, body: input })

/** The sidebar, folders and Agents share the same summary index. The list shows
 * only once it is complete, so large pages save round trips. Keep the opaque
 * cursor out of UI state and never request an individual transcript to find an
 * older chat. */
export async function loadThreads(signal?: AbortSignal): Promise<ChatThread[]> {
  const threads = new Map<string, ChatThread>()
  const cursors = new Set<string>()
  let limit = 1_000
  let cursor: string | null = null
  for (;;) {
    signal?.throwIfAborted()
    const query: string =
      `?limit=${limit}` +
      (cursor ? "&cursor=" + encodeURIComponent(cursor) : "")
    let next: string | null = null
    let page: ChatThread[]
    try {
      page = await invokeContract("listThreads", {
        query,
        signal,
        onNextCursor: (value) => {
          next = value
        },
      })
    } catch (error) {
      // An older backend refuses more than 200 chats per page.
      if (limit > 200 && error instanceof HttpError && error.status === 400) {
        limit = 200
        continue
      }
      throw error
    }
    for (const thread of page) {
      if (!threads.has(thread.id)) threads.set(thread.id, thread)
    }
    if (!next || !page.length || cursors.has(next)) break
    cursors.add(next)
    cursor = next
  }
  return [...threads.values()]
}

export const loadThreadStats = (
  options: {
    days?: number
    projectPath?: string | null
  } = {}
): Promise<ThreadUsageStats> => {
  const params = new URLSearchParams()
  if (typeof options.days === "number" && Number.isFinite(options.days)) {
    params.set("days", String(options.days))
  }
  if (options.projectPath?.trim()) {
    params.set("projectPath", options.projectPath.trim())
  }
  const query = params.toString()
  return invokeContract("threadStats", { query: query ? `?${query}` : "" })
}

/**
 * Usage read from each provider CLI's own local store. The backend answers at
 * once once it has reports; the very first read on a machine decompresses
 * every Codex session log and can take a minute or more.
 */
export const loadProviderUsage = (
  options: { refresh?: boolean } = {}
): Promise<ProviderUsageReport[]> =>
  invokeContract("providerUsage", {
    query: options.refresh ? "?refresh=1" : "",
    timeoutMs: 300_000,
  })

/**
 * One page of a thread's transcript. With `limit` or `beforeSequence` the
 * backend returns the newest rows before the cursor (oldest first), and each
 * row carries its storage `sequence` so the next older page can be asked for.
 * `light` leaves out diff text and large inline `data:` attachments (flagged
 * `textOmitted` / `dataOmitted`); `loadMessage` returns one message in full.
 */
export interface MessagePageRequest {
  readonly limit?: number
  readonly beforeSequence?: number
  readonly light?: boolean
}

export function messagePageQuery(page: MessagePageRequest | undefined): string {
  if (!page) return ""
  const params = new URLSearchParams()
  if (page.limit !== undefined) params.set("limit", String(page.limit))
  if (page.beforeSequence !== undefined) {
    params.set("beforeSequence", String(page.beforeSequence))
  }
  if (page.light) params.set("light", "1")
  const query = params.toString()
  return query ? `?${query}` : ""
}

/** Without `page` this keeps the legacy behaviour: the newest 1,000 rows. */
export const loadMessages = (threadId: string, page?: MessagePageRequest) =>
  invokeContract("listMessages", {
    id: threadId,
    query: messagePageQuery(page),
  })

/** One message with its diff text and attachment data. */
export const loadMessage = (threadId: string, messageId: string) =>
  invokeContract("getMessage", { id: threadId, params: { messageId } })

/**
 * Find in chat over the stored messages of one thread: the matching
 * messages oldest first, with every match counted. `beforeSequence` limits
 * it to the messages older than the ones the renderer holds.
 */
export const searchThreadMessages = (
  threadId: string,
  request: {
    query: string
    caseSensitive?: boolean
    beforeSequence?: number
    signal?: AbortSignal
  }
): Promise<ThreadMessageSearchResult> => {
  const params = new URLSearchParams({ q: request.query })
  if (request.caseSensitive) params.set("caseSensitive", "1")
  if (request.beforeSequence !== undefined) {
    params.set("beforeSequence", String(request.beforeSequence))
  }
  return invokeContract("searchThreadMessages", {
    id: threadId,
    query: `?${params.toString()}`,
    ...(request.signal ? { signal: request.signal } : {}),
  })
}

export const loadThreadDiffs = (threadId: string): Promise<ThreadDiffsPage> =>
  invokeContract("threadDiffs", { id: threadId })

/**
 * Body-free checkpoint summary: the newest turn the thread can be restored
 * from. Use this instead of `loadThreadDiffs` when no diff text is needed.
 */
export const loadThreadCheckpointSummary = (
  threadId: string
): Promise<ThreadCheckpointSummary> =>
  invokeContract("threadCheckpointSummary", {
    id: threadId,
    query: "?summary=1",
  })

/**
 * `GET /threads/:id/activities/:activityId/output`: the whole output of a
 * tool activity whose stored payload carries a cut copy
 * (`outputTruncated`), read back from the provider journal while the
 * journal still retains the event.
 *
 * Rejects with an `HttpError` whose `code` says why there is nothing to show:
 * `activity_not_found`, `activity_output_not_found` (not a tool call, or no
 * output) or `activity_output_not_retained` (journal retention ran out). A
 * 404 is an expected answer here, so it is not logged as a backend error.
 */
export const loadThreadActivityOutput = (
  threadId: string,
  activityId: string,
  options: { signal?: AbortSignal } = {}
): Promise<ThreadActivityFullOutput> =>
  invokeContract("threadActivityOutput", {
    id: threadId,
    params: { activityId },
    silentStatuses: [404],
    ...(options.signal ? { signal: options.signal } : {}),
  })

export const deleteThreadDb = async (threadId: string): Promise<void> => {
  await invokeContract("deleteChat", { id: threadId })
}

/** The projects the desktop knows: opened workspaces, or from older data, chats. */
export const listProjects = (): Promise<ProjectSummary[]> =>
  invokeContract("listProjects")
