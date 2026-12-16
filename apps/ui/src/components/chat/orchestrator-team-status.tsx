import { useEffect, useRef, useState } from "react"
import type {
  OrchestratorJob,
  OrchestratorMainModel,
  OrchestratorSession,
} from "@betterc0de/schema"
import { HugeiconsIcon } from "@hugeicons/react"
import { MoleculesIcon } from "@hugeicons/core-free-icons"
import {
  UsersIcon,
  ArrowUpRightIcon,
  Loader2Icon,
  CircleCheckIcon,
  CircleAlertIcon,
  CircleXIcon,
  CircleMinusIcon,
  ClockIcon,
  SquareIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { ProviderIcon } from "@/components/provider-icon"
import { builtinProviders } from "@/lib/builtin-providers"
import { formatDuration } from "@/lib/format-duration"
import { getModelInfo } from "@/lib/get-model-info"
import { modelIconProvider } from "@/lib/model-vendor-logo"
import {
  isLiveJob,
  isPromptTeam,
  visibleTeam,
  workerRows,
} from "@/lib/worker-chats"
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

const JOB_STATUS = {
  queued: { label: "Queued", icon: ClockIcon, tone: "text-muted-foreground" },
  running: { label: "Working", icon: Loader2Icon, tone: "text-warning" },
  waiting: {
    label: "Needs your input",
    icon: CircleAlertIcon,
    tone: "text-warning",
  },
  cancelling: {
    label: "Stopping",
    icon: Loader2Icon,
    tone: "text-muted-foreground",
  },
  completed: {
    label: "Completed",
    icon: CircleCheckIcon,
    tone: "text-success",
  },
  failed: { label: "Failed", icon: CircleXIcon, tone: "text-destructive" },
  cancelled: {
    label: "Cancelled",
    icon: CircleMinusIcon,
    tone: "text-muted-foreground",
  },
  interrupted: {
    label: "Interrupted",
    icon: CircleAlertIcon,
    tone: "text-warning",
  },
} satisfies Record<
  OrchestratorJob["status"],
  { label: string; icon: typeof ClockIcon; tone: string }
>

function JobDuration({ job }: { job: OrchestratorJob }) {
  const start = Date.parse(job.createdAt)
  if (job.status === "queued" || !Number.isFinite(start)) return null
  if (job.finishedAt) {
    const elapsed = Date.parse(job.finishedAt) - start
    return elapsed >= 0 ? formatDuration(elapsed) : null
  }
  // Historical records without a finish timestamp are not live clocks.
  return isLiveJob(job) ? <LiveElapsedTime startedAt={start} /> : null
}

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
          (next?.status === "ready" && !isPromptTeam(next)) ||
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
        if (!isPromptTeam(session))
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
  if (!session || !visibleTeam(session)) return null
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
  const choices = new Map(
    teamModelChoices(providers).map((choice) => [
      teamModelKey(choice.value),
      choice,
    ])
  )
  function modelInfo(model: OrchestratorMainModel, savedLabel?: string) {
    const choice = choices.get(teamModelKey(model))
    const provider =
      choice?.provider ??
      builtinProviders.find((p) => p.providerKind === model.providerKind)
    const label =
      choice?.label ||
      savedLabel ||
      getModelInfo(model.modelId)?.name ||
      model.modelId
    return {
      label,
      icon:
        provider &&
        modelIconProvider(provider, { id: model.modelId, name: label }),
    }
  }
  const main = modelInfo(session.team.main)
  const taskCounts = new Map<string, number>()
  for (const { threadId: id } of session.jobs)
    taskCounts.set(id, (taskCounts.get(id) ?? 0) + 1)
  const { primary, earlier } = workerRows(session, threadId)
  const live = primary.filter(isLiveJob).length
  const promptTeam = isPromptTeam(session)
  const progress = promptTeam
    ? (["running", "queued", "waiting", "cancelling"] as const)
        .map((status) => {
          const count = primary.filter((job) => job.status === status).length
          return count ? `${count} ${status}` : null
        })
        .filter(Boolean)
        .join(" · ")
    : `${live} active`
  const row = (job: OrchestratorJob) => {
    const member = session.team.members.find(
      (candidate) => candidate.id === job.memberId
    )
    const model =
      member &&
      modelInfo(member, session.mode === "chat" ? member.name : undefined)
    const name = job.name || member?.name || "Sub Agent"
    const modelLabel =
      !session.promptTaskCount &&
      model?.label.toLowerCase() !== name.toLowerCase()
        ? model?.label
        : null
    const count = taskCounts.get(job.threadId) ?? 0
    const here = threadId === job.threadId
    const { label, icon: StatusIcon, tone } = JOB_STATUS[job.status]
    const detail = job.error || job.role || job.task
    return (
      <button
        key={job.threadId}
        data-agent-job={job.status}
        type="button"
        aria-current={here ? "page" : undefined}
        onClick={() => openOrchestratorChat(session, providers, job.threadId)}
        className="group grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-2.5 border-b border-border/55 px-3 py-2 text-left transition-colors last:border-b-0 hover:bg-accent/65 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground motion-reduce:transition-none @[20rem]:flex"
        title={[name, modelLabel, job.error || job.task || detail]
          .filter(Boolean)
          .join(" · ")}
      >
        <span
          aria-hidden="true"
          className="grid size-7 shrink-0 place-items-center rounded-lg border border-border/80 bg-card text-card-foreground"
        >
          {model?.icon ? (
            <ProviderIcon provider={model.icon} className="size-4" />
          ) : (
            <UsersIcon className="size-4" />
          )}
        </span>
        <span className="grid min-w-0 flex-1 items-center gap-x-3 gap-y-0.5 @[36rem]:grid-cols-[clamp(7rem,21cqw,12rem)_minmax(0,1fr)]">
          <span className="flex min-w-0 items-baseline gap-x-1.5 text-xs leading-4 @max-[22rem]:flex-col @[36rem]:flex-col">
            <span className="sr-only">
              {here ? "Current chat" : "Open chat"}
            </span>
            <span className="max-w-full truncate text-[13px] font-semibold">
              {name}
            </span>
            {modelLabel && (
              <span className="max-w-full truncate text-[11px] text-muted-foreground">
                {modelLabel}
              </span>
            )}
          </span>
          <span className="flex min-w-0 items-baseline gap-1.5 text-xs text-muted-foreground">
            {count > 1 && (
              <span className="shrink-0 text-[11px] tabular-nums">
                {count} tasks ·
              </span>
            )}
            <span className={cn("truncate", job.error && "text-destructive")}>
              {detail}
            </span>
          </span>
        </span>
        <span className="col-start-2 flex shrink-0 flex-wrap items-center gap-x-3 text-[11px] leading-4 @[20rem]:flex-col @[20rem]:items-end @[36rem]:flex-row-reverse @[36rem]:items-center">
          <span className="flex items-center justify-end gap-1.5 font-medium @[36rem]:min-w-24">
            <StatusIcon
              aria-hidden="true"
              className={cn(
                "size-3.5",
                tone,
                StatusIcon === Loader2Icon && "motion-safe:animate-spin"
              )}
            />
            {label}
          </span>
          <span className="text-muted-foreground tabular-nums">
            <JobDuration job={job} />
          </span>
        </span>
        <ArrowUpRightIcon
          aria-hidden="true"
          className={cn(
            "hidden size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground group-focus-visible:text-foreground @[22rem]:block",
            here && "invisible"
          )}
        />
      </button>
    )
  }
  return (
    <section
      aria-label="Sub Agents"
      data-turn-panel="agents"
      className="not-prose @container rounded-xl border border-border/60 bg-muted/10 text-sm"
    >
      <div className="flex min-h-10 flex-wrap items-center justify-end gap-x-2 gap-y-1.5 px-3 py-1.5">
        <div className="mr-auto flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span
            role="heading"
            aria-level={3}
            className="flex items-center gap-2 text-[13px] font-semibold"
          >
            <HugeiconsIcon
              icon={MoleculesIcon}
              strokeWidth={2}
              className="size-4"
              aria-hidden="true"
            />
            Sub Agents
            <span className="rounded-md bg-foreground/5 px-1.5 text-[11px] leading-5 font-medium text-muted-foreground tabular-nums">
              {session.promptTaskCount !== undefined
                ? `${session.currentTaskCount} of ${session.promptTaskCount} assigned`
                : primary.length}
            </span>
          </span>
          {threadId === rootId && (
            <span
              className="ml-1 hidden max-w-48 min-w-0 items-center gap-1.5 border-l border-border pl-3 text-xs text-muted-foreground not-last:mr-1 not-last:border-r not-last:pr-3 @[42rem]:flex"
              title={`Main agent · ${main.label}`}
            >
              <span className="sr-only">Main agent</span>
              {main.icon && (
                <ProviderIcon
                  provider={main.icon}
                  className="size-3.5 shrink-0"
                />
              )}
              <span className="truncate">{main.label}</span>
            </span>
          )}
          {live > 0 && (
            <span
              role="status"
              className="text-[11px] text-muted-foreground tabular-nums"
            >
              {progress}
            </span>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground empty:hidden">
          {threadId !== rootId && (
            <Button
              size="xs"
              variant="ghost"
              className="rounded-md px-1.5"
              title="Main chat"
              onClick={() => openOrchestratorChat(session, providers)}
            >
              <span className="@max-[20rem]:sr-only">Main chat</span>
              <ArrowUpRightIcon className="size-3.5" />
            </Button>
          )}
          {live > 0 || (!promptTeam && session.status === "ready") ? (
            <Button
              size="xs"
              variant="ghost"
              className="gap-1.5 rounded-md px-1.5 hover:text-destructive"
              disabled={stopping}
              onClick={onStop}
              title="Stop orchestration and all active tasks"
            >
              <SquareIcon
                className="size-2.5 fill-current"
                aria-hidden="true"
              />
              {stopping ? "Stopping…" : live ? "Stop all" : "End session"}
            </Button>
          ) : !promptTeam ? (
            <span>Stopped</span>
          ) : null}
        </div>
        <OrchestratorContext
          key={session.threadId}
          session={session}
          onChange={onContextChange}
        />
      </div>
      {primary.length ? (
        <div className="mx-1 mb-1 max-h-72 overflow-y-auto rounded-lg border border-border/60 bg-background/65">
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
      {error && (
        <p role="alert" className="px-4 py-3 text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
