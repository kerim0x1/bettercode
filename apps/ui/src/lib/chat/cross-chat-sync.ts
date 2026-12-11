import type { ThreadActivity } from "@betterc0de/schema"
import { emptyStreamState, useChatStore } from "@/lib/chat-store"

/**
 * Project a live `chat_bridge.message` activity onto an already-loaded target
 * thread so split-pane / open chats immediately display an incoming cross-chat
 * agent message and wake their streaming indicator before the first token lands.
 *
 * The backend has already persisted the message durably via `dispatchChatTurn`
 * (or `persistVisibleMessage` for visible agent replies); threads whose
 * transcript is not loaded yet get it when hydrated.
 */
export function applyCrossChatBridgeActivity(
  activity: Pick<ThreadActivity, "threadId" | "kind" | "payload" | "createdAt">
): boolean {
  if (
    activity.kind !== "chat_bridge.message" ||
    !activity.threadId ||
    !activity.payload ||
    typeof activity.payload !== "object"
  ) {
    return false
  }
  const payload = activity.payload as Record<string, unknown>
  const messageId =
    typeof payload.messageId === "string" && payload.messageId.trim()
      ? payload.messageId.trim()
      : null
  const content =
    typeof payload.displayContent === "string" && payload.displayContent.trim()
      ? payload.displayContent
      : typeof payload.content === "string" && payload.content.trim()
        ? payload.content
        : null
  if (!messageId || !content) return false

  const store = useChatStore.getState()
  if (!store.messagesLoadedByThread[activity.threadId]) return false
  const thread = store.threads.find(
    (candidate) => candidate.id === activity.threadId
  )
  if (!thread || thread.messages.some((message) => message.id === messageId)) {
    return false
  }
  const createdAt =
    typeof payload.createdAt === "string"
      ? payload.createdAt
      : activity.createdAt
  const isTrigger = payload.mode === "trigger"
  const isPassiveReply = payload.isReply === true && !isTrigger
  const modelId =
    !isPassiveReply &&
    typeof payload.modelId === "string" &&
    payload.modelId.trim()
      ? payload.modelId.trim()
      : undefined
  store.addMessage(
    activity.threadId,
    {
      id: messageId,
      role: "user",
      content,
      ...(modelId ? { modelId } : {}),
      createdAt,
    },
    { persist: false }
  )
  if (isTrigger) {
    const now = Date.now()
    useChatStore.setState((state) => {
      const cur = state.streamingByThread[activity.threadId] ?? emptyStreamState
      return {
        streamingByThread: {
          ...state.streamingByThread,
          [activity.threadId]: {
            ...cur,
            isStreaming: true,
            streamingModelId: cur.streamingModelId ?? modelId ?? null,
            turnStartedAt: cur.turnStartedAt ?? now,
            lastBoundaryAt: cur.lastBoundaryAt ?? now,
          },
        },
      }
    })
  }
  return true
}
