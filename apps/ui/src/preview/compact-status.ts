import type {
  ChatThread,
  ThreadActivity,
  OrchestratorJob,
} from "@betterc0de/schema"
import type { ThreadAttention } from "@/lib/pending-attention"
import { lastMessageSummary } from "@/lib/chat/pure-helpers"
export { lastTurnSignal } from "@/lib/chat/pure-helpers"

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

export const jobSignals = {
  queued: ["idle", "Queued"],
  running: ["working", "Running"],
  waiting: ["approval", "Needs you"],
  cancelling: ["working", "Stopping"],
  completed: ["done", "Done"],
  failed: ["error", "Failed"],
  cancelled: ["paused", "Cancelled"],
  interrupted: ["paused", "Interrupted"],
} as const satisfies Record<OrchestratorJob["status"], [CompactStatus, string]>

/** Worker metadata arrives before the first message and remains available
 * when the transcript isn't loaded. Newer manual turns own their status. */
export function workerSignal(
  job: OrchestratorJob | undefined,
  thread: ChatThread | undefined,
  signal: CompactStatus,
  question: boolean
) {
  const chatContinued = Boolean(
    job?.finishedAt &&
    (signal === "working" ||
      Date.parse(
        thread?.messages.at(-1)?.createdAt ||
          thread?.lastMessage?.createdAt ||
          ""
      ) > Date.parse(job.finishedAt))
  )
  const indicator =
    job &&
    !chatContinued &&
    signal !== "limited" &&
    signal !== "approval" &&
    !question
      ? jobSignals[job.status]
      : null
  return { chatContinued, indicator }
}

type Signal = Pick<ThreadActivity, "kind" | "createdAt">

function newer(a?: string | null, b?: string | null) {
  return !!a && !!b && Date.parse(a) > Date.parse(b)
}

export function compactStatus({
  thread,
  signal,
  attention,
  running,
  limited,
  question,
}: {
  thread: Pick<
    ChatThread,
    "messages" | "lastMessage" | "lastTurn" | "session" | "autonomy"
  >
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
  if (running || thread.autonomy?.status === "working") return "working"
  const { session } = thread
  const last = lastMessageSummary(thread)
  const turn =
    !signal || newer(thread.lastTurn?.createdAt, signal.createdAt)
      ? thread.lastTurn
      : signal
  const latest = newer(last?.createdAt, turn?.createdAt) ? undefined : turn
  const currentSession =
    !newer(last?.createdAt, session?.updatedAt) &&
    !newer(latest?.createdAt, session?.updatedAt)
  // Restart recovery clears the active turn but keeps a diagnostic on stopped
  // sessions. Only a current failure (or a legacy status-less error) needs action.
  if (
    currentSession &&
    (session?.status === "error" || session?.status === "failed")
  )
    return "error"
  // The initiating user message can be persisted after the provider starts.
  // Only a newer terminal event can retire an active session in that case.
  if (
    (session?.status === "running" ||
      (session?.activeTurnId &&
        (!session.status ||
          session.status === "ready" ||
          session.status === "starting"))) &&
    (!latest || currentSession || latest.kind === "turn.started")
  )
    return "working"
  if (latest?.kind === "runtime.error") return "error"
  // An explicit interruption settles the dispatch as failed. A restart can
  // also mark a send uncertain. Neither is evidence of a provider failure.
  if (
    latest?.kind === "turn.aborted" ||
    (session?.status === "interrupted" && currentSession)
  )
    return "paused"
  if (
    latest?.kind !== "turn.completed" ||
    !newer(latest.createdAt, last?.createdAt)
  ) {
    if (last?.dispatchStatus === "failed") return "error"
    if (last?.dispatchStatus === "uncertain") return "paused"
    if (last?.dispatchStatus === "reverted") return "idle"
  }
  if (thread.autonomy?.status === "paused") return "paused"
  if (latest?.kind === "turn.started") return "idle"
  if (
    latest?.kind === "turn.completed" ||
    last?.role === "assistant" ||
    thread.autonomy?.status === "completed" ||
    (session?.status === "completed" && currentSession)
  )
    return "done"
  if (!session?.status && session?.lastError && currentSession) return "error"
  return "idle"
}
