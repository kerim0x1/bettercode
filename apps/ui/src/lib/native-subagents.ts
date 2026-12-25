import { useMemo, useState } from "react"
import { create } from "zustand"
import { useShallow } from "zustand/react/shallow"
import { shallow } from "zustand/shallow"
import type { ChatThread, ThreadActivity, ToolCall } from "@betterc0de/schema"
import {
  buildActivityTools,
  type ActivityTool,
} from "@betterc0de/schema/activity-tools"
import {
  getThreadStream,
  useChatStore,
  useThreadActivities,
  useThreadById,
} from "@/lib/chat-store"
import type { ToolCallData } from "@/components/chat/tool-call-item"
import type { ChatState } from "@/lib/chat/types"
import { openChatFromList } from "@/lib/chat-list-nav"
import { teamTool } from "@/lib/team-tool"
import { toolStepState } from "@/lib/tool-step-state"
import type { CompactStatus } from "@/preview/compact-status"

/**
 * Matches native CLI subagent launcher tools (Claude Code `Agent`/`Task`,
 * Codex `spawnAgent`/`collab_agent`, ACP `invoke_subagent`/`browser_subagent`)
 * while never matching BetterC0de's own MCP orchestrator tools (those already
 * create dedicated child `ChatThread`s and `OrchestratorJob`s).
 */
const NATIVE_SUBAGENT_TOOL_NAME =
  /^(?:agent|task|spawn_?agent|collab_?agent(?:_?tool_?call)?|invoke_?subagent|browser_?subagent|subagent)$/i

const CODEX_NON_SPAWN_COLLAB_ACTION =
  /^(?:wait|wait_?agent|send_?input|close_?agent|resume_?agent|interrupt_?agent)$/i

export interface NativeSubagentStep {
  readonly id: string
  readonly name: string
  readonly state: string
  readonly durationMs?: number
  readonly createdAt?: string
}

export interface NativeSubagent {
  /** Stable synthetic row id (`<parentThreadId>::subagent::<key>`). */
  readonly id: string
  /** Underlying tool call id or provider child agent/task id. */
  readonly key: string
  readonly parentThreadId: string
  readonly toolId?: string
  readonly agentId?: string
  readonly title: string
  readonly role: string
  readonly detail: string
  readonly prompt?: string
  readonly modelId?: string
  readonly providerKind?: string
  readonly signal: CompactStatus
  readonly statusLabel: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly startedAt?: number
  readonly finishedAt?: number
  readonly durationMs: number | null
  readonly nestedTools: readonly NativeSubagentStep[]
  readonly tokens?: number
  readonly error?: string
  readonly output?: string
}

export interface SubagentFocusTarget {
  readonly threadId: string
  readonly toolId?: string
  readonly agentId?: string
  readonly seq: number
}

let focusSeq = 0
export const useSubagentFocusStore = create<{
  target: SubagentFocusTarget | null
  focus: (input: {
    threadId: string
    toolId?: string
    agentId?: string
  }) => void
  clear: () => void
}>((set) => ({
  target: null,
  focus: (input) =>
    set({
      target: {
        threadId: input.threadId,
        ...(input.toolId ? { toolId: input.toolId } : {}),
        ...(input.agentId ? { agentId: input.agentId } : {}),
        seq: ++focusSeq,
      },
    }),
  clear: () => set({ target: null }),
}))

export function openNativeSubagent(
  subagent: Pick<NativeSubagent, "parentThreadId" | "toolId" | "agentId">,
  onClose?: () => void
): void {
  onClose?.()
  const parent = useChatStore
    .getState()
    .threads.find((t) => t.id === subagent.parentThreadId)
  openChatFromList(subagent.parentThreadId, parent?.title)
  useSubagentFocusStore.getState().focus({
    threadId: subagent.parentThreadId,
    toolId: subagent.toolId,
    agentId: subagent.agentId,
  })
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function parseInputRecord(input: unknown): Record<string, unknown> | null {
  const direct = asRecord(input)
  if (direct) return direct
  if (
    typeof input !== "string" ||
    input.length > 256_000 ||
    !input.trimStart().startsWith("{")
  ) {
    return null
  }
  try {
    return asRecord(JSON.parse(input))
  } catch {
    return null
  }
}

function readString(
  record: Record<string, unknown> | null,
  ...keys: string[]
): string | undefined {
  if (!record) return undefined
  for (const key of keys) {
    const value = record[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return undefined
}

function readStringArray(
  record: Record<string, unknown> | null,
  ...keys: string[]
): string[] {
  if (!record) return []
  for (const key of keys) {
    const value = record[key]
    if (Array.isArray(value)) {
      return value
        .filter(
          (entry): entry is string =>
            typeof entry === "string" && entry.trim().length > 0
        )
        .map((entry) => entry.trim())
    }
  }
  return []
}

function readTokens(usage: unknown): number | undefined {
  const rec = asRecord(usage)
  if (!rec) return undefined
  for (const key of ["total_tokens", "totalTokens"]) {
    const v = rec[key]
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v
  }
  const input =
    typeof rec.input_tokens === "number"
      ? rec.input_tokens
      : typeof rec.inputTokens === "number"
        ? rec.inputTokens
        : 0
  const output =
    typeof rec.output_tokens === "number"
      ? rec.output_tokens
      : typeof rec.outputTokens === "number"
        ? rec.outputTokens
        : 0
  const sum = input + output
  return sum > 0 ? sum : undefined
}

function readOutputText(output: unknown): string | undefined {
  if (typeof output === "string" && output.trim()) return output.trim()
  const rec = asRecord(output)
  if (!rec) return undefined
  return readString(rec, "text", "summary", "output", "result", "message")
}

function parseTimestamp(iso?: string): number | undefined {
  if (!iso) return undefined
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : undefined
}

function clipText(value: string | undefined, max = 140): string {
  if (!value) return ""
  const single = value.replace(/\s+/g, " ").trim()
  if (single.length <= max) return single
  return `${single.slice(0, max - 1).trimEnd()}…`
}

function isNativeSubagentTool(tool: ToolCallData): boolean {
  if (!tool.name || teamTool(tool.name)) return false
  if (NATIVE_SUBAGENT_TOOL_NAME.test(tool.name)) {
    const input = parseInputRecord(tool.input)
    const action = readString(input, "action", "tool")
    if (action && CODEX_NON_SPAWN_COLLAB_ACTION.test(action)) return false
    return true
  }
  return tool.kind === "collab_agent_tool_call"
}

function statusFromToolAndTask(input: {
  readonly toolState?: string
  readonly toolError?: string
  readonly taskStatus?: string
  readonly hasTaskStart?: boolean
  readonly parentTurnRunning?: boolean
}): { readonly signal: CompactStatus; readonly label: string } {
  if (
    input.taskStatus === "failed" ||
    input.toolState === "output-error" ||
    input.toolError
  ) {
    return { signal: "error", label: "Failed" }
  }
  if (input.taskStatus === "stopped" || input.taskStatus === "cancelled") {
    return { signal: "idle", label: "Stopped" }
  }
  if (
    input.taskStatus === "completed" ||
    input.toolState === "output-available"
  ) {
    return { signal: "done", label: "Done" }
  }
  if (
    input.toolState === "input-streaming" ||
    input.toolState === "input-available" ||
    input.hasTaskStart
  ) {
    // If the parent turn has already finished without delivering a terminal
    // subagent event, do not leave a stale spinning "Working" badge forever.
    if (input.parentTurnRunning === false) {
      return { signal: "done", label: "Done" }
    }
    return { signal: "working", label: "Working" }
  }
  return { signal: "idle", label: "Idle" }
}

interface TaskLifecycle {
  readonly key: string
  readonly taskId?: string
  readonly agentId?: string
  readonly parentToolId?: string
  description?: string
  summary?: string
  lastToolName?: string
  taskType?: string
  status?: string
  startedAtIso?: string
  updatedAtIso?: string
  finishedAtIso?: string
  tokens?: number
  providerKind?: string
}

function formatRoleLabel(raw: string): string {
  const cleaned = raw.replace(/^[/\\]+/, "").trim()
  if (!cleaned) return "Sub Agent"
  if (cleaned.includes("/")) {
    const tail = cleaned.split("/").filter(Boolean).at(-1)
    if (tail) return tail
  }
  return cleaned
}

function collectThreadTools(
  messages: readonly ChatThread["messages"][number][],
  activities: readonly ThreadActivity[],
  streamingTools: readonly ToolCall[]
) {
  const toolsById = new Map<string, ToolCallData>()
  const toolOrder: string[] = []
  const putTool = (tool: ToolCallData | ActivityTool) => {
    if (!tool?.id) return
    const prev = toolsById.get(tool.id)
    if (!prev) {
      toolOrder.push(tool.id)
      toolsById.set(tool.id, tool)
      return
    }
    toolsById.set(tool.id, {
      ...prev,
      ...tool,
      input:
        tool.input !== undefined &&
        !(
          typeof tool.input === "object" &&
          tool.input !== null &&
          !Array.isArray(tool.input) &&
          Object.keys(tool.input as Record<string, unknown>).length === 0
        )
          ? tool.input
          : prev.input,
      output: tool.output !== undefined ? tool.output : prev.output,
      error: tool.error ?? prev.error,
      startedAt: prev.startedAt ?? tool.startedAt,
      completedAt: tool.completedAt ?? prev.completedAt,
      durationMs: tool.durationMs ?? prev.durationMs,
      parentToolId: tool.parentToolId ?? prev.parentToolId,
      agentId: tool.agentId ?? prev.agentId,
      taskId: tool.taskId ?? prev.taskId,
      providerKind: tool.providerKind ?? prev.providerKind,
    })
  }

  for (const message of messages) {
    if (!message.toolCalls?.length) continue
    for (const tc of message.toolCalls) {
      putTool({
        ...tc,
        startedAt: tc.startedAt ?? message.createdAt,
      })
    }
  }
  if (activities.length) {
    for (const tc of buildActivityTools([...activities])) {
      putTool(tc)
    }
  }
  for (const tc of streamingTools) {
    putTool(tc)
  }
  return { toolsById, toolOrder }
}

function collectTaskLifecycles(activities: readonly ThreadActivity[]) {
  const tasksByKey = new Map<string, TaskLifecycle>()
  const taskByParentToolId = new Map<string, TaskLifecycle>()
  const taskByAgentId = new Map<string, TaskLifecycle>()

  for (const activity of activities) {
    if (
      activity.kind !== "task.started" &&
      activity.kind !== "task.progress" &&
      activity.kind !== "task.completed"
    ) {
      continue
    }
    const payload = asRecord(activity.payload)
    const taskId = readString(payload, "taskId", "task_id")
    const agentId = readString(payload, "agentId", "agent_id")
    const parentToolId = readString(payload, "parentToolId", "parent_tool_id")
    const taskType = readString(payload, "taskType", "task_type")
    const providerKind = readString(payload, "providerKind", "provider_kind")
    // Skip non-subagent task updates (e.g. Claude API retry progress notices).
    if (!parentToolId && !agentId && taskType !== "subagent") continue
    if (taskType === "api_retry") continue

    const key = parentToolId || agentId || taskId || activity.id
    let life =
      (parentToolId ? taskByParentToolId.get(parentToolId) : undefined) ??
      (agentId ? taskByAgentId.get(agentId) : undefined) ??
      tasksByKey.get(key)
    if (!life) {
      life = {
        key,
        taskId,
        agentId,
        parentToolId,
        taskType,
        providerKind,
        startedAtIso: activity.createdAt,
        updatedAtIso: activity.createdAt,
      }
      tasksByKey.set(key, life)
    }
    if (parentToolId) taskByParentToolId.set(parentToolId, life)
    if (agentId) taskByAgentId.set(agentId, life)
    if (taskId && !taskByAgentId.has(taskId)) taskByAgentId.set(taskId, life)

    life.updatedAtIso = activity.createdAt
    const detail = readString(payload, "detail", "description")
    const summary = readString(payload, "summary")
    const lastToolName = readString(payload, "lastToolName", "last_tool_name")
    const tokens = readTokens(payload?.usage)
    if (tokens !== undefined) life.tokens = tokens
    if (lastToolName) life.lastToolName = lastToolName

    if (activity.kind === "task.started") {
      life.startedAtIso = life.startedAtIso ?? activity.createdAt
      if (detail) life.description = detail
    } else if (activity.kind === "task.progress") {
      if (summary) life.summary = summary
      else if (detail && detail !== "Working") life.summary = detail
    } else if (activity.kind === "task.completed") {
      life.status = readString(payload, "status") ?? "completed"
      life.finishedAtIso = activity.createdAt
      if (summary) life.summary = summary
      else if (detail) life.summary = detail
    }
  }
  return { tasksByKey, taskByParentToolId, taskByAgentId }
}

/**
 * Pure, deterministic projection of native CLI subagents for one thread from
 * persisted message tool calls, live streaming tools, and thread activities.
 */
export function extractNativeSubagents(input: {
  readonly threadId: string
  readonly messages?: readonly ChatThread["messages"][number][]
  readonly streamingTools?: readonly ToolCall[]
  readonly activities?: readonly ThreadActivity[]
  readonly parentTurnRunning?: boolean
  readonly fallbackCreatedAt?: string
  readonly fallbackModelId?: string
  readonly fallbackProviderKind?: string
}): NativeSubagent[] {
  const {
    threadId,
    messages = [],
    streamingTools = [],
    activities = [],
    parentTurnRunning,
    fallbackCreatedAt,
    fallbackModelId,
    fallbackProviderKind,
  } = input

  // 1. Collect all deduplicated tool calls (persisted messages -> activities -> live stream).
  const { toolsById, toolOrder } = collectThreadTools(
    messages,
    activities,
    streamingTools
  )

  // 2. Collect `task.started` / `task.progress` / `task.completed` lifecycles from activities.
  const { tasksByKey, taskByParentToolId, taskByAgentId } =
    collectTaskLifecycles(activities)

  // 3. Index nested child tool calls by parentToolId and by agentId.
  const nestedByParentTool = new Map<string, NativeSubagentStep[]>()
  const nestedByAgentId = new Map<string, NativeSubagentStep[]>()
  const pushStep = (
    map: Map<string, NativeSubagentStep[]>,
    key: string,
    tool: ToolCallData
  ) => {
    const rawState = toolStepState(tool)
    const stepState =
      rawState === "failed"
        ? "failed"
        : rawState === "complete"
          ? "done"
          : "running"
    const list = map.get(key) ?? []
    list.push({
      id: tool.id,
      name: tool.title || tool.name,
      state: stepState,
      durationMs: tool.durationMs,
      createdAt: tool.startedAt,
    })
    map.set(key, list)
  }

  const launcherTools: ToolCallData[] = []
  for (const id of toolOrder) {
    const tool = toolsById.get(id)!
    if (isNativeSubagentTool(tool)) {
      launcherTools.push(tool)
    } else {
      if (tool.parentToolId)
        pushStep(nestedByParentTool, tool.parentToolId, tool)
      if (tool.agentId) pushStep(nestedByAgentId, tool.agentId, tool)
    }
  }

  // 4. Build unified NativeSubagent rows (launcher tools first, then orphan Codex subAgentActivity tasks).
  const results: NativeSubagent[] = []
  const consumedTasks = new Set<TaskLifecycle>()
  let unnamedIndex = 0

  for (const tool of launcherTools) {
    const inputRec = parseInputRecord(tool.input)
    const outputRec = asRecord(tool.output)
    const receivers = [
      ...readStringArray(inputRec, "receiverThreadIds", "receiver_thread_ids"),
      ...readStringArray(outputRec, "receiverThreadIds", "receiver_thread_ids"),
    ]
    const singleReceiver =
      readString(outputRec, "agent_id", "agentId", "thread_id", "threadId") ??
      receivers[0]
    const agentTask = singleReceiver
      ? taskByAgentId.get(singleReceiver)
      : undefined
    const linkedTask = taskByParentToolId.get(tool.id) ?? agentTask
    if (linkedTask) consumedTasks.add(linkedTask)

    const nested =
      nestedByParentTool.get(tool.id) ??
      (singleReceiver ? nestedByAgentId.get(singleReceiver) : undefined) ??
      []
    const rawRole = readString(
      inputRec,
      "role",
      "subagent_type",
      "agent_type",
      "type"
    )
    const rawName = readString(inputRec, "name")
    const rawDesc = readString(inputRec, "description")
    const rawPrompt = readString(inputRec, "prompt", "message", "task")
    const title =
      (rawName && formatRoleLabel(rawName)) ||
      (rawRole && formatRoleLabel(rawRole)) ||
      (linkedTask?.description && formatRoleLabel(linkedTask.description)) ||
      (rawDesc && clipText(rawDesc, 48)) ||
      `Subagent ${++unnamedIndex}`
    const role = rawRole ? formatRoleLabel(rawRole) : "Sub Agent"
    const state = toolStepState(tool)
    // Codex's spawn call and a background launch end at once; the task then
    // says when the agent is done.
    const taskOpen =
      parentTurnRunning !== false &&
      Boolean(linkedTask && !linkedTask.finishedAtIso) &&
      (linkedTask === agentTask || inputRec?.run_in_background === true)
    const normalizedToolState =
      state === "failed"
        ? "output-error"
        : state === "complete" && !taskOpen
          ? "output-available"
          : "input-available"
    const { signal, label } = statusFromToolAndTask({
      toolState: normalizedToolState,
      toolError: tool.error,
      taskStatus: linkedTask?.status,
      hasTaskStart: Boolean(linkedTask),
      parentTurnRunning,
    })
    const activeNested =
      signal === "working"
        ? [...nested].reverse().find((step) => step.state === "running")
        : undefined
    const detail = clipText(
      tool.error ||
        (activeNested ? `Running ${activeNested.name}` : undefined) ||
        (signal === "working" &&
        linkedTask?.lastToolName &&
        !linkedTask.finishedAtIso
          ? `Using ${linkedTask.lastToolName}`
          : undefined) ||
        linkedTask?.summary ||
        rawDesc ||
        rawPrompt ||
        (nested.length
          ? `${nested.length} ${nested.length === 1 ? "tool call" : "tool calls"}`
          : undefined)
    )

    const createdAt =
      tool.startedAt ??
      linkedTask?.startedAtIso ??
      fallbackCreatedAt ??
      new Date().toISOString()
    const finishedAtIso = taskOpen
      ? undefined
      : (tool.completedAt ?? linkedTask?.finishedAtIso)
    const updatedAt = finishedAtIso ?? linkedTask?.updatedAtIso ?? createdAt
    const startedAt = parseTimestamp(createdAt)
    const finishedAt = parseTimestamp(finishedAtIso)
    const durationMs =
      (taskOpen ? undefined : tool.durationMs) ??
      (startedAt !== undefined &&
      finishedAt !== undefined &&
      finishedAt >= startedAt
        ? finishedAt - startedAt
        : null)

    const modelId =
      readString(inputRec, "model", "modelId", "model_id") ?? fallbackModelId
    const providerKind =
      tool.providerKind ?? linkedTask?.providerKind ?? fallbackProviderKind

    results.push({
      id: `${threadId}::subagent::${tool.id}`,
      key: tool.id,
      parentThreadId: threadId,
      toolId: tool.id,
      agentId: singleReceiver ?? linkedTask?.agentId ?? linkedTask?.taskId,
      title,
      role,
      detail,
      prompt: rawPrompt,
      modelId,
      providerKind,
      signal,
      statusLabel: label,
      createdAt,
      updatedAt,
      startedAt,
      finishedAt,
      durationMs,
      nestedTools: nested,
      tokens: linkedTask?.tokens,
      error: tool.error,
      output: readOutputText(tool.output) ?? linkedTask?.summary,
    })
  }

  // 5. Add Codex `subAgentActivity` tasks that had no matching launcher tool call.
  for (const life of tasksByKey.values()) {
    if (consumedTasks.has(life)) continue
    const nested =
      (life.parentToolId
        ? nestedByParentTool.get(life.parentToolId)
        : undefined) ??
      (life.agentId ? nestedByAgentId.get(life.agentId) : undefined) ??
      []
    const title = life.description
      ? formatRoleLabel(life.description)
      : `Subagent ${++unnamedIndex}`
    const { signal, label } = statusFromToolAndTask({
      taskStatus: life.status,
      hasTaskStart: true,
      parentTurnRunning,
    })
    const activeNested =
      signal === "working"
        ? [...nested].reverse().find((step) => step.state === "running")
        : undefined
    const detail = clipText(
      (activeNested ? `Running ${activeNested.name}` : undefined) ||
        life.summary ||
        (nested.length
          ? `${nested.length} ${nested.length === 1 ? "tool call" : "tool calls"}`
          : life.description)
    )
    const createdAt =
      life.startedAtIso ?? fallbackCreatedAt ?? new Date().toISOString()
    const updatedAt = life.finishedAtIso ?? life.updatedAtIso ?? createdAt
    const startedAt = parseTimestamp(createdAt)
    const finishedAt = parseTimestamp(life.finishedAtIso)
    const durationMs =
      startedAt !== undefined &&
      finishedAt !== undefined &&
      finishedAt >= startedAt
        ? finishedAt - startedAt
        : null

    results.push({
      id: `${threadId}::subagent::${life.key}`,
      key: life.key,
      parentThreadId: threadId,
      toolId: life.parentToolId,
      agentId: life.agentId ?? life.taskId,
      title,
      role: "Sub Agent",
      detail,
      modelId: fallbackModelId,
      providerKind: life.providerKind ?? fallbackProviderKind,
      signal,
      statusLabel: label,
      createdAt,
      updatedAt,
      startedAt,
      finishedAt,
      durationMs,
      nestedTools: nested,
      tokens: life.tokens,
      output: life.summary,
    })
  }

  return results
}

const EMPTY_SUBAGENTS: readonly NativeSubagent[] = []

function subagentsFingerprint(items: readonly NativeSubagent[]): string {
  if (!items.length) return ""
  return items
    .map(
      (s) =>
        `${s.id}|${s.title}|${s.signal}|${s.detail}|${s.modelId ?? ""}|${s.nestedTools.length}|${s.durationMs ?? ""}|${s.updatedAt}`
    )
    .join("\n")
}

/**
 * Memoized selector for a single thread's native subagents (used in Agent Overview).
 */
export function useThreadNativeSubagents(
  threadId: string | null | undefined
): readonly NativeSubagent[] {
  const thread = useThreadById(threadId ?? null)
  const settings = useChatStore((s) =>
    threadId ? s.settingsByThread?.[threadId] : undefined
  )
  const activities = useThreadActivities(threadId ?? null)
  const stream = useChatStore(
    useShallow((s) => {
      const live = threadId ? getThreadStream(s, threadId) : null
      return {
        isStreaming: Boolean(live?.isStreaming),
        streamingTools: live?.streamingTools,
        streamingModelId: live?.streamingModelId ?? null,
      }
    })
  )
  return useMemo(() => {
    if (!threadId || !thread) return EMPTY_SUBAGENTS
    const extracted = extractNativeSubagents({
      threadId,
      messages: thread.messages,
      streamingTools: stream?.streamingTools,
      activities,
      parentTurnRunning: Boolean(
        stream?.isStreaming || thread.session?.activeTurnId
      ),
      fallbackCreatedAt: thread.updatedAt || thread.createdAt,
      fallbackModelId:
        stream?.streamingModelId ||
        settings?.selectedModel ||
        thread.settings?.selectedModel ||
        undefined,
      fallbackProviderKind: thread.session?.providerKind ?? undefined,
    })
    return extracted.length ? extracted : EMPTY_SUBAGENTS
  }, [threadId, thread, settings, activities, stream])
}

/** Text, reasoning and plan deltas replace the stream object but leave these
 * fields alone. Check just the live streams before walking the chat history. */
function sameSubagentStreams(
  previous: ChatState["streamingByThread"] | undefined,
  current: ChatState["streamingByThread"]
): boolean {
  if (previous === current) return true
  if (!previous) return false
  const ids = Object.keys(current)
  if (ids.length !== Object.keys(previous).length) return false
  for (const id of ids) {
    const before = previous[id]
    const after = current[id]
    if (
      !before ||
      before.streamingTools !== after.streamingTools ||
      before.isStreaming !== after.isStreaming ||
      before.streamingModelId !== after.streamingModelId
    ) {
      return false
    }
  }
  return true
}

function createSubagentSelector() {
  let lastThreads: readonly ChatThread[] | undefined
  let lastActivities: ChatState["activitiesByThread"] | undefined
  let lastStreams: ChatState["streamingByThread"] | undefined
  let lastSettings: ChatState["settingsByThread"] | undefined
  let snapshot = new Map<string, readonly NativeSubagent[]>()
  const cache = new Map<
    string,
    {
      messages: ChatThread["messages"]
      activities: ThreadActivity[] | undefined
      tools: ToolCall[] | undefined
      running: boolean
      modelId: string | undefined
      providerKind: string | undefined
      fallbackCreatedAt: string
      fingerprint: string
      items: readonly NativeSubagent[]
    }
  >()

  return (s: ChatState, threads: readonly ChatThread[]) => {
    if (
      threads === lastThreads &&
      lastActivities === s.activitiesByThread &&
      lastSettings === s.settingsByThread &&
      sameSubagentStreams(lastStreams, s.streamingByThread)
    ) {
      lastStreams = s.streamingByThread
      return snapshot
    }

    const out = new Map<string, readonly NativeSubagent[]>()
    const seen = new Set<string>()
    for (const thread of threads) {
      const { id, messages } = thread
      const stream = s.streamingByThread[id]
      const activities = s.activitiesByThread[id]
      const tools = stream?.streamingTools
      // Most saved chats are unloaded. They need no extraction or cache entry.
      if (!messages.length && !activities?.length && !tools?.length) continue
      seen.add(id)
      const running = Boolean(
        stream?.isStreaming || thread.session?.activeTurnId
      )
      const modelId =
        (stream?.isStreaming ? stream.streamingModelId : null) ||
        s.settingsByThread[id]?.selectedModel ||
        thread.settings?.selectedModel ||
        undefined
      const providerKind = thread.session?.providerKind ?? undefined
      const fallbackCreatedAt = thread.updatedAt || thread.createdAt
      const prev = cache.get(id)
      if (
        prev &&
        prev.messages === messages &&
        prev.activities === activities &&
        prev.tools === tools &&
        prev.running === running &&
        prev.modelId === modelId &&
        prev.providerKind === providerKind &&
        prev.fallbackCreatedAt === fallbackCreatedAt
      ) {
        if (prev.items.length) out.set(id, prev.items)
        continue
      }

      const extracted = extractNativeSubagents({
        threadId: id,
        messages,
        streamingTools: tools,
        activities,
        parentTurnRunning: running,
        fallbackCreatedAt,
        fallbackModelId: modelId,
        fallbackProviderKind: providerKind,
      })
      const fp = subagentsFingerprint(extracted)
      const items =
        prev && prev.fingerprint === fp
          ? prev.items
          : extracted.length
            ? extracted
            : EMPTY_SUBAGENTS
      cache.set(id, {
        messages,
        activities,
        tools,
        running,
        modelId,
        providerKind,
        fallbackCreatedAt,
        fingerprint: fp,
        items,
      })
      if (items.length) out.set(id, items)
    }
    for (const key of cache.keys()) {
      if (!seen.has(key)) cache.delete(key)
    }
    lastThreads = threads
    lastActivities = s.activitiesByThread
    lastStreams = s.streamingByThread
    lastSettings = s.settingsByThread
    if (!shallow(snapshot, out)) snapshot = out
    return snapshot
  }
}

/** Subscribe to the resulting rows so unrelated tool events do not rerender
 * the entire sidebar or Fleet directory. */
export function useNativeSubagentsByThread(
  threads: readonly ChatThread[]
): ReadonlyMap<string, readonly NativeSubagent[]> {
  const [select] = useState(createSubagentSelector)
  return useChatStore((s) => select(s, threads))
}
