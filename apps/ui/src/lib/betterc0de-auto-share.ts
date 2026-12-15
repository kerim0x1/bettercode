import type { ChatThread } from "@betterc0de/schema"
import { useChatStore } from "@/lib/chat-store"
import {
  buildThreadShareMarkdown,
  markThreadShared,
  type ThreadShareRecord,
} from "@/lib/thread-share"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import { betterC0deShareModeFromProjectSettings } from "@/lib/betterc0de-share-policy"
import { listProjectConfigSettings } from "@/services/backend/workspaceApi"
import { loadProjectConfigCached } from "@/lib/betterc0de-project-behavior"

const autoShareInFlight = new Set<string>()

export async function maybeMarkBetterC0deAutoShare(
  threadId: string
): Promise<ThreadShareRecord | null> {
  if (autoShareInFlight.has(threadId)) return null
  autoShareInFlight.add(threadId)
  try {
    // On startup a replay can finish before the persisted thread list arrives.
    // Only read an entire transcript for a known, opted-in workspace.
    const currentThread = () =>
      useChatStore
        .getState()
        .threads.find((candidate) => candidate.id === threadId)
    const thread = currentThread()
    if (!thread) return null
    return await markBetterC0deAutoShareForThread(
      thread,
      import.meta.env.MODE === "test"
        ? listProjectConfigSettings
        : loadProjectConfigCached,
      async () => {
        await useChatStore.getState().ensureFullThreadMessages(threadId)
        return currentThread()
      }
    )
  } catch {
    return null
  } finally {
    autoShareInFlight.delete(threadId)
  }
}

export async function markBetterC0deAutoShareForThread(
  thread: ChatThread,
  loadSettings: typeof listProjectConfigSettings = listProjectConfigSettings,
  loadFullThread?: () => Promise<ChatThread | undefined>
): Promise<ThreadShareRecord | null> {
  const runtimePath = resolveThreadRuntimePath(thread)
  if (!runtimePath) return null
  const settings = await loadSettings(runtimePath)
  if (betterC0deShareModeFromProjectSettings(settings) !== "auto") return null
  const full = loadFullThread ? await loadFullThread() : thread
  if (
    !full ||
    full.id !== thread.id ||
    resolveThreadRuntimePath(full) !== runtimePath ||
    !hasShareableThreadContent(full)
  )
    return null

  const transcript = buildThreadShareMarkdown(full)
  return markThreadShared({
    threadId: full.id,
    title: full.title,
    messageCount: full.messages.length,
    transcript,
  })
}

function hasShareableThreadContent(thread: ChatThread): boolean {
  return thread.messages.some(
    (message) =>
      message.content.trim() ||
      message.reasoning?.trim() ||
      message.toolCalls?.length ||
      message.diffs?.length
  )
}
