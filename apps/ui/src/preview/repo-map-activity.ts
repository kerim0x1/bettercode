import { useMemo } from "react"
import { useShallow } from "zustand/react/shallow"
import {
  asRecord,
  readString,
  readTrimmed,
  type ChatThread,
  type OrchestratorJob,
  type ThreadActivity,
  type ToolCall,
} from "@betterc0de/schema"
import {
  activityCorrelationFields,
  providerInstanceIdFromActivityPayload,
  providerKindFromActivityPayload,
} from "@betterc0de/schema/activity-tools"
import { isGenericToolName } from "@betterc0de/schema/tool-activity"
import { useChatStore } from "@/lib/chat-store"
import { workerPrefix } from "@/lib/worker-chats"
import type { ChatState } from "@/lib/chat/types"
import { isAbsoluteEditorPath, normalizeEditorPath } from "@/lib/editor-path"
import { usePendingDeletesStore } from "@/lib/pending-thread-deletes"
import { formatProviderActivityLabel } from "@/lib/provider-label"
import { useSettingsStore } from "@/lib/settings-store"
import { jsonEqual } from "@/lib/shared-resource"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import {
  isPathInWorkspace,
  normalizeWorkspaceGitKey,
} from "@/lib/workspace-git-store"
import { useLiveOrchestration } from "./live-orchestration"
import type { RepoAgent } from "./repo-map"

interface Activity {
  agents: readonly RepoAgent[]
  editors: ReadonlyMap<string, readonly string[]>
}

function localFile(root: string, value: string) {
  let path = normalizeEditorPath(value)
  if (isAbsoluteEditorPath(path)) {
    if (!isPathInWorkspace(root, path)) return
    path = path.slice(root.length)
  } else if (/^[A-Za-z][\w+.-]*:/.test(path)) return
  const parts = path.split("/").filter((part) => part && part !== ".")
  if (!parts.length || parts.includes("..") || path.includes("\0")) return
  return parts.join("/")
}

function fileAction(tool: ToolCall) {
  const kind =
    typeof tool.kind === "string" ? tool.kind.toLowerCase() : undefined
  if (kind === "read") return "read"
  if (kind === "edit" || kind === "write" || kind === "file_change")
    return "edit"
  if (
    kind === "execute" ||
    kind === "search" ||
    kind === "command_execution" ||
    typeof tool.name !== "string"
  )
    return
  const name = tool.name.toLowerCase().replace(/[-_ ]/g, "")
  if (/^(read|readfile|fileread|viewfile)$/.test(name)) return "read"
  if (
    /^(write|writefile|filewrite|edit|editfile|fileedit|multiedit|notebookedit|filechange|applypatch|createfile|replacefilecontent|multireplacefilecontent|writetofile)$/.test(
      name
    )
  )
    return "edit"
}

// Only inspect structured targets of a file tool. A shell command, search
// result or workspace-wide turn diff cannot identify the editor of a file.
function targets(root: string, tool: ToolCall) {
  const paths = new Set<string>()
  const input = asRecord(tool.input)
  const output = asRecord(tool.output)
  if (
    input.command ||
    input.CommandLine ||
    tool.error ||
    output.is_error ||
    output.isError ||
    output.success === false ||
    /^(failed|declined|denied|aborted|cancelled|error)$/i.test(
      readTrimmed(output, "status") ?? ""
    )
  )
    return paths
  if (input.cwd && normalizeWorkspaceGitKey(readString(input, "cwd")) !== root)
    return paths
  function add(row: unknown) {
    const raw = readString(
      asRecord(row),
      "file_path",
      "filePath",
      "path",
      "Path",
      "target_file",
      "TargetFile",
      "notebook_path",
      "file"
    )
    const path = raw && localFile(root, raw)
    if (path) paths.add(path)
  }
  add(input)
  add(input.rawInput)
  for (const list of [input.changes, output.changes, output.diffs])
    if (Array.isArray(list)) list.forEach(add)
  if (Array.isArray(output.content))
    for (const block of output.content)
      if (asRecord(block).type === "diff") add(block)
  return paths
}

interface Step extends ToolCall {
  live?: boolean
  recordedAt?: string
}

const key = (turn: string | undefined, id: string) => JSON.stringify([turn, id])

/** Project only lifecycle fields. Rebuilding the transcript's output previews
 * here would concatenate every shell delta again on each tool update. */
function fileSteps(
  thread: ChatThread | undefined,
  events: ThreadActivity[],
  stream: ToolCall[] | undefined,
  turnId: string | null | undefined,
  workerRunning: boolean
) {
  const boundary = events.findLast((event) =>
    [
      "turn.started",
      "turn.completed",
      "turn.aborted",
      "runtime.error",
    ].includes(event.kind)
  )
  const current =
    turnId ||
    thread?.session?.activeTurnId ||
    ((stream || workerRunning) && boundary?.kind === "turn.started"
      ? boundary.turnId
      : undefined)
  const ended =
    !!current &&
    events.some(
      (event) =>
        event.turnId === current &&
        (event.kind === "turn.completed" ||
          event.kind === "turn.aborted" ||
          event.kind === "runtime.error")
    )
  const steps = new Map<string, Step>()
  for (const message of thread?.messages ?? []) {
    // Forks copy their parent's transcript with its original timestamps.
    if (
      message.role !== "assistant" ||
      !Array.isArray(message.toolCalls) ||
      (thread?.parentThreadId && message.createdAt < thread.createdAt)
    )
      continue
    for (const tool of message.toolCalls) {
      if (!tool?.id || typeof tool.name !== "string") continue
      const turn = tool.turnId ?? message.turnId ?? message.id
      steps.set(key(turn, tool.id), {
        ...tool,
        turnId: turn,
        recordedAt: message.createdAt,
      })
    }
  }
  for (const tool of stream ?? []) {
    if (current && tool.turnId && current !== tool.turnId) continue
    const turn = tool.turnId ?? current ?? undefined
    const id = key(turn, tool.id)
    const saved = steps.get(id)
    if (saved && saved.state !== "input-available") continue
    steps.set(id, { ...tool, turnId: turn, live: !ended })
  }
  for (const event of events) {
    if (!event.turnId || !event.kind.startsWith("tool.")) continue
    const payload = asRecord(event.payload)
    const id = readTrimmed(
      payload,
      "toolId",
      "tool_id",
      "toolUseId",
      "tool_use_id",
      "id"
    )
    if (!id) continue
    const index = key(event.turnId, id)
    const prev = steps.get(index)
    const failed = event.kind === "tool.failed" || event.kind === "tool.denied"
    const done = event.kind === "tool.completed"
    if (
      !done &&
      !failed &&
      event.kind !== "tool.started" &&
      event.kind !== "tool.updated"
    )
      continue
    const name = readTrimmed(
      payload,
      "toolName",
      "tool_name",
      "tool",
      "title",
      "itemType"
    )
    const correlation = activityCorrelationFields(payload)
    steps.set(index, {
      id,
      name:
        prev && (!isGenericToolName(prev.name) || isGenericToolName(name))
          ? prev.name
          : (name ?? prev?.name ?? "tool"),
      kind: readTrimmed(payload, "kind") ?? prev?.kind,
      input: done
        ? (prev?.input ?? payload.input)
        : (payload.input ?? prev?.input),
      output: payload.output ?? prev?.output,
      error: readTrimmed(payload, "error") ?? prev?.error,
      turnId: event.turnId,
      live: event.turnId === current && !ended,
      agentId: correlation.agentId ?? prev?.agentId,
      parentToolId: correlation.parentToolId ?? prev?.parentToolId,
      parentAgentId: correlation.parentAgentId ?? prev?.parentAgentId,
      providerKind:
        providerKindFromActivityPayload(payload) ?? prev?.providerKind,
      providerInstanceId:
        providerInstanceIdFromActivityPayload(event, payload) ??
        prev?.providerInstanceId,
      startedAt: prev?.startedAt ?? event.createdAt,
      completedAt: done || failed ? event.createdAt : prev?.completedAt,
      state:
        failed || prev?.state === "output-error"
          ? "output-error"
          : done
            ? "output-available"
            : (prev?.state ?? "input-available"),
    })
  }
  return steps
}

function editor(
  chatId: string,
  worker: string | undefined,
  provider: string,
  step: Step,
  steps: Map<string, Step>
): RepoAgent | undefined {
  const parent =
    step.parentToolId && steps.get(key(step.turnId, step.parentToolId))
  const delegated =
    parent && /^(agent|task|spawn_agent|collab_agent)$/i.test(parent.name)
      ? parent
      : undefined
  const agentId = step.agentId ?? delegated?.id
  if (agentId) {
    const input = asRecord(delegated?.input)
    return {
      id: key(chatId, "agent:" + agentId),
      name:
        readTrimmed(input, "name", "subagent_type", "agent_type") ??
        step.agentId ??
        delegated?.name ??
        agentId,
      task: readTrimmed(input, "description"),
    }
  }
  if (step.parentAgentId || step.parentToolId) return
  const label = step.providerKind
    ? formatProviderActivityLabel({ providerKind: step.providerKind })
    : step.providerInstanceId
      ? formatProviderActivityLabel(step)
      : provider
  return { id: key(chatId, worker ? "worker" : label), name: worker || label }
}

function isWorker(t: ChatThread, settings: ChatState["settingsByThread"]) {
  return (
    settings[t.id]?.orchestrationWorker ||
    (t.parentThreadId && workerPrefix.test(t.title))
  )
}

export function useRepoMapActivity(
  projectPath: string,
  threadId: string | null
): Activity {
  const root = normalizeWorkspaceGitKey(projectPath)
  const threads = useChatStore((s) => s.threads)
  const settings = useChatStore((s) => s.settingsByThread)
  const archived = useSettingsStore((s) => s.archivedThreadIds)
  const deleted = usePendingDeletesStore((s) => s.hidden)
  // Text and reasoning deltas preserve turn IDs and tool arrays.
  const liveTurns = useChatStore(
    useShallow(
      (s) =>
        new Map(
          Object.entries(s.streamingByThread ?? {})
            .filter(([, stream]) => stream.isStreaming)
            .map(([id, stream]) => [id, stream.activeTurnId])
        )
    )
  )
  const selected = threads.find((t) => t.id === threadId)
  const lead =
    (selected && isWorker(selected, settings) && selected.parentThreadId) ||
    threadId
  const team =
    lead &&
    (lead !== threadId ||
      settings[lead]?.orchestration?.enabled ||
      selected?.settings?.orchestration?.enabled)
  const { session } = useLiveOrchestration(
    team ? lead : null,
    !!lead && liveTurns.has(lead),
    lead
  )

  const sources = useMemo(() => {
    const jobs = new Map<string, OrchestratorJob>()
    if (
      session?.threadId === lead &&
      normalizeWorkspaceGitKey(session.projectPath) === root
    )
      for (const job of session.jobs) jobs.set(job.threadId, job)
    const chats = new Map(threads.map((t) => [t.id, t]))
    const hidden = new Set([...archived, ...Object.keys(deleted)])
    // A worker's first events can precede its entry in the sidebar.
    const candidates = new Set([
      lead,
      threadId,
      ...jobs.keys(),
      ...liveTurns.keys(),
    ])
    for (const thread of threads) {
      if (
        thread.session?.activeTurnId ||
        (lead && thread.parentThreadId === lead && isWorker(thread, settings))
      )
        candidates.add(thread.id)
    }
    return [...candidates].flatMap((id) => {
      if (!id || !root || hidden.has(id)) return []
      const thread = chats.get(id)
      const job = jobs.get(id)
      if (!thread && !job) return []
      const worker = job || (thread && isWorker(thread, settings))
      if (
        thread &&
        (normalizeWorkspaceGitKey(resolveThreadRuntimePath(thread)) !== root ||
          (thread.session?.cwd &&
            normalizeWorkspaceGitKey(thread.session.cwd) !== root))
      )
        return []
      const member =
        job && session?.team.members.find((m) => m.id === job.memberId)
      const workerName = worker
        ? job?.name || member?.name || thread?.title.replace(workerPrefix, "")
        : undefined
      const providerKind =
        member?.providerKind ??
        thread?.session?.providerKind ??
        (id === session?.threadId ? session.team.main.providerKind : undefined)
      const provider = formatProviderActivityLabel(
        providerKind
          ? { providerKind }
          : {
              providerInstanceId:
                thread?.session?.providerInstanceId ??
                settings[id]?.selectedProviderId,
            },
        "Agent"
      )
      return [{ id, job, thread, workerName, provider, root }]
    })
  }, [
    root,
    lead,
    threadId,
    session,
    threads,
    settings,
    archived,
    deleted,
    liveTurns,
  ])

  // Keep unrelated shells and tool updates out of the map subscription.
  const activities = useChatStore(
    useShallow((s) => sources.map(({ id }) => s.activitiesByThread[id]))
  )
  const tools = useChatStore(
    useShallow((s) =>
      sources.map(({ id }) =>
        liveTurns.has(id) ? s.streamingByThread[id]?.streamingTools : undefined
      )
    )
  )
  // A shell delta can replace both arrays. Keep the much larger inventory
  // join memoized until the projected file activity actually changes.
  const reuse = useMemo(() => {
    let previous: Activity | undefined
    return (next: Activity) => {
      if (
        !previous ||
        !jsonEqual(previous.agents, next.agents) ||
        !jsonEqual(previous.editors, next.editors)
      )
        previous = next
      return previous
    }
  }, [])
  return useMemo(() => {
    const agents = new Map<string, RepoAgent>()
    const edits: { file: string; id: string; at: number }[] = []
    // Windows tools can use different case for a single file. Preserve the
    // first spelling and keep one chronological list for the scanner to join.
    const spellings = new Map<string, string>()
    for (const [
      index,
      { id, thread, job, workerName, provider, root },
    ] of sources.entries()) {
      const steps = fileSteps(
        thread,
        activities[index] ?? [],
        tools[index],
        liveTurns.get(id),
        job?.status === "running"
      )
      for (const step of steps.values()) {
        const action = fileAction(step)
        const live = step.live && step.state === "input-available"
        if (
          !action ||
          (!live && (step.state !== "output-available" || action === "read"))
        )
          continue
        const agent = editor(id, workerName, provider, step, steps)
        if (!agent) continue
        for (const target of targets(root, step)) {
          const path = /^(?:[a-z]:|\/\/)/i.test(root)
            ? target.toLowerCase()
            : target
          const file = spellings.get(path) ?? target
          spellings.set(path, file)
          if (!agents.has(agent.id))
            agents.set(agent.id, {
              ...agent,
              task: agent.task ?? job?.task ?? thread?.title,
            })
          if (live) {
            agents.set(agent.id, { ...agents.get(agent.id)!, file, action })
          } else {
            const at = Date.parse(
              step.completedAt ?? step.recordedAt ?? step.startedAt ?? ""
            )
            edits.push({
              file,
              id: agent.id,
              at: Number.isFinite(at) ? at : Infinity,
            })
          }
        }
      }
    }
    const editors = new Map<string, string[]>()
    for (const { file, id } of edits.sort((a, b) => a.at - b.at))
      editors.set(file, [
        ...(editors.get(file) ?? []).filter((x) => x !== id),
        id,
      ])
    return reuse({ agents: [...agents.values()], editors })
  }, [sources, activities, liveTurns, tools, reuse])
}
