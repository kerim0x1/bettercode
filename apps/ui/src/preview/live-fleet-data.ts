import { useMemo, useState } from "react"
import { create } from "zustand"
import { useShallow } from "zustand/react/shallow"
import type {
  ChatThread,
  OrchestratorJob,
  OrchestratorSession,
} from "@betterc0de/schema"
import { useVisibilityInterval } from "@/hooks/use-visibility-interval"
import { useAttentionStore } from "@/lib/attention-store"
import { useChatStore, useSidebarThreads } from "@/lib/chat-store"
import {
  latestContextActivity,
  readContextUsage,
  type ContextUsage,
} from "@/lib/context-usage"
import { getWorkspaceGitSnapshot } from "@/lib/workspace-git-store"
import { usePendingDeletesStore } from "@/lib/pending-thread-deletes"
import { useSettingsStore } from "@/lib/settings-store"
import { useChatResumeStore } from "@/lib/chat-resume-store"
import { isLimitedNow } from "@/lib/chat-resume"
import { lastRecordedModelId } from "@/lib/chat/pure-helpers"
import { shouldShowThreadInSidebar } from "@/lib/sidebar-thread-visibility"
import { buildChatTree, chatTreeDescendants } from "@/lib/chat-tree"
import { clearSnoozeOnOpen } from "@/lib/chat-list-actions"
import { openChatFromList } from "@/lib/chat-list-nav"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import { adoptOrchestratorChat } from "@/lib/orchestrator"
import { toast } from "@/lib/toast"
import { isRemoteRuntime } from "@/services/backend/runtime"
import type { UiProvider } from "@/lib/provider-types"
import {
  compactStatus,
  lastTurnSignal,
  statusLabels,
  type CompactStatus,
} from "./compact-status"
import { compactModel } from "./compact-info"
import {
  useBackgroundTeams,
  useLiveOrchestration,
  useLiveTeams,
} from "./live-orchestration"

const jobSignals = {
  queued: ["idle", "Queued"],
  running: ["working", "Running"],
  waiting: ["approval", "Needs you"],
  cancelling: ["working", "Stopping"],
  completed: ["done", "Done"],
  failed: ["error", "Failed"],
  cancelled: ["paused", "Cancelled"],
  interrupted: ["paused", "Interrupted"],
} as const satisfies Record<OrchestratorJob["status"], [CompactStatus, string]>

export interface LiveChat {
  id: string
  name: string
  project: string
  path?: string
  branch?: string
  worktreePath?: string
  role: "Chat" | "Fork" | "Sub-agent" | "Orchestrator"
  model: string
  icon: UiProvider
  signal: CompactStatus
  status: string
  work: string
  createdAt: string
  updatedAt: string
  startedAt?: number
  usage?: ContextUsage | null
  parentThreadId?: string | null
  thread?: ChatThread
  session?: OrchestratorSession
  job?: OrchestratorJob
  cost?: number
}

export type LiveBranch = LiveChat & { children: LiveChat[]; summary: string }
export const useFleetSelection = create<{ expanded?: string | null }>(
  () => ({})
)

export function toggleBranch(id: string | null) {
  useFleetSelection.setState({ expanded: id })
}

export function groupFleet(rows: LiveChat[]) {
  // A fork can itself lead a team. Keep it at the top level and label
  // ordinary forks separately from jobs spawned by the orchestrator.
  const tree = buildChatTree(rows, (row) => row.role === "Orchestrator")
  const branches = tree.roots.map((root): LiveBranch => {
    const children = chatTreeDescendants(tree, root.id)
    const working = children.filter((item) => item.signal === "working").length
    const waiting = children.filter((item) => item.signal === "approval").length
    const failed = children.filter((item) => item.signal === "error").length
    const done = children.filter((item) => item.signal === "done").length
    const summary = !children.length
      ? root.model
      : waiting
        ? waiting + (waiting === 1 ? " needs input" : " need input")
        : failed
          ? failed + " failed"
          : working
            ? working + "/" + children.length + " running"
            : done + "/" + children.length + " done"
    return {
      ...root,
      role: children.some((c) => c.role === "Sub-agent")
        ? "Orchestrator"
        : root.role,
      children,
      summary,
    }
  })
  const latest = (row: LiveBranch) =>
    Date.parse(tree.latestUpdate.get(row.id) ?? row.updatedAt)
  branches.sort((a, b) => latest(b) - latest(a))
  return branches
}

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 4,
})
export function reportedCost(rows: LiveChat[]) {
  const values = rows.flatMap((row) =>
    row.cost !== undefined && Number.isFinite(row.cost) && row.cost >= 0
      ? [row.cost]
      : []
  )
  return values.length
    ? usd.format(values.reduce((sum, cost) => sum + cost, 0))
    : null
}

/** Use the worker's existing backend identity, even when it appeared
 * after this window loaded the chat list. Never create a replacement. */
export function prepareFleetChat(chat: LiveChat, providers: UiProvider[]) {
  try {
    if (chat.session && chat.job)
      adoptOrchestratorChat(chat.session, providers, chat.id)
    return true
  } catch (reason) {
    toast.error(
      reason instanceof Error ? reason.message : "Could not open this worker."
    )
    return false
  }
}

export function openFleetThread(
  chat: LiveChat,
  providers: UiProvider[],
  onClose: () => void,
  placement?: "right" | "bottom"
) {
  if (!prepareFleetChat(chat, providers)) return false
  if (chat.parentThreadId) toggleBranch(chat.parentThreadId)
  onClose()
  if (!placement) {
    openChatFromList(chat.id, chat.name)
    return true
  }
  clearSnoozeOnOpen(chat.id)
  window.dispatchEvent(
    new CustomEvent("betterc0de:open-thread", {
      detail: { threadId: chat.id, label: chat.name, placement },
    })
  )
  return true
}

/** Read the chat hierarchy without attaching any team status watchers. */
export function useLiveChatBranches(providers: UiProvider[]) {
  const { threads, messagesLoadedByThread } = useSidebarThreads(true)
  const settings = useChatStore((s) => s.settingsByThread)
  const activities = useChatStore((s) => s.activitiesByThread)
  const autonomy = useChatStore((s) => s.autonomyByThread)
  const drafts = useChatStore(
    useShallow((s) =>
      Object.keys(s.draftsByThread).filter((id) => s.draftsByThread[id]?.trim())
    )
  )
  // A stream delta shouldn't rebuild the directory on each token.
  const streams = useChatStore(
    useShallow((s) =>
      Object.fromEntries(
        Object.entries(s.streamingByThread).map(([id, stream]) => [
          id,
          stream.pendingQuestions.length
            ? "waiting"
            : stream.isStreaming
              ? "running"
              : "idle",
        ])
      )
    )
  )
  const attention = useAttentionStore((s) => s.byThread)
  const streamModels = useChatStore(
    useShallow((s) =>
      Object.fromEntries(
        Object.entries(s.streamingByThread)
          .filter(([, stream]) => stream.isStreaming && stream.streamingModelId)
          .map(([id, stream]) => [id, stream.streamingModelId])
      )
    )
  )
  const archived = useSettingsStore((s) => s.archivedThreadIds)
  const deleted = usePendingDeletesStore((s) => s.hidden)
  const resumes = useChatResumeStore((s) => s.byThread)
  // One tick per visible directory keeps ages and expired limits in sync.
  const [now, setNow] = useState(Date.now)
  useVisibilityInterval(() => setNow(Date.now()), 60_000, {
    enabled: threads.length > 0,
    runOnVisible: true,
  })
  const teams = useLiveTeams((s) => (isRemoteRuntime() ? null : s.teams))

  return useMemo(() => {
    const hidden = new Set([...archived, ...Object.keys(deleted)])
    const visible = threads.filter(
      (t) =>
        !hidden.has(t.id) &&
        !t.title?.startsWith("__inline-edit-") &&
        !t.title?.startsWith("[Swarm:") &&
        (shouldShowThreadInSidebar(t, !!messagesLoadedByThread[t.id]) ||
          drafts.includes(t.id) ||
          !!t.session?.activeTurnId ||
          streams[t.id] === "running")
    )
    const jobs = new Map<
      string,
      { session: OrchestratorSession; job: OrchestratorJob }
    >()
    for (const t of visible) {
      const session = teams?.get(t.id)?.session
      if (session)
        for (const job of session.jobs) {
          const previous = jobs.get(job.threadId)?.job
          if (
            !hidden.has(job.threadId) &&
            (!previous ||
              Date.parse(job.createdAt) >= Date.parse(previous.createdAt))
          )
            jobs.set(job.threadId, { session, job })
        }
    }
    const byId = new Map(visible.map((t) => [t.id, t]))
    const rows: LiveChat[] = []
    for (const id of new Set([...byId.keys(), ...jobs.keys()])) {
      const thread = byId.get(id)
      const config = settings[id]
      const job = jobs.get(id)?.job
      const session =
        jobs.get(id)?.session ?? teams?.get(id)?.session ?? undefined
      const member =
        job && session?.team.members.find((m) => m.id === job.memberId)
      const parentThreadId = job ? session?.threadId : thread?.parentThreadId
      const worker =
        !!job ||
        !!config?.orchestrationWorker ||
        !!(parentThreadId && thread?.title?.startsWith("[Agent] "))
      const orchestrator =
        !!session ||
        !!config?.orchestration?.enabled ||
        !!thread?.settings?.orchestration?.enabled
      const role = worker
        ? "Sub-agent"
        : orchestrator
          ? "Orchestrator"
          : parentThreadId
            ? "Fork"
            : "Chat"
      const memberModel = job ? member : session?.team.main
      const providerId =
        memberModel?.providerInstanceId ||
        thread?.session?.providerInstanceId ||
        config?.selectedProviderId ||
        thread?.settings?.selectedProviderId
      const kind = memberModel?.providerKind ?? thread?.session?.providerKind
      const provider = providers.find(
        (p) =>
          providerId &&
          (p.id === providerId || p.providerInstanceId === providerId)
      )
      const modelId =
        streamModels[id] ||
        (thread && lastRecordedModelId(thread)) ||
        memberModel?.modelId ||
        config?.selectedModel ||
        thread?.settings?.selectedModel
      const modelLabel = provider?.models.find((m) => m.id === modelId)?.name
      const model = compactModel(
        modelId,
        provider?.id || kind || providerId,
        modelLabel
      )
      const latest = activities[id]
      const run = autonomy[id] ?? thread?.autonomy
      const turn = lastTurnSignal(latest, thread?.lastTurn)
      const question = streams[id] === "waiting" || !!attention[id]?.questions
      const signal = compactStatus({
        thread: {
          messages: thread?.messages ?? [],
          lastMessage: thread?.lastMessage,
          lastTurn: thread?.lastTurn,
          session: thread?.session,
          autonomy: run,
        },
        signal: turn,
        attention: attention[id],
        question,
        running: streams[id] === "running",
        limited: isLimitedNow(resumes[id], now),
      })
      // A worker can continue in its own chat after the original job ended.
      const chatContinued =
        job?.finishedAt &&
        (signal === "working" ||
          Date.parse(
            thread?.messages.at(-1)?.createdAt ||
              thread?.lastMessage?.createdAt ||
              ""
          ) > Date.parse(job.finishedAt))
      const [ping, label] =
        job &&
        !chatContinued &&
        signal !== "limited" &&
        signal !== "approval" &&
        !question
          ? jobSignals[job.status]
          : [signal, statusLabels[signal]]
      const worktreePath = thread?.worktreePath?.trim() || undefined
      const path =
        thread?.projectPath?.trim() ||
        (!worktreePath &&
          (thread?.session?.cwd?.trim() || session?.projectPath?.trim())) ||
        undefined
      // Reuse a known branch only for the exact checkout. No Git pollers
      // or filesystem probes for historical directories in the roster.
      const checkout = resolveThreadRuntimePath(thread)
      const cached =
        !thread?.branch?.trim() && checkout
          ? getWorkspaceGitSnapshot(checkout)
          : null
      const branch =
        thread?.branch?.trim() ||
        (cached?.isRepo &&
          !cached.error &&
          cached.updatedAt &&
          cached.status?.branch?.trim() !== "HEAD" &&
          cached.status?.branch?.trim()) ||
        undefined
      const project =
        thread?.projectName?.trim() ||
        path?.split(/[/\\]/).filter(Boolean).at(-1) ||
        ""
      const activity = latest?.at(-1)
      rows.push({
        id,
        parentThreadId,
        role,
        thread,
        job,
        session,
        project,
        path,
        branch,
        worktreePath,
        name:
          job?.name ||
          member?.name ||
          (worker
            ? thread?.title?.replace(/^\[Agent\]\s*/, "")
            : thread?.title) ||
          "New chat",
        model:
          modelLabel ||
          (modelId && model.name) ||
          provider?.name ||
          (kind && model.name) ||
          "No model recorded",
        icon: model.icon.logo || !provider ? model.icon : provider,
        signal: ping,
        status: label,
        work:
          (ping === "error" && !chatContinued && job?.error) ||
          (run?.status === "working" &&
            run.tasks.find((task) => !task.done)?.text) ||
          (!chatContinued && job?.task) ||
          config?.goal?.objective ||
          thread?.goal?.objective ||
          (activity?.tone !== "error" &&
            !activity?.kind?.startsWith("turn.") &&
            activity?.summary) ||
          project ||
          role,
        createdAt: thread?.createdAt ?? job!.createdAt,
        updatedAt:
          job?.finishedAt &&
          (!thread || Date.parse(job.finishedAt) > Date.parse(thread.updatedAt))
            ? job.finishedAt
            : (thread?.updatedAt ?? job!.createdAt),
        startedAt:
          ping !== "working"
            ? undefined
            : turn?.kind === "turn.started"
              ? Date.parse(turn.createdAt)
              : run?.status === "working"
                ? run.startedAt
                : job && !chatContinued
                  ? Date.parse(job.createdAt)
                  : undefined,
        usage:
          readContextUsage(latestContextActivity(latest)?.payload) ??
          readContextUsage(thread?.usage),
        cost: thread?.usage?.totalCostUsd,
      })
    }
    return groupFleet(rows)
  }, [
    threads,
    messagesLoadedByThread,
    drafts,
    settings,
    activities,
    autonomy,
    streams,
    streamModels,
    attention,
    archived,
    deleted,
    resumes,
    now,
    teams,
    providers,
  ])
}

export function useLiveFleet(providers: UiProvider[]) {
  const branches = useLiveChatBranches(providers)
  const active = useChatStore((s) => s.activeThreadId)
  const selected = useFleetSelection((s) => s.expanded)
  const current = branches.find(
    (b) => b.id === active || b.children.some((c) => c.id === active)
  )
  const expanded =
    selected === undefined
      ? ((current?.children.length
          ? current.id
          : branches.find((b) => b.children.length)?.id) ?? null)
      : selected
  const branch = branches.find((b) => b.id === expanded)
  const watching = (item: LiveBranch | undefined) =>
    item && (item.children.length || item.role === "Orchestrator")
      ? item.id
      : null
  const currentStatus = useLiveOrchestration(
    watching(current),
    current?.signal === "working"
  )
  const selectedStatus = useLiveOrchestration(
    branch !== current ? watching(branch) : null,
    branch?.signal === "working"
  )
  useBackgroundTeams(
    branches
      .filter(
        (item) =>
          item !== branch &&
          item !== current &&
          item.role === "Orchestrator" &&
          (item.signal === "working" ||
            item.children.some(
              (c) =>
                c.signal === "working" ||
                c.signal === "approval" ||
                c.job?.status === "queued"
            ))
      )
      .map((item) => item.id)
  )
  return {
    branches,
    active,
    expanded,
    status: !branch || branch === current ? currentStatus : selectedStatus,
  }
}
