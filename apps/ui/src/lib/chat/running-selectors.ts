import { useCallback, useEffect, useState } from "react"
import { useChatStore } from "../chat-store"

type ChatState = ReturnType<typeof useChatStore.getState>

/**
 * When a turn without a recorded start was first shown: the backend session
 * names its turn but not when it began. Module scoped, so a row that is hidden
 * and shown again keeps its elapsed time.
 */
const firstShownByThread = new Map<string, { turnId: string; at: number }>()

/**
 * A thread counts as running when the local stream says so *or* when the
 * backend session still holds an active turn. The second case is what keeps a
 * turn visible after a reconnect, or when it was started from the mobile app.
 */
export function useThreadIsRunning(
  threadId: string | null | undefined
): boolean {
  const select = useCallback(
    (state: ChatState) => {
      if (!threadId) return false
      if (state.streamingByThread[threadId]?.isStreaming) return true
      const thread = state.threads.find((item) => item.id === threadId)
      return Boolean(thread?.session?.activeTurnId)
    },
    [threadId]
  )
  return useChatStore(select)
}

export function formatRunningElapsed(startedAt: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m`
}

/**
 * How long this chat has been working, updated every second, or null when it
 * is idle. Only running threads hold a timer, so an idle list does not
 * re-render once a second.
 */
export function useThreadRunningElapsed(
  threadId: string | null | undefined
): string | null {
  // The run's start, or the id of a turn whose start is not recorded.
  const run = useChatStore(
    useCallback(
      (state: ChatState): number | string | null => {
        if (!threadId) return null
        const stream = state.streamingByThread[threadId]
        if (stream?.isStreaming && stream.turnStartedAt)
          return stream.turnStartedAt
        const session = state.threads.find(
          (item) => item.id === threadId
        )?.session
        return session?.activeTurnId || (stream?.isStreaming ? "" : null)
      },
      [threadId]
    )
  )
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!threadId) return
    if (run === null) {
      firstShownByThread.delete(threadId)
      return
    }
    if (
      typeof run === "string" &&
      firstShownByThread.get(threadId)?.turnId !== run
    )
      firstShownByThread.set(threadId, { turnId: run, at: Date.now() })
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [threadId, run])

  if (!threadId || run === null) return null
  if (typeof run === "number") return formatRunningElapsed(run, now)
  const firstShown = firstShownByThread.get(threadId)
  // Null for the single frame before the effect notes the turn; the caller
  // renders its label without a duration.
  return firstShown?.turnId === run
    ? formatRunningElapsed(firstShown.at, now)
    : null
}
