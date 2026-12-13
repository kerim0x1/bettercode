import type { ChatThread, ThreadActivity } from "@betterc0de/schema"
import type { ThreadAttention } from "@/lib/pending-attention"

export const statusLabels = {
  done: "Done",
  working: "In progress",
  approval: "Approval needed",
  error: "Action required",
  limited: "Usage limit",
  paused: "Paused",
  idle: "Idle",
} as const
export type CompactStatus = keyof typeof statusLabels

type Signal = Pick<ThreadActivity, "kind" | "createdAt">

export function lastTurnSignal(activities: readonly Signal[] | undefined) {
  return activities?.findLast(
    (a) =>
      a.kind === "turn.completed" ||
      a.kind === "turn.aborted" ||
      a.kind === "runtime.error" ||
      a.kind === "turn.started"
  )
}

export function compactStatus({
  thread,
  signal,
  attention,
  running,
  limited,
  question,
}: {
  thread: Pick<ChatThread, "messages" | "session" | "autonomy">
  signal?: Signal
  attention?: Pick<
    ThreadAttention,
    "approvals" | "questions" | "planApprovals"
  > | null
  running?: boolean
  limited?: boolean
  question?: boolean
}): CompactStatus {
  // A turn can still be streaming while a tool is waiting for permission.
  if (attention?.approvals || attention?.planApprovals) return "approval"
  if (limited) return "limited"
  if (question || attention?.questions) return "idle"
  if (
    running ||
    thread.session?.activeTurnId ||
    thread.autonomy?.status === "working"
  )
    return "working"
  const last = thread.messages.at(-1)
  if (
    signal?.kind === "runtime.error" ||
    thread.session?.lastError ||
    thread.session?.status === "error" ||
    thread.session?.status === "failed" ||
    last?.dispatchFailed ||
    last?.dispatchStatus === "failed"
  )
    return "error"
  if (thread.autonomy?.status === "paused" || signal?.kind === "turn.aborted")
    return "paused"
  if (
    signal?.kind === "turn.completed" ||
    last?.role === "assistant" ||
    thread.autonomy?.status === "completed" ||
    thread.session?.status === "completed"
  )
    return "done"
  return "idle"
}
