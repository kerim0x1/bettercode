import type { OrchestratorJob, OrchestratorSession } from "@betterc0de/schema"

export const workerPrefix = /^\[(?:Sub )?Agent\]\s+/

export function isLiveJob(job: OrchestratorJob) {
  return ["queued", "running", "waiting", "cancelling"].includes(job.status)
}

/** The ledger is in dispatch order. Completion timestamps can be out of order. */
export function workerChats(session: OrchestratorSession) {
  const latest = new Map<string, OrchestratorJob>()
  for (const job of session.jobs) latest.set(job.threadId, job)
  // Keep the numbered batch in dispatch order within each state. A long
  // queue must never push a working agent or an approval out of view.
  if (session.promptTaskCount) {
    const rank = (job: OrchestratorJob) =>
      !isLiveJob(job) ? 2 : job.status === "queued" ? 1 : 0
    return [...latest.values()].sort((a, b) => rank(a) - rank(b))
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
