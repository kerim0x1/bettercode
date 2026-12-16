import { ArrowUpRight, ChevronRight } from "lucide-react"
import type { OrchestratorJob, OrchestratorSession } from "@betterc0de/schema"
import { ProviderIcon } from "@/components/provider-icon"
import { Button } from "@/components/ui/button"
import { formatDuration } from "@/lib/format-duration"
import type { NativeSubagent, NativeSubagentStep } from "@/lib/native-subagents"
import { isLiveJob, workerRows } from "@/lib/worker-chats"
import { compactModel } from "./compact-info"
import { jobSignals } from "./compact-status"
import type { LiveChat } from "./live-fleet-data"
import "./live-workspace-workers.css"

const permissions = {
  "read-only": "Read only",
  "ask-on-edit": "Ask before editing",
  bypass: "Full access",
}

function timing(job: OrchestratorJob, now: number, resumed?: LiveChat) {
  if (resumed) {
    const start = resumed.startedAt
    return start != null && Number.isFinite(start)
      ? { start, time: Math.max(0, now - start) }
      : { start: null, time: null }
  }
  const start = Date.parse(job.createdAt)
  const end = job.finishedAt
    ? Date.parse(job.finishedAt)
    : isLiveJob(job) && job.status !== "queued"
      ? now
      : Number.NaN
  const duration = end - start
  return {
    start: Number.isFinite(start) ? start : null,
    time: Number.isFinite(duration) && duration >= 0 ? duration : null,
  }
}

// Keep the same worker identity and order as the transcript. A repeated
// dispatch in one chat is history, while an older chat remains navigable.
export function workspaceWorkers(
  session: OrchestratorSession | null,
  chats: ReadonlyMap<string, LiveChat>,
  now: number,
  nativeSubagents: readonly NativeSubagent[] = [],
  fallbackProvider?: {
    readonly icon?: LiveChat["icon"]
    readonly providerKind?: string | null
  }
) {
  const groups = session
    ? workerRows(session, session.threadId)
    : { primary: [], earlier: [] }
  const history = new Map<string, OrchestratorJob[]>()
  for (const job of session?.jobs ?? []) {
    const jobs = history.get(job.threadId)
    if (jobs) jobs.push(job)
    else history.set(job.threadId, [job])
  }
  const describe = (job: OrchestratorJob) => {
    const member = session?.team.members.find(
      (item) => item.id === job.memberId
    )
    const chat = chats.get(job.threadId)
    const model = compactModel(member?.modelId, member?.providerKind)
    const title =
      job.name ||
      member?.name ||
      chat?.name ||
      (member?.modelId ? model.name : "Sub Agent")
    const [signal, status] = jobSignals[job.status]
    // A worker can be continued directly after its last assignment.
    // Keep that assignment in history once the live chat owns the row.
    const resumed =
      job.finishedAt && chat?.signal === "working" ? chat : undefined
    const prior = history.get(job.threadId) ?? []
    if (!resumed) prior.pop()
    return {
      id: job.threadId,
      prior: prior.reverse(),
      steps: [] as readonly NativeSubagentStep[],
      nativeSubagent: undefined as NativeSubagent | undefined,
      title,
      icon: chat?.icon ?? model.icon,
      model:
        session?.promptTaskCount && !resumed
          ? ""
          : chat?.model || (member?.modelId ? model.name : ""),
      detail: resumed
        ? resumed.work || "Continuing in chat"
        : job.error || job.task || job.role || member?.role || "",
      signal: chat?.signal ?? signal,
      status: chat?.status ?? status,
      tokens: chat?.usage?.usedTokens,
      ...timing(job, now, resumed),
    }
  }
  const primary = groups.primary.map(describe)
  const earlier = []
  for (const job of groups.earlier) {
    const row = describe(job)
    if (["working", "approval", "error", "limited"].includes(row.signal))
      primary.push(row)
    else earlier.push(row)
  }
  const sortedNative = [...nativeSubagents].sort(
    (a, b) =>
      Number(b.signal === "working") - Number(a.signal === "working") ||
      (b.startedAt ?? 0) - (a.startedAt ?? 0)
  )
  for (const subagent of sortedNative) {
    const model = compactModel(
      subagent.modelId,
      subagent.providerKind ?? fallbackProvider?.providerKind
    )
    const start = subagent.startedAt ?? null
    const time =
      subagent.signal === "working" && start !== null
        ? Math.max(0, now - start)
        : subagent.durationMs
    primary.push({
      id: subagent.id,
      prior: [],
      steps: subagent.nestedTools,
      nativeSubagent: subagent,
      title: subagent.title,
      icon:
        model.icon.logo || !fallbackProvider?.icon
          ? model.icon
          : fallbackProvider.icon,
      model: subagent.modelId ? model.name : "",
      detail: subagent.detail || subagent.role,
      signal: subagent.signal,
      status: subagent.statusLabel,
      tokens: subagent.tokens,
      start,
      time,
    })
  }
  return { primary, earlier }
}

type Worker = ReturnType<typeof workspaceWorkers>["primary"][number]

function TaskHistory({ jobs }: { jobs: OrchestratorJob[] }) {
  return (
    <details className="worker-history">
      <summary>
        <ChevronRight aria-hidden="true" />
        {jobs.length} earlier {jobs.length === 1 ? "task" : "tasks"}
      </summary>
      <ol>
        {jobs.map((job) => {
          const { time } = timing(job, Number.NaN)
          return (
            <li key={job.id}>
              <span>{job.task || job.role || job.name}</span>
              <small>
                {job.status}
                {time !== null ? " · " + formatDuration(time) : ""}
              </small>
            </li>
          )
        })}
      </ol>
    </details>
  )
}

function NativeStepHistory({
  steps,
}: {
  steps: readonly NativeSubagentStep[]
}) {
  return (
    <details className="worker-history">
      <summary>
        <ChevronRight aria-hidden="true" />
        {steps.length} {steps.length === 1 ? "tool call" : "tool calls"}
      </summary>
      <ol>
        {steps.map((step) => (
          <li key={step.id}>
            <span>{step.name}</span>
            <small>
              {step.state}
              {step.durationMs != null
                ? " · " + formatDuration(step.durationMs)
                : ""}
            </small>
          </li>
        ))}
      </ol>
    </details>
  )
}

function WorkerRow({
  worker,
  open,
}: {
  worker: Worker
  open: (id: string) => void
}) {
  const {
    id,
    title,
    icon,
    model,
    detail,
    signal,
    status,
    time,
    prior,
    steps,
    nativeSubagent,
  } = worker
  const showModel = !!model && model.toLowerCase() !== title.toLowerCase()
  return (
    <li>
      <button
        type="button"
        className="worker-chat"
        onClick={() => open(id)}
        title={[title, showModel && model, detail].filter(Boolean).join(" · ")}
      >
        <span className="worker-mark" aria-hidden="true">
          <ProviderIcon provider={icon} className="size-4" />
        </span>
        <span className="worker-name">
          <span className="sr-only">
            {nativeSubagent ? "Inspect subagent " : "Open chat "}
          </span>
          <strong className="truncate">{title}</strong>
          {showModel && <small className="truncate">{model}</small>}
        </span>
        <span className="worker-status">
          <span data-chat-ping={signal} aria-hidden="true" />
          {status}
        </span>
        <span className="worker-task truncate">{detail}</span>
        {time !== null && (
          <span className="worker-time" title="Task duration">
            {formatDuration(time)}
          </span>
        )}
        <ArrowUpRight aria-hidden="true" />
      </button>
      {!!prior.length && <TaskHistory jobs={prior} />}
      {!prior.length && !!steps.length && <NativeStepHistory steps={steps} />}
    </li>
  )
}

export function WorkspaceWorkers({
  groups,
  permission,
  open,
  expanded,
  setExpanded,
}: {
  groups: ReturnType<typeof workspaceWorkers>
  permission: OrchestratorSession["permissionLevel"]
  open: (id: string) => void
  expanded: boolean
  setExpanded: (expanded: boolean) => void
}) {
  const { primary, earlier } = groups
  const render = (worker: Worker) => (
    <WorkerRow key={worker.id} worker={worker} open={open} />
  )
  return (
    <section className="workspace-workers" aria-label="Sub Agents">
      <div className="desk-heading">
        <h3>
          Sub Agents <small>{primary.length}</small>
        </h3>
        {permission && (
          <span>Team permissions · {permissions[permission]}</span>
        )}
      </div>
      {primary.length ? (
        <div className="worker-list">
          <ul>{primary.map(render)}</ul>
          {!!earlier.length && (
            <>
              <Button
                variant="ghost"
                size="xs"
                className="worker-earlier"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                <ChevronRight aria-hidden="true" />
                Earlier chats <span>{earlier.length}</span>
              </Button>
              {expanded && <ul>{earlier.map(render)}</ul>}
            </>
          )}
        </div>
      ) : (
        <p>No tasks delegated yet.</p>
      )}
    </section>
  )
}
