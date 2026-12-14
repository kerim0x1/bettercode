import { lazy, Suspense, useMemo, useState } from "react"
import { useShallow } from "zustand/react/shallow"
import {
  Activity,
  ArrowUpRight,
  Brain,
  Check,
  ChevronRight,
  Clock3,
  Layers,
  ListChecks,
  RotateCw,
  ShieldCheck,
  TriangleAlert,
  Workflow,
  Wrench,
} from "lucide-react"
import type {
  ChatThread,
  OrchestratorSession,
  ThreadActivity,
} from "@betterc0de/schema"
import { compareActivities } from "@betterc0de/schema/activity-tools"
import { WorkspaceSources } from "@/components/layout/workspace-overview-card"
import { Button } from "@/components/ui/button"
import { useProviders } from "@/hooks/use-providers"
import { useVisibilityInterval } from "@/hooks/use-visibility-interval"
import { useThreadAttention } from "@/lib/attention-store"
import { useThreadLimitLabel } from "@/lib/chat-resume-store"
import {
  getThreadStream,
  useChatStore,
  useThreadActivities,
  useThreadById,
} from "@/lib/chat-store"
import { openChatFromList } from "@/lib/chat-list-nav"
import { lastRecordedModelId } from "@/lib/chat/pure-helpers"
import {
  formatContextTokens,
  latestContextActivity,
  readContextUsage,
} from "@/lib/context-usage"
import { formatDuration } from "@/lib/format-duration"
import { getModelInfo } from "@/lib/get-model-info"
import { adoptOrchestratorChat } from "@/lib/orchestrator"
import { workerChats, workerPrefix } from "@/lib/worker-chats"
import type { WorkspaceTab } from "@/lib/preferences-store"
import { useSettingsStore } from "@/lib/settings-store"
import { toast } from "@/lib/toast"
import { compactStatus, lastTurnSignal, statusLabels } from "./compact-status"
import { closeLivePage, openLivePage } from "./live-navigation"
import { useLiveOrchestration } from "./live-orchestration"
import {
  WorkspaceChanges,
  type WorkspaceFileActions,
} from "./live-workspace-changes"
import { WorkspaceFolder } from "./live-workspace-folder"
import { workspaceTurn } from "./live-workspace-run"
import { DotMark } from "./marks"

const ToolCallGroup = lazy(() =>
  import("@/components/chat/tool-call-group").then((module) => ({
    default: module.ToolCallGroup,
  }))
)

type OverviewProps = Omit<WorkspaceFileActions, "projectPath"> & {
  tab: WorkspaceTab
  threadId: string
  projectPath: string | null
  setWorkspaceTab: (tab: WorkspaceTab) => void
  emptyFolder: React.ReactNode
}

const activityIcons = {
  tool: Wrench,
  info: Activity,
  approval: ShieldCheck,
  error: TriangleAlert,
  thinking: Brain,
}

const teamPermissionLabels: Record<
  NonNullable<OrchestratorSession["permissionLevel"]>,
  string
> = {
  "read-only": "Read only",
  "ask-on-edit": "Ask before editing",
  bypass: "Full access",
}

function ActivityItem({ event }: { event: ThreadActivity }) {
  const Icon = activityIcons[event.tone] ?? Activity
  const label = event.kind
    .replace(/^turn\.proposed\.completed$/, "Plan proposed")
    .replace(/^turn\.proposed\./, "plan.")
    .replace(/[._-]+/g, " ")
    .replace(/^./, (c) => c.toUpperCase())
  const time = new Date(event.createdAt)
  return (
    <li data-tone={event.tone}>
      <span aria-hidden="true">
        <Icon />
      </span>
      <div>
        <strong>{event.summary || label}</strong>
        {event.summary && event.summary !== label && (
          <small title={event.kind}>{label}</small>
        )}
      </div>
      <time dateTime={event.createdAt} title={time.toLocaleString()}>
        {time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
      </time>
    </li>
  )
}

function ActivityLog({
  events,
  compact,
  open,
}: {
  events: ThreadActivity[]
  compact: boolean
  open: () => void
}) {
  const [limit, setLimit] = useState(50)
  const [filter, setFilter] = useState("all")
  const visible = useMemo(
    () =>
      events
        .filter(
          (event) =>
            event.kind !== "context-window.updated" &&
            event.kind !== "tool.updated" &&
            (compact || filter === "all" || event.tone === filter)
        )
        .sort(compareActivities)
        .reverse(),
    [events, filter, compact]
  )
  return (
    <>
      <div className="desk-heading">
        <h3>{compact ? "Recent activity" : "Activity"}</h3>
        {compact && (
          <Button variant="ghost" size="xs" onClick={open}>
            View all <ArrowUpRight />
          </Button>
        )}
      </div>
      {!compact && (
        <div
          role="group"
          aria-label="Filter activity"
          className="activity-filters"
        >
          {(["all", "tool", "approval", "error"] as const).map((tone) => (
            <Button
              key={tone}
              size="xs"
              variant="ghost"
              aria-pressed={tone === filter}
              onClick={() => setFilter(tone)}
            >
              {
                {
                  all: "All",
                  tool: "Tools",
                  approval: "Approvals",
                  error: "Errors",
                }[tone]
              }
            </Button>
          ))}
        </div>
      )}
      <ol className="live-activity">
        {visible.slice(0, compact ? 3 : limit).map((event) => (
          <ActivityItem key={event.id} event={event} />
        ))}
      </ol>
      {!visible.length && (
        <p className="text-xs text-muted-foreground" role="status">
          {compact || filter === "all"
            ? "No recorded activity yet."
            : "No matching activity."}
        </p>
      )}
      {!compact && visible.length > limit && (
        <Button
          className="mt-2"
          size="xs"
          variant="outline"
          onClick={() => setLimit(limit + 50)}
        >
          Show earlier activity
        </Button>
      )}
    </>
  )
}

interface Lane {
  id: string
  title: string
  detail: string
  time: number | null
  start: number | null
  tokens?: number
}

function AgentChart({
  rows,
  onSelect,
}: {
  rows: Lane[]
  onSelect: (id: string) => void
}) {
  const [tokens, setTokens] = useState(false)
  const value = (row: Lane) => (tokens ? row.tokens : row.time)
  // Sessions may retain work from earlier turns. Only show relative start
  // times when all of the jobs overlap the current turn.
  const start = rows[0]?.start
  const duration = rows[0]?.time
  const timeline =
    !tokens &&
    start != null &&
    duration != null &&
    rows.length > 1 &&
    rows.every(
      (row) =>
        row.start != null &&
        row.time != null &&
        row.start >= start &&
        row.start < start + duration
    )
  const offset = (row: Lane) =>
    timeline && row.start != null ? row.start - start : 0
  const max = Math.max(0, ...rows.map((row) => offset(row) + (value(row) ?? 0)))
  const format = (count: number) =>
    tokens ? formatContextTokens(count) : formatDuration(count)
  return (
    <div className="run-chart">
      <div className="run-chart-title">
        <span>
          {tokens
            ? "Context tokens"
            : timeline
              ? "Run timeline"
              : "Run duration"}
        </span>
        <div role="group" aria-label="Agent metric">
          <button
            type="button"
            aria-pressed={!tokens}
            onClick={() => setTokens(false)}
          >
            Time
          </button>
          <button
            type="button"
            aria-pressed={tokens}
            onClick={() => setTokens(true)}
          >
            Tokens
          </button>
        </div>
      </div>
      <div className="run-lanes">
        {rows.map((row, i) => {
          const amount = value(row)
          const label = amount == null ? "—" : format(amount)
          const description =
            amount == null
              ? "Not reported"
              : tokens
                ? amount.toLocaleString() + " context tokens"
                : label
          return (
            <button
              type="button"
              key={row.id}
              data-worker={i % 3}
              aria-label={`${row.title} · ${row.detail} · ${description}`}
              title={`${row.title} · ${row.detail} · ${description}`}
              onClick={() => onSelect(row.id)}
            >
              <span className="run-role">
                <span>
                  <DotMark tone={[2, 0, 1][i % 3]} />
                </span>
                <span>
                  <span className="block truncate">{row.title}</span>
                  <small>{row.detail}</small>
                </span>
              </span>
              <span className="run-track" aria-hidden="true">
                {amount != null && amount > 0 && (
                  <span
                    style={{
                      left: (100 * offset(row)) / max + "%",
                      width: (100 * amount) / max + "%",
                    }}
                  >
                    <i>{amount >= max * 0.4 && <span>{label}</span>}</i>
                  </span>
                )}
              </span>
              <span className="run-value">{label}</span>
              <ChevronRight />
            </button>
          )
        })}
        {max > 0 && (
          <div className="run-ticks" aria-hidden="true">
            <div>
              {[0, 0.25, 0.5, 0.75, 1].map((share) => (
                <span key={share}>
                  {share === 0 ? "0" : format(max * share)}
                </span>
              ))}
            </div>
          </div>
        )}
        {tokens && rows.every((row) => row.tokens == null) && (
          <p className="px-1 pt-1 text-xs text-muted-foreground" role="status">
            No context usage reported.
          </p>
        )}
      </div>
    </div>
  )
}

function AgentSummary({
  thread,
  turn,
  status,
  model,
  session,
  context,
  openActivity,
  showFiles,
  cwd,
  expanded,
}: {
  thread: ChatThread
  turn: ReturnType<typeof workspaceTurn>
  status: string
  model?: string
  session: OrchestratorSession | null
  context?: number
  openActivity: () => void
  showFiles: () => void
  cwd: string | null
  expanded: boolean
}) {
  const providers = useProviders(thread.worktreePath || thread.projectPath)
  const jobs = session?.threadId === thread.id ? workerChats(session) : []
  const [now, setNow] = useState(() => Date.now())
  useVisibilityInterval(() => setNow(Date.now()), 1000, {
    enabled:
      !!turn.startedAt ||
      jobs.some((job) => job.status === "running" || job.status === "waiting"),
    runOnVisible: true,
  })
  const workerTokens = useChatStore(
    useShallow((state) =>
      jobs.map(
        (job) =>
          (
            readContextUsage(
              latestContextActivity(state.activitiesByThread[job.threadId])
                ?.payload
            ) ??
            readContextUsage(
              state.threads.find((t) => t.id === job.threadId)?.usage
            )
          )?.usedTokens
      )
    )
  )
  const open = (id: string) => {
    if (thread.id === id || !session) return openActivity()
    const workerId = id !== session.threadId ? id : undefined
    try {
      if (!useChatStore.getState().threads.some((t) => t.id === id))
        adoptOrchestratorChat(session, providers, workerId)
      const target = useChatStore.getState().threads.find((t) => t.id === id)
      closeLivePage()
      openChatFromList(id, target?.title)
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not open this agent."
      )
    }
  }
  const elapsed = turn.startedAt
    ? Math.max(0, now - turn.startedAt)
    : turn.durationMs
  const rows: Lane[] = [
    {
      id: thread.id,
      title: model || "Current chat",
      detail: "Latest turn",
      time: elapsed,
      start: turn.startedAt ?? turn.recordedStart,
      tokens: context,
    },
  ]
  jobs.forEach((job, i) => {
    const member = session?.team.members.find(
      (agent) => agent.id === job.memberId
    )
    const end = job.finishedAt
      ? Date.parse(job.finishedAt)
      : ["running", "waiting", "cancelling"].includes(job.status)
        ? now
        : NaN
    const start = Date.parse(job.createdAt)
    const duration = end - start
    rows.push({
      id: job.threadId,
      title: job.name || member?.name || "Sub Agent",
      detail: [job.status, job.task || member?.modelId]
        .filter(Boolean)
        .join(" · "),
      time: Number.isFinite(duration) && duration >= 0 ? duration : null,
      start: Number.isFinite(start) ? start : null,
      tokens: workerTokens[i],
    })
  })
  return (
    <>
      <section className="sample-agents">
        <div className="run-top">
          <span className="run-symbol">
            <Workflow />
          </span>
          <div>
            <strong title={thread.title}>{thread.title || "New chat"}</strong>
            <small>{model || thread.projectName}</small>
          </div>
          <span className="run-state" data-done={status === "Done"}>
            {status === "Done" && <Check />}
            {status}
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Show activity"
            title="Show activity"
            onClick={openActivity}
          >
            <Activity />
          </Button>
        </div>
        <div className="run-core">
          <div className="run-metrics">
            <div>
              <span>
                <Layers />
                Agents
              </span>
              <strong>{turn.hasTurn || jobs.length ? rows.length : "—"}</strong>
            </div>
            <div>
              <span>
                <Wrench />
                Tool calls
              </span>
              <strong>{turn.hasTurn ? turn.calls : "—"}</strong>
            </div>
            <div>
              <span>
                <Clock3 />
                Last turn
              </span>
              <strong>{elapsed == null ? "—" : formatDuration(elapsed)}</strong>
            </div>
          </div>
          {turn.hasTurn || jobs.length ? (
            <AgentChart
              rows={expanded ? rows : rows.slice(0, 4)}
              onSelect={open}
            />
          ) : (
            <p className="p-3 text-xs text-muted-foreground">
              Send a message to see agent activity.
            </p>
          )}
        </div>
      </section>
      {session && session.threadId !== thread.id && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => open(session.threadId)}
        >
          Open main chat <ArrowUpRight />
        </Button>
      )}
      {cwd && (
        <WorkspaceFolder
          key={thread.id + ":" + cwd}
          cwd={cwd}
          thread={thread}
          providers={providers}
          session={session}
          showFiles={showFiles}
        />
      )}
      {expanded && session && (
        <section className="workspace-delegates">
          {jobs.length > 0 && (
            <div className="desk-heading">
              <h3>
                Sub Agents <small>{jobs.length}</small>
              </h3>
            </div>
          )}
          {session.permissionLevel && (
            <p>
              Team permissions · {teamPermissionLabels[session.permissionLevel]}
            </p>
          )}
          {jobs.length === 0 && session.threadId === thread.id && (
            <p>No tasks delegated yet.</p>
          )}
          {jobs.map((job) => (
            <Button
              key={job.id}
              variant="ghost"
              size="sm"
              title={job.task}
              onClick={() => open(job.threadId)}
            >
              <span className="min-w-0 flex-1">
                <strong className="block truncate">
                  {job.name || job.task}
                </strong>
                {job.name && job.task && (
                  <small className="block truncate">{job.task}</small>
                )}
              </span>
              <span className="text-xs capitalize">{job.status}</span>
              <ArrowUpRight />
            </Button>
          ))}
        </section>
      )}
    </>
  )
}

export default function LiveWorkspaceOverview({
  threadId,
  tab,
  projectPath,
  review,
  openFile,
  setWorkspaceTab,
  emptyFolder,
}: OverviewProps) {
  const thread = useThreadById(threadId)
  const events = useThreadActivities(threadId)
  const attention = useThreadAttention(threadId)
  const limited = useThreadLimitLabel(threadId)
  const settings = useChatStore((state) => state.settingsByThread[threadId])
  const historyError = useChatStore(
    (state) => state.messageHydrationErrorsByThread[threadId]
  )
  const stream = useChatStore(
    useShallow((state) => {
      const live = getThreadStream(state, threadId)
      return {
        running: live.isStreaming || !!thread?.session?.activeTurnId,
        turnId: live.activeTurnId ?? thread?.session?.activeTurnId,
        startedAt: live.turnStartedAt,
        tools: live.streamingTools,
        model: live.streamingModelId,
        question: !!live.pendingQuestions.length,
      }
    })
  )
  const turn = useMemo(
    () => workspaceTurn(thread?.messages ?? [], events, stream),
    [thread?.messages, events, stream]
  )
  const worker =
    settings?.orchestrationWorker || (thread && workerPrefix.test(thread.title))
  const root =
    worker && thread?.parentThreadId ? thread.parentThreadId : threadId
  const showTeam =
    worker || settings?.orchestration?.enabled || tab === "agents"
  const team = useLiveOrchestration(
    showTeam && tab !== "activity" ? root : null,
    stream.running
  )
  const showGenericOutput = useSettingsStore(
    (state) => state.showGenericToolOutput
  )
  if (!thread)
    return (
      <p className="p-4 text-xs text-muted-foreground">
        Choose a chat to see activity.
      </p>
    )
  const signal = compactStatus({
    thread,
    signal: lastTurnSignal(events),
    attention,
    running: stream.running,
    limited: !!limited,
    question: stream.question,
  })
  const model =
    stream.model ||
    turn.modelId ||
    lastRecordedModelId(thread) ||
    settings?.selectedModel
  const context =
    readContextUsage(latestContextActivity(events)?.payload) ??
    readContextUsage(thread.usage)
  const compact = tab === "overview"
  const openActivity = () => setWorkspaceTab("activity")
  return (
    <div key={tab} className="inspect-panel h-full">
      {historyError && (
        <div className="mb-3 space-y-2 text-xs text-destructive" role="alert">
          <p className="break-words">Could not load messages. {historyError}</p>
          <Button
            variant="outline"
            size="xs"
            onClick={() =>
              void useChatStore.getState().hydrateThreadMessages(threadId, true)
            }
          >
            <RotateCw /> Retry
          </Button>
        </div>
      )}
      {tab !== "activity" && (!historyError || turn.hasTurn) && (
        <>
          <div className="desk-heading">
            <h3>Agent overview</h3>
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                compact ? setWorkspaceTab("agents") : openLivePage("agents")
              }
            >
              {compact ? "Agents" : "All agents"} <ArrowUpRight />
            </Button>
          </div>
          <AgentSummary
            thread={thread}
            turn={turn}
            status={
              signal === "idle" && (attention?.questions || stream.question)
                ? "Needs input"
                : statusLabels[signal]
            }
            model={getModelInfo(model)?.name ?? model}
            session={team.session}
            context={context?.usedTokens}
            openActivity={openActivity}
            cwd={projectPath}
            showFiles={() => setWorkspaceTab("files")}
            expanded={!compact}
          />
          {team.error && (
            <div
              className="mt-2 flex justify-between text-xs text-muted-foreground"
              role="status"
            >
              {team.error}{" "}
              <Button size="xs" variant="ghost" onClick={team.refresh}>
                <RotateCw />
                Retry
              </Button>
            </div>
          )}
        </>
      )}
      {compact &&
        (projectPath ? (
          <WorkspaceChanges
            projectPath={projectPath}
            review={review}
            openFile={openFile}
            setWorkspaceTab={setWorkspaceTab}
          />
        ) : (
          emptyFolder
        ))}
      {tab === "activity" && !!turn.tools.length && (
        <>
          <div className="desk-heading">
            <h3>{stream.running ? "Current turn" : "Last turn"}</h3>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setWorkspaceTab("plan")}
            >
              <ListChecks />
              Plan
            </Button>
          </div>
          <Suspense fallback={<p role="status">Loading tools…</p>}>
            <ToolCallGroup
              key={`${threadId}:${turn.turnId ?? turn.startedAt}`}
              className="workspace-turn-tools"
              tools={turn.tools}
              streaming={stream.running}
              showGenericOutput={showGenericOutput}
              workspaceRoot={projectPath}
            />
          </Suspense>
        </>
      )}
      {tab !== "agents" && (
        <ActivityLog events={events} compact={compact} open={openActivity} />
      )}
      {compact && (
        <WorkspaceSources
          threadId={threadId}
          projectPath={projectPath}
          openFile={openFile}
          setWorkspaceTab={setWorkspaceTab}
        />
      )}
    </div>
  )
}
