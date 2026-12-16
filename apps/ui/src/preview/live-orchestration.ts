import { useCallback, useEffect } from "react"
import { create } from "zustand"
import type { OrchestratorSession } from "@betterc0de/schema"
import { getOrchestratorStatus } from "@/services/backend/orchestratorApi"
import { isRemoteRuntime } from "@/services/backend/runtime"
import { useVisibilityInterval } from "@/hooks/use-visibility-interval"
import { jsonEqual } from "@/lib/shared-resource"
import { useChatStore } from "@/lib/chat-store"
import {
  isLiveJob,
  isPromptTeam,
  visibleTeam,
  workerChats,
} from "@/lib/worker-chats"

interface TeamStatus {
  session: OrchestratorSession | null
  loading: boolean
  error: string | null
}

const empty: TeamStatus = { session: null, loading: false, error: null }
export const useLiveTeams = create<{ teams: ReadonlyMap<string, TeamStatus> }>(
  () => ({ teams: new Map() })
)
const observers = new Map<string, number>()
const pending = new Map<string, AbortController>()
const checked = new Map<string, number>()

function update(id: string, value: TeamStatus) {
  if (jsonEqual(useLiveTeams.getState().teams.get(id), value)) return
  const teams = new Map(useLiveTeams.getState().teams)
  teams.delete(id)
  teams.set(id, value)
  // Keep recently folded branches, including worker chats created since
  // startup. Bound the cache to the backend's team history.
  for (const key of teams.keys()) {
    if (teams.size <= 24) break
    if (!observers.has(key)) {
      teams.delete(key)
      checked.delete(key)
    }
  }
  useLiveTeams.setState({ teams })
}

/** Both the transcript and Fleet receive team snapshots. Publish the same
 * revision to all tabs, including worker chats discovered while unfocused. */
export function publishTeam(snapshot: OrchestratorSession) {
  const id = snapshot.threadId
  const session = visibleTeam(snapshot)
  const cached = useLiveTeams.getState().teams.get(id)
  const previous = cached?.session
  if (!session && !cached) return
  checked.set(id, Date.now())
  if (previous === session && !cached?.loading && !cached?.error) return
  update(id, { ...empty, session })
  if (!session) return
  const old = new Map(previous?.jobs.map((job) => [job.threadId, job]))
  const state = useChatStore.getState()
  for (const job of workerChats(session)) {
    const prior = old.get(job.threadId)
    if (!state.messagesLoadedByThread[job.threadId]) continue
    // Reconcile loaded pages at task boundaries. An inactive chat may have
    // missed the first deltas or the final message while it was off screen.
    if (
      !prior ||
      prior.id !== job.id ||
      (isLiveJob(prior) && !isLiveJob(job))
    ) {
      void state.hydrateThreadMessages(job.threadId, true)
      void state.hydrateThreadActivities(job.threadId, true)
    }
  }
}

async function load(id: string, force = false) {
  if (pending.has(id) || !observers.has(id)) return
  const cached = useLiveTeams.getState().teams.get(id)
  if (cached && !force && Date.now() - (checked.get(id) ?? -Infinity) < 1500)
    return
  const controller = new AbortController()
  pending.set(id, controller)
  checked.set(id, Date.now())
  const previous = cached ?? empty
  if (!cached || previous.error) update(id, { ...previous, loading: true })
  try {
    const session = await getOrchestratorStatus(id, controller.signal)
    if (
      controller.signal.aborted ||
      useLiveTeams.getState().teams.get(id)?.session !== previous.session
    )
      return
    if (session) publishTeam(session)
    else update(id, { ...empty, session })
  } catch {
    if (!controller.signal.aborted)
      update(id, {
        ...previous,
        loading: false,
        error: "Team status unavailable.",
      })
  } finally {
    if (pending.get(id) === controller) pending.delete(id)
  }
}

function observe(id: string) {
  observers.set(id, (observers.get(id) ?? 0) + 1)
  return () => {
    const count = (observers.get(id) ?? 1) - 1
    if (count) observers.set(id, count)
    else {
      observers.delete(id)
      const request = pending.get(id)
      if (request) {
        request.abort()
        pending.delete(id)
        checked.delete(id)
        const current = useLiveTeams.getState().teams.get(id)
        if (current?.loading) update(id, { ...current, loading: false })
      }
    }
  }
}

/** Multiple running teams can delegate while another chat has focus.
 * Subscribe to just those roots, independently of the visible selection. */
export function useBackgroundTeams(ids: string[]) {
  const key = JSON.stringify(isRemoteRuntime() ? [] : [...ids].sort())
  useEffect(() => {
    const roots: string[] = JSON.parse(key)
    const release = roots.map(observe)
    if (document.visibilityState === "visible")
      for (const id of roots) void load(id)
    return () => release.forEach((dispose) => dispose())
  }, [key])
  useVisibilityInterval(
    () => {
      for (const id of ids) void load(id)
    },
    2500,
    { enabled: !isRemoteRuntime() && ids.length > 0, runOnVisible: true }
  )
}

/** The sidebar, Fleet and workspace panel can watch the same lead. Only
 * poll while work is in flight, and never query the desktop-only route in
 * a paired browser. This endpoint returns metadata, not worker transcripts. */
export function useLiveOrchestration(
  rootThreadId: string | null,
  active = false,
  promptThreadId?: string | null
) {
  // The transcript discovers one-turn teams on reload. Keep their workers
  // visible in other panels without persisting the temporary model selection.
  const promptTeam = useLiveTeams((state) => {
    const session = promptThreadId && state.teams.get(promptThreadId)?.session
    return session && isPromptTeam(session) ? promptThreadId : null
  })
  const id = isRemoteRuntime() ? null : (rootThreadId ?? promptTeam)
  const status = useLiveTeams((state) => (id && state.teams.get(id)) || empty)
  const refresh = useCallback(() => {
    if (id) void load(id, true)
  }, [id])
  useEffect(() => (id ? observe(id) : undefined), [id])
  const polling =
    active ||
    status.session?.jobs.some((job) =>
      ["queued", "running", "waiting", "cancelling"].includes(job.status)
    )
  useEffect(() => {
    if (id && document.visibilityState === "visible") void load(id)
  }, [id, active])
  useVisibilityInterval(
    () => {
      if (id) void load(id)
    },
    2500,
    { enabled: !!id && !!polling, runOnVisible: true }
  )
  return { ...status, refresh }
}
