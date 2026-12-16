import type {
  ChatThread,
  OrchestratorJob,
  OrchestratorSession,
} from "@betterc0de/schema"

export const workerPrefix = /^\[(?:Sub )?Agent\]\s+/

/**
 * Identify an orchestration worker chat even before `localStorage` thread
 * settings are populated (e.g., right after reload or on another device).
 */
export function isWorkerThread(
  thread:
    | (Pick<ChatThread, "parentThreadId"> & { title?: string | null })
    | null
    | undefined,
  settings: { orchestrationWorker?: boolean } | null | undefined
): boolean {
  if (settings?.orchestrationWorker === true) return true
  return Boolean(
    thread?.parentThreadId && workerPrefix.test(thread.title ?? "")
  )
}

export function isLiveJob(job: OrchestratorJob) {
  return ["queued", "running", "waiting", "cancelling"].includes(job.status)
}

/** A turn can offer delegation tools without creating a team. Older numbered
 * requests may only carry the task count. Neither is a saved model selection. */
export function isPromptTeam(session: OrchestratorSession) {
  return (
    session.promptMessageId !== undefined ||
    session.promptTaskCount !== undefined
  )
}

export function visibleTeam(session: OrchestratorSession) {
  return isPromptTeam(session) && !session.jobs.length ? null : session
}

/** A follow-up with no assignments must not move the panel away from the
 * message that actually started the latest job. */
export function teamAnchorId(session?: OrchestratorSession | null) {
  if (!session?.jobs.length) return undefined
  return (
    session.jobs.at(-1)?.promptMessageId ??
    (session.promptTaskCount || session.currentTaskCount
      ? session.promptMessageId
      : undefined)
  )
}

/** The ledger is in dispatch order. Completion timestamps can be out of order. */
export function workerChats(session: OrchestratorSession) {
  const latest = new Map<string, OrchestratorJob>()
  for (const job of session.jobs) latest.set(job.threadId, job)
  // A long queue must never push a working agent or an approval out of view.
  if (isPromptTeam(session)) {
    const rank = (job: OrchestratorJob) =>
      !isLiveJob(job) ? 2 : job.status === "queued" ? 1 : 0
    return [...latest.values()].sort(
      (a, b) =>
        rank(a) - rank(b) ||
        // Keep active workers and legacy batches in dispatch order. Show
        // recent results above the completed workers of previous turns.
        (!session.promptTaskCount && !isLiveJob(a)
          ? Date.parse(b.createdAt) - Date.parse(a.createdAt)
          : 0)
    )
  }
  return [...latest.values()].sort(
    (a, b) =>
      Number(isLiveJob(b)) - Number(isLiveJob(a)) ||
      Date.parse(b.createdAt) - Date.parse(a.createdAt)
  )
}

/** Keep old independent chats navigable without piling up identical cards.
 * Never tuck a running worker or the currently open chat into history. */
export function workerRows(session: OrchestratorSession, active: string) {
  const seen = new Set<string>()
  const primary: OrchestratorJob[] = []
  const earlier: OrchestratorJob[] = []
  for (const job of workerChats(session)) {
    const key = JSON.stringify([job.memberId, job.name.trim().toLowerCase()])
    const historical =
      seen.has(key) && !isLiveJob(job) && job.threadId !== active
    if (historical) earlier.push(job)
    else primary.push(job)
    seen.add(key)
  }
  return { primary, earlier }
}
