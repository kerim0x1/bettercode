import { useMemo, useState } from "react"
import { create } from "zustand"
import { shallow } from "zustand/shallow"
import { useShallow } from "zustand/react/shallow"
import type {
  ChatThread,
  OrchestratorJob,
  OrchestratorSession,
} from "@betterc0de/schema"
import { useVisibilityInterval } from "@/hooks/use-visibility-interval"
import { useAttentionStore } from "@/lib/attention-store"
import { useChatStore, useSidebarThreads } from "@/lib/chat-store"
import type { ChatState } from "@/lib/chat/types"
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
import {
  openNativeSubagent,
  useNativeSubagentsByThread,
  type NativeSubagent,
} from "@/lib/native-subagents"
import { workerPrefix } from "@/lib/worker-chats"
import { toast } from "@/lib/toast"
import { isRemoteRuntime } from "@/services/backend/runtime"
import type { UiProvider } from "@/lib/provider-types"
import {
  compactStatus,
  lastTurnSignal,
  statusLabels,
  workerSignal,
  type CompactStatus,
} from "./compact-status"
import { compactModel } from "./compact-info"
import {
  useBackgroundTeams,
  useLiveOrchestration,
  useLiveTeams,
} from "./live-orchestration"

export interface LiveChat {
  id: string
  name: string
  project: string
  path?: string
  branch?: string
  worktreePath?: string
  role: "Chat" | "Fork" | "Sub Agent" | "Orchestrator"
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
  nativeSubagent?: NativeSubagent
  orchestratorBacked?: boolean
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
      role: children.some((c) => c.role === "Sub Agent")
        ? "Orchestrator"
        : root.role,
      children,
      summary,
    }
  })
  const latest = new Map<string, number>()
  for (const [id, value] of tree.latestUpdate) latest.set(id, Date.parse(value))
  branches.sort((a, b) => latest.get(b.id)! - latest.get(a.id)!)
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
  if (chat.nativeSubagent) return false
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
  if (chat.nativeSubagent) {
    toggleBranch(chat.nativeSubagent.parentThreadId)
    openNativeSubagent(chat.nativeSubagent, onClose)
    return true
  }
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

// Track only fields rendered in the directory. Reuse unchanged threads'
// summaries while one worker streams output, and drop evicted entries.
function directoryFields<T, R>(
  read: (state: ChatState) => Record<string, T>,
  project: (value: T) => R
) {
  let source: Record<string, T> | undefined
  let snapshot = new Map<string, R>()
  return (state: ChatState) => {
    const records = read(state)
    if (source === records) return snapshot
    const next = new Map<string, R>()
    let changed = false
    for (const id of Object.keys(records)) {
      const previous = snapshot.get(id)
      const value = records[id]!
      if (previous !== undefined && source?.[id] === value) {
        next.set(id, previous)
        continue
      }
      const fields = project(value)
      if (previous !== undefined && shallow(fields, previous)) {
        next.set(id, previous)
      } else {
        changed = true
        next.set(id, fields)
      }
    }
    source = records
    if (changed || snapshot.size !== next.size) snapshot = next
    return snapshot
  }
}

function createDirectorySelectors() {
  return {
    drafts: directoryFields(
      (s) => s.draftsByThread,
      (draft) => !!draft?.trim()
    ),
    streams: directoryFields(
      (s) => s.streamingByThread,
      (stream) => ({
        waiting: stream.pendingQuestions.length > 0,
        running: stream.isStreaming && !stream.pendingQuestions.length,
        model: stream.isStreaming ? stream.streamingModelId : null,
      })
    ),
    activities: directoryFields(
      (s) => s.activitiesByThread,
      (events) => {
        const last = events.at(-1)
        const turn = lastTurnSignal(events)
        return {
          kind: turn?.kind,
          createdAt: turn?.createdAt,
          context: latestContextActivity(events)?.payload,
          summary:
            last?.tone !== "error" && !last?.kind?.startsWith("turn.")
              ? last?.summary
              : undefined,
        }
      }
    ),
  }
}

/** Read the chat hierarchy without attaching any team status watchers. */
export function useLiveChatBranches(providers: UiProvider[]) {
  const [select] = useState(createDirectorySelectors)
  const { threads, messagesLoadedByThread } = useSidebarThreads(true)
  const nativeByThread = useNativeSubagentsByThread(threads)
  const settings = useChatStore((s) => s.settingsByThread)
  const activities = useChatStore(select.activities)
  const autonomy = useChatStore((s) => s.autonomyByThread)
  const drafts = useChatStore(select.drafts)
  const streams = useChatStore(select.streams)
  const attention = useAttentionStore((s) => s.byThread)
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
          drafts.get(t.id) ||
          !!t.session?.activeTurnId ||
          streams.get(t.id)?.running)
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
        !!(parentThreadId && thread && workerPrefix.test(thread.title))
      const orchestrator =
        !!session ||
        !!config?.orchestration?.enabled ||
        !!thread?.settings?.orchestration?.enabled
      const role = worker
        ? "Sub Agent"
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
      const stream = streams.get(id)
      const modelId =
        stream?.model ||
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
      const activity = activities.get(id)
      const run = autonomy[id] ?? thread?.autonomy
      const turn =
        activity?.kind && activity.createdAt
          ? lastTurnSignal(
              [{ kind: activity.kind, createdAt: activity.createdAt }],
              thread?.lastTurn
            )
          : (thread?.lastTurn ?? undefined)
      const question = !!stream?.waiting || !!attention[id]?.questions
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
        running: !!stream?.running,
        limited: isLimitedNow(resumes[id], now),
      })
      const { chatContinued, indicator } = workerSignal(
        job,
        thread,
        signal,
        question
      )
      const [ping, label] = indicator ?? [signal, statusLabels[signal]]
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
      rows.push({
        id,
        parentThreadId,
        role,
        thread,
        job,
        session,
        orchestratorBacked: orchestrator || undefined,
        project,
        path,
        branch,
        worktreePath,
        name:
          job?.name ||
          member?.name ||
          (worker ? thread?.title?.replace(workerPrefix, "") : thread?.title) ||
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
          activity?.summary ||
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
          readContextUsage(activity?.context) ??
          readContextUsage(thread?.usage),
        cost: thread?.usage?.totalCostUsd,
      })
      if (thread) {
        const nativeChildren = nativeByThread.get(thread.id)
        if (nativeChildren?.length) {
          for (const sub of nativeChildren) {
            const subModel = compactModel(
              sub.modelId ?? modelId,
              sub.providerKind ?? provider?.id ?? kind ?? providerId
            )
            rows.push({
              id: sub.id,
              parentThreadId: thread.id,
              role: "Sub Agent",
              nativeSubagent: sub,
              project,
              path,
              branch,
              worktreePath,
              name: sub.title,
              model:
                (sub.modelId && subModel.name) ||
                modelLabel ||
                (modelId && model.name) ||
                provider?.name ||
                (kind && model.name) ||
                "Sub Agent",
              icon: subModel.icon.logo
                ? subModel.icon
                : model.icon.logo || !provider
                  ? model.icon
                  : provider,
              signal: sub.signal,
              status: sub.statusLabel,
              work: sub.detail || sub.role,
              createdAt: sub.createdAt,
              updatedAt: sub.updatedAt,
              startedAt: sub.signal === "working" ? sub.startedAt : undefined,
              usage:
                sub.tokens !== undefined
                  ? readContextUsage({ usedTokens: sub.tokens })
                  : undefined,
            })
          }
        }
      }
    }
    return groupFleet(rows)
  }, [
    threads,
    nativeByThread,
    messagesLoadedByThread,
    drafts,
    settings,
    activities,
    autonomy,
    streams,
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
  // Monitor eligible turns even if the transcript is not mounted. The tool
  // grant itself must not promote a chat or fork to an orchestrator.
  const candidates = useChatStore(
    useShallow((s) =>
      Object.entries(s.streamingByThread).flatMap(([id, stream]) =>
        stream.isStreaming && stream.orchestrationPrompt ? [id] : []
      )
    )
  )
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
  const hasOrchestratorTeam = (item: LiveBranch | undefined) =>
    Boolean(
      item &&
      (item.session ||
        item.orchestratorBacked ||
        item.children.some((c) => !c.nativeSubagent))
    )
  const watching = (item: LiveBranch | undefined) =>
    hasOrchestratorTeam(item) ? item!.id : null
  const currentStatus = useLiveOrchestration(
    watching(current),
    current?.signal === "working"
  )
  const selectedStatus = useLiveOrchestration(
    branch !== current ? watching(branch) : null,
    branch?.signal === "working"
  )
  const background = new Set(
    branches
      .filter(
        (item) =>
          item !== branch &&
          item !== current &&
          hasOrchestratorTeam(item) &&
          item.role === "Orchestrator" &&
          (item.signal === "working" ||
            item.children.some(
              (c) =>
                !c.nativeSubagent &&
                (c.signal === "working" ||
                  c.signal === "approval" ||
                  c.job?.status === "queued")
            ))
      )
      .map((item) => item.id)
  )
  for (const id of candidates) {
    if (id !== watching(current) && id !== watching(branch)) background.add(id)
  }
  useBackgroundTeams([...background])
  return {
    branches,
    active,
    expanded,
    status: !branch || branch === current ? currentStatus : selectedStatus,
  }
}
