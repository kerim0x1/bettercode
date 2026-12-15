import { useEffect, useRef, useState } from "react"
import type { OrchestratorJob, OrchestratorSession } from "@betterc0de/schema"
import {
  UsersIcon,
  ArrowUpRightIcon,
  Loader2Icon,
  CheckIcon,
  CircleAlertIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { ProviderIcon } from "@/components/provider-icon"
import { builtinProviders } from "@/lib/builtin-providers"
import { formatDuration } from "@/lib/format-duration"
import { getModelInfo } from "@/lib/get-model-info"
import { isLiveJob, workerRows } from "@/lib/worker-chats"
import { cn } from "@/lib/utils"
import { publishTeam } from "@/preview/live-orchestration"
import { LiveElapsedTime } from "./live-elapsed-time"
import { OrchestratorContext } from "./orchestrator-context"
import { useProviders } from "@/hooks/use-providers"
import { useChatStore } from "@/lib/chat-store"
import { HttpError } from "@/lib/errors"
import {
  restoreOrchestrationSelection,
  syncWorkerChats,
  openOrchestratorChat,
  teamModelChoices,
  teamModelKey,
} from "@/lib/orchestrator"
import {
  getOrchestratorStatus,
  stopOrchestrator,
} from "@/services/backend/orchestratorApi"

const JOB_LABELS = {
  queued: "Queued",
  running: "Working",
  waiting: "Needs your input",
  cancelling: "Stopping",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
  interrupted: "Interrupted",
} satisfies Record<OrchestratorJob["status"], string>

const NEGATIVE_STATUS_CACHE_TTL_MS = 60_000
const IDLE_PROBE_DELAY_MS = 250
const negativeStatusCheckedAt = new Map<string, number>()

/** Poll only while this team is visible. Worker output stays in worker chats/MCP results. */
export function OrchestratorTeamStatus({ threadId }: { threadId: string }) {
  const parentThreadId = useChatStore(
    (state) =>
      state.threads.find((candidate) => candidate.id === threadId)
        ?.parentThreadId ?? null
  )
  const [snapshot, setSnapshot] = useState<OrchestratorSession | null>(null)
  const [snapshotThreadId, setSnapshotThreadId] = useState(threadId)
  if (snapshotThreadId !== threadId) {
    setSnapshotThreadId(threadId)
    setSnapshot(null)
  }
  const isWorker =
    snapshot?.jobs.some((job) => job.threadId === threadId) === true
  const rootId = isWorker ? snapshot.threadId : threadId
  const wantsOrchestration = useChatStore(
    (state) =>
      state.settingsByThread[rootId]?.orchestration?.enabled === true ||
      state.streamingByThread[rootId]?.orchestrationPrompt === true
  )
  const isKnownOrchestrationWorker = useChatStore(
    (state) => state.settingsByThread[threadId]?.orchestrationWorker === true
  )
  // Streaming only matters while orchestration is on: it keeps the team
  // status fresh during a turn. Without it, a start/stop must not refetch.
  const pollWhileStreaming = useChatStore(
    (state) =>
      wantsOrchestration &&
      state.streamingByThread[rootId]?.isStreaming === true
  )
  const session = snapshot?.threadId === rootId ? snapshot : null
  const [error, setError] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const [reload, setReload] = useState(0)
  const revision = useRef(0)
  const mounted = useRef(false)
  useEffect(() => {
    setError(null)
    setStopping(false)
  }, [threadId])
  useEffect(() => {
    if (session) {
      restoreOrchestrationSelection(session)
      publishTeam(session)
    }
    if (
      isWorker &&
      !useChatStore.getState().settingsByThread[threadId]?.orchestrationWorker
    )
      useChatStore
        .getState()
        .setThreadSetting(threadId, "orchestrationWorker", true)
  }, [session, isWorker, threadId])

  useEffect(() => {
    mounted.current = true
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let pendingOnVisible = false

    const isHidden = () =>
      typeof document !== "undefined" && document.visibilityState === "hidden"

    const scheduleRefresh = (delayMs: number) => {
      if (controller.signal.aborted) return
      clearTimeout(timer)
      timer = undefined
      if (isHidden()) {
        pendingOnVisible = true
        return
      }
      pendingOnVisible = false
      timer = setTimeout(() => void refresh(), delayMs)
    }

    async function refresh() {
      const current = ++revision.current
      try {
        let next = await getOrchestratorStatus(rootId, controller.signal)
        if (!next && parentThreadId) {
          const parent = await getOrchestratorStatus(
            parentThreadId,
            controller.signal
          )
          if (parent?.jobs.some((job) => job.threadId === threadId))
            next = parent
        }
        if (controller.signal.aborted || current !== revision.current) return
        if (!next && !wantsOrchestration && !isKnownOrchestrationWorker) {
          negativeStatusCheckedAt.set(threadId, Date.now())
        } else if (next) {
          negativeStatusCheckedAt.delete(threadId)
        }
        setSnapshot(next)
        setError(null)
        if (
          pollWhileStreaming ||
          next?.status === "ready" ||
          next?.jobs.some(isLiveJob)
        )
          scheduleRefresh(
            pollWhileStreaming || next?.jobs.some(isLiveJob) ? 950 : 2500
          )
      } catch (failure) {
        if (failure instanceof HttpError && failure.status === 403) return
        if (!controller.signal.aborted && current === revision.current) {
          setError("Team status unavailable. Retrying…")
          scheduleRefresh(5000)
        }
      }
    }

    const onVisibility = () => {
      if (isHidden()) {
        if (timer !== undefined) {
          clearTimeout(timer)
          timer = undefined
          pendingOnVisible = true
        }
      } else if (pendingOnVisible && !controller.signal.aborted) {
        pendingOnVisible = false
        void refresh()
      }
    }

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility)
    }
    const eager =
      wantsOrchestration ||
      isKnownOrchestrationWorker ||
      pollWhileStreaming ||
      reload > 0
    // A turn can finish before the first status request resolves. Drop any
    // earlier miss now so that the final read still discovers the team.
    if (wantsOrchestration) negativeStatusCheckedAt.delete(threadId)
    const lastNegative = negativeStatusCheckedAt.get(threadId)
    const recentlyVerifiedEmpty =
      !eager &&
      lastNegative !== undefined &&
      Date.now() - lastNegative < NEGATIVE_STATUS_CACHE_TTL_MS
    if (!recentlyVerifiedEmpty) {
      if (eager) {
        void refresh()
      } else {
        // Defer background check for non-orchestrated chats so switching chats
        // never steals an HTTP/1.1 connection slot from transcript hydration.
        scheduleRefresh(IDLE_PROBE_DELAY_MS)
      }
    }
    return () => {
      mounted.current = false
      controller.abort()
      clearTimeout(timer)
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility)
      }
    }
  }, [
    rootId,
    reload,
    wantsOrchestration,
    isKnownOrchestrationWorker,
    pollWhileStreaming,
    parentThreadId,
    threadId,
  ])

  async function stop() {
    if (stopping || !session) return
    setStopping(true)
    ++revision.current
    try {
      const next = await stopOrchestrator(session.threadId)
      if (mounted.current) {
        setSnapshot(next)
        if (session.promptTaskCount === undefined)
          useChatStore
            .getState()
            .setThreadSetting(session.threadId, "orchestration", {
              enabled: false,
            })
        setError(null)
      }
    } catch {
      if (mounted.current)
        setError(
          "Could not stop every task. Retry or open the worker chat to stop it."
        )
    } finally {
      if (mounted.current) {
        setStopping(false)
        setReload((value) => value + 1)
      }
    }
  }

  // The provider catalog is only needed to label an existing team, so panes
  // without one never subscribe to it.
  if (!session) return null
  return (
    <OrchestratorTeamPanel
      session={session}
      threadId={threadId}
      rootId={rootId}
      stopping={stopping}
      error={error}
      onStop={() => void stop()}
      onContextChange={() => setReload((value) => value + 1)}
    />
  )
}

function OrchestratorTeamPanel({
  session,
  threadId,
  rootId,
  stopping,
  error,
  onStop,
  onContextChange,
}: {
  session: OrchestratorSession
  threadId: string
  rootId: string
  stopping: boolean
  error: string | null
  onStop: () => void
  onContextChange: () => void
}) {
  const providers = useProviders(session.projectPath)
  useEffect(() => {
    syncWorkerChats(session, providers)
  }, [session, providers])
  const choices = teamModelChoices(providers)
  const main = choices.find(
    (choice) => teamModelKey(choice.value) === teamModelKey(session.team.main)
  )
  const { primary, earlier } = workerRows(session, threadId)
  const live = primary.filter(isLiveJob).length
  const promptTeam = session.promptTaskCount !== undefined
  const progress = promptTeam
    ? (["running", "queued", "waiting", "cancelling"] as const)
        .map((status) => {
          const count = primary.filter((job) => job.status === status).length
          return count ? `${count} ${status}` : null
        })
        .filter(Boolean)
        .join(" · ")
    : `${live} active`
  const mainProvider =
    main?.provider ??
    builtinProviders.find(
      (p) => p.providerKind === session.team.main.providerKind
    )
  const lead = (
    <>
      {mainProvider && (
        <ProviderIcon provider={mainProvider} className="size-3.5" />
      )}
      <span className="truncate">
        {main?.label ??
          getModelInfo(session.team.main.modelId)?.name ??
          session.team.main.modelId}
      </span>
    </>
  )
  const row = (job: OrchestratorJob) => {
    const member = session.team.members.find(
      (candidate) => candidate.id === job.memberId
    )
    const model =
      member &&
      choices.find(
        (choice) => teamModelKey(choice.value) === teamModelKey(member)
      )
    const provider =
      model?.provider ??
      builtinProviders.find((p) => p.providerKind === member?.providerKind)
    const name = job.name || member?.name || "Sub Agent"
    const modelLabel = promptTeam ? null : (model?.label ?? member?.name)
    const count = session.jobs.filter(
      (other) => other.threadId === job.threadId
    ).length
    const here = threadId === job.threadId
    const running = job.status === "running" || job.status === "cancelling"
    const blocked = ["failed", "waiting", "interrupted"].includes(job.status)
    const started = Date.parse(job.createdAt)
    const detail = job.error || job.role || job.task
    return (
      <button
        key={job.threadId}
        data-agent-job={job.status}
        type="button"
        aria-current={here ? "page" : undefined}
        onClick={() => openOrchestratorChat(session, providers, job.threadId)}
        className={cn(
          "group flex w-full items-center gap-2 rounded-lg px-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-current:bg-muted/60 motion-reduce:transition-none",
          promptTeam ? "py-1.5" : "py-2"
        )}
        title={job.error ?? job.task}
      >
        <span
          className={cn(
            "grid shrink-0 place-items-center",
            promptTeam
              ? "size-5"
              : "size-8 rounded-lg border border-border/50 bg-muted/50"
          )}
        >
          {provider ? (
            <ProviderIcon provider={provider} className="size-4" />
          ) : (
            <UsersIcon className="size-4" />
          )}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1",
            promptTeam && !job.error && "flex items-baseline gap-2"
          )}
        >
          <span className="flex min-w-0 items-center gap-2 text-xs">
            <span className="truncate font-semibold">{name}</span>
            {modelLabel && name.toLowerCase() !== modelLabel.toLowerCase() && (
              <span className="truncate text-muted-foreground">
                {modelLabel}
              </span>
            )}
            {count > 1 && (
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {count} tasks
              </span>
            )}
          </span>
          <span
            className={cn(
              "truncate text-muted-foreground",
              promptTeam && !job.error
                ? "hidden text-[11px] @[26rem]:block"
                : "mt-0.5 block text-xs"
            )}
          >
            {detail}
          </span>
        </span>
        {job.status !== "queued" && (
          <span className="hidden text-[11px] text-muted-foreground tabular-nums @[26rem]:block">
            {job.finishedAt ? (
              formatDuration(Math.max(0, Date.parse(job.finishedAt) - started))
            ) : (
              <LiveElapsedTime startedAt={started} />
            )}
          </span>
        )}
        <span
          className={`flex shrink-0 items-center gap-1 rounded-md bg-current/5 px-1.5 py-1 text-[11px] font-medium ${blocked ? "text-warning" : "text-muted-foreground"}`}
        >
          {running ? (
            <Loader2Icon className="size-3 motion-safe:animate-spin" />
          ) : job.status === "completed" ? (
            <CheckIcon className="size-3" />
          ) : blocked ? (
            <CircleAlertIcon className="size-3" />
          ) : null}
          {JOB_LABELS[job.status]}
        </span>
        {here ? (
          <span className="sr-only">Current chat</span>
        ) : (
          <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
        )}
      </button>
    )
  }
  return (
    <section
      aria-label="Sub Agents"
      data-turn-panel="agents"
      className="not-prose @container rounded-xl border border-border/60 bg-muted/10 text-sm"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
        <span
          role="heading"
          aria-level={3}
          className="flex items-center gap-2 text-[13px] font-semibold"
        >
          <UsersIcon className="size-4 text-muted-foreground" />
          Sub Agents
          <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
            {promptTeam
              ? `${session.currentTaskCount} of ${session.promptTaskCount} assigned`
              : primary.length}
          </span>
        </span>
        {live > 0 && (
          <span
            role="status"
            className="text-xs text-muted-foreground tabular-nums"
          >
            {progress}
          </span>
        )}
        <div className="ml-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          {threadId !== rootId ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => openOrchestratorChat(session, providers)}
            >
              Main chat <ArrowUpRightIcon className="size-3.5" />
            </Button>
          ) : (
            <span
              className="hidden min-w-0 items-center gap-1.5 @[26rem]:flex"
              title="Orchestrator"
            >
              {lead}
            </span>
          )}
          {session.status === "ready" || live > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              disabled={stopping}
              onClick={onStop}
              title="Stop orchestration and all active tasks"
            >
              {stopping ? "Stopping…" : live ? "Stop all" : "End session"}
            </Button>
          ) : (
            <span>Stopped</span>
          )}
        </div>
      </div>
      {primary.length ? (
        <div className="mx-1 mb-1 max-h-72 overflow-y-auto rounded-lg border border-border/50 bg-background/40">
          {primary.map(row)}
          {earlier.length > 0 && (
            <details className="border-t border-border/40">
              <summary className="cursor-pointer rounded-md px-3 py-2 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-ring">
                Earlier chats · {earlier.length}
              </summary>
              {earlier.map(row)}
            </details>
          )}
        </div>
      ) : (
        <p className="px-3 pb-3 text-xs text-muted-foreground">
          No tasks delegated yet.
        </p>
      )}
      <OrchestratorContext
        key={session.threadId}
        session={session}
        onChange={onContextChange}
      />
      {error && (
        <p role="alert" className="px-4 py-3 text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
