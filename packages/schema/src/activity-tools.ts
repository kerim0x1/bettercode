/**
 * The tool steps of a turn, built from the thread's activities
 * (`tool.started`, `tool.updated`, `tool.completed`, `tool.failed`). The
 * desktop transcript and the phone app's live reply both show these, so a
 * step looks the same in both while it runs and after it finished.
 */

import { asRecord, nonEmptyString, readString } from "./json-read"
import { providerKindFromDriver } from "./provider-kind"
import type { ThreadActivity, ToolCall } from "./domain"
import { extractToolOutputText, isGenericToolName } from "./tool-activity"

import {
  completedToolOutput,
  explicitToolInput,
  toolCallTimestamp,
  toolCompletionError,
  toolFailureText,
  updatedToolOutput,
} from "./tool-lifecycle"

export * from "./tool-lifecycle"

export type ActivityTool = Omit<ToolCall, "state"> & { state?: string }

export type ToolPhase =
  | "started"
  | "updated"
  | "completed"
  | "failed"
  | "denied"

export function providerToolId(payload: Record<string, unknown>) {
  return readString(
    payload,
    "tool_id",
    "toolId",
    "toolUseId",
    "tool_use_id",
    "call_id",
    "callId",
    "item_id",
    "itemId",
    "id"
  )
}

/** One reducer for the durable transcript, activity replay and desktop stream. */
export function applyToolObservation(
  current: ToolCall | undefined,
  phase: ToolPhase,
  payload: Record<string, unknown>,
  context: {
    id: string
    now: string
    turnId?: string
    providerKind?: string
    providerInstanceId?: string
  }
): ToolCall {
  const terminal =
    phase === "completed" || phase === "failed" || phase === "denied"
  if (!terminal && current?.completedAt) return current
  const data = asRecord(payload.data)
  const title = nonEmptyString(payload.title)
  const itemType = readString(payload, "itemType", "item_type")
  const kind = nonEmptyString(data.kind) ?? nonEmptyString(payload.kind)
  // Once known, the tool name is stable. A later ACP title can be a search
  // pattern or the path being read and changes throughout the call.
  const name =
    current && !isGenericToolName(current.name)
      ? current.name
      : (readString(payload, "tool_name", "toolName", "tool", "name") ??
        readString(data, "toolName", "tool_name") ??
        title ??
        itemType ??
        current?.name ??
        "unknown")
  const observedAt =
    toolCallTimestamp(payload.at ?? payload.createdAt ?? payload.created_at) ??
    context.now
  const startedAt =
    current?.startedAt ??
    toolCallTimestamp(payload.started_at ?? payload.startedAt) ??
    observedAt
  const tool: ToolCall = {
    ...current,
    id: context.id,
    name,
    ...(title ? { title } : {}),
    ...(kind && kind !== itemType && !kind.startsWith("tool:") ? { kind } : {}),
    input: explicitToolInput(payload) ?? current?.input ?? {},
    providerKind:
      providerKindFromActivityPayload(payload) ??
      current?.providerKind ??
      context.providerKind,
    providerInstanceId:
      readString(payload, "providerInstanceId", "provider_instance_id") ??
      current?.providerInstanceId ??
      context.providerInstanceId,
    turnId: context.turnId ?? current?.turnId,
    ...activityCorrelationFields(payload, current),
    startedAt,
    state: "input-available",
  }
  if (phase === "updated") {
    // tool.progress reports a status, mirrored into output_delta for older
    // clients. Mixing that text into the log would corrupt the next chunk.
    const progress = readString(payload, "progress", "summary")
    if (
      progress &&
      (payload.progress || payload.toolUseId || payload.tool_use_id)
    ) {
      tool.progress = progress.slice(0, 512)
    } else {
      tool.output = updatedToolOutput(current?.output, payload)
    }
  }
  if (terminal) {
    delete tool.progress
    delete tool.outcomeUnknown
    tool.output =
      completedToolOutput(current?.output, payload) ??
      payload.data ??
      payload.content
    tool.completedAt =
      toolCallTimestamp(payload.completed_at ?? payload.completedAt) ??
      observedAt
    tool.error =
      phase === "denied"
        ? (readString(payload, "reason", "detail") ?? "Tool denied")
        : (toolCompletionError(payload) ??
          (phase === "failed"
            ? (toolFailureText(tool.output) ?? "Tool failed")
            : undefined))
    tool.durationMs = toolDurationMs(startedAt, tool.completedAt)
    tool.state = tool.error ? "output-error" : "output-available"
  }
  return tool
}

export function groupToolActivitiesByTurn(activities: ThreadActivity[]) {
  const groups = new Map<string, ThreadActivity[]>()
  for (const activity of activities) {
    if (!activity.turnId) continue
    if (!activity.kind.startsWith("tool.")) continue
    if (isPlanBoundaryToolActivity(activity)) continue
    const existing = groups.get(activity.turnId) ?? []
    existing.push(activity)
    groups.set(activity.turnId, existing)
  }
  return groups
}

export function buildActivityTools(
  activities: ThreadActivity[]
): ActivityTool[] {
  const byId = new Map<string, ToolCall>()
  const activeFallbackIds = new Map<string, string>()
  for (const activity of [...activities].sort(compareActivities)) {
    const payload = asRecord(activity.payload)
    const explicitToolId = providerToolId(payload)
    const scope = JSON.stringify([activity.threadId, activity.turnId])
    const fallback = explicitToolId
      ? undefined
      : fallbackToolLifecycleKey(activity, payload)
    const fallbackKey = fallback ? scope + fallback : undefined
    const toolId =
      explicitToolId ??
      (fallbackKey && activeFallbackIds.get(fallbackKey)) ??
      activity.id
    const key = scope + toolId
    const current = byId.get(key)
    const denied = activity.kind === "tool.denied"
    const terminal =
      denied ||
      activity.kind === "tool.completed" ||
      activity.kind === "tool.failed"
    // A standalone refusal already has its own activity. Only settle a call
    // when the provider actually started one.
    if (denied && !current) continue
    if (
      !terminal &&
      activity.kind !== "tool.started" &&
      activity.kind !== "tool.updated"
    )
      continue
    if (!terminal && current?.completedAt) continue
    if (fallbackKey) {
      if (terminal) activeFallbackIds.delete(fallbackKey)
      else activeFallbackIds.set(fallbackKey, toolId)
    }
    const phase =
      activity.kind === "tool.started"
        ? "started"
        : activity.kind === "tool.updated"
          ? "updated"
          : denied
            ? "denied"
            : activity.kind === "tool.failed"
              ? "failed"
              : "completed"
    const tool = applyToolObservation(current, phase, payload, {
      id: toolId,
      now: activity.createdAt,
      turnId: activity.turnId ?? undefined,
      providerInstanceId: activity.providerInstanceId ?? undefined,
    })
    byId.set(key, tool)
  }
  // Compute previews once per call, even for thousands of stdout chunks.
  return [...byId.values()].map((tool) =>
    tool.output !== undefined || tool.completedAt
      ? { ...tool, ...summarizeOutput(tool.output) }
      : tool
  )
}

export function activityCorrelationFields(
  payload: Record<string, unknown>,
  previous?: Partial<ActivityTool>
) {
  return {
    sessionId:
      readString(payload, "sessionId", "session_id") ?? previous?.sessionId,
    taskId: readString(payload, "taskId", "task_id") ?? previous?.taskId,
    parentTaskId:
      readString(payload, "parentTaskId", "parent_task_id") ??
      previous?.parentTaskId,
    agentId: readString(payload, "agentId", "agent_id") ?? previous?.agentId,
    parentAgentId:
      readString(payload, "parentAgentId", "parent_agent_id") ??
      previous?.parentAgentId,
    parentToolId:
      readString(payload, "parentToolId", "parent_tool_id") ??
      previous?.parentToolId,
  }
}

export function providerKindFromActivityPayload(
  payload: Record<string, unknown>
): string | undefined {
  return providerKindFromDriver(
    nonEmptyString(payload.providerKind) ??
      nonEmptyString(payload.provider_kind) ??
      nonEmptyString(payload.provider)
  )
}

export function providerInstanceIdFromActivityPayload(
  activity: ThreadActivity,
  payload: Record<string, unknown>
): string | undefined {
  return (
    nonEmptyString(payload.providerInstanceId) ??
    nonEmptyString(payload.provider_instance_id) ??
    nonEmptyString(activity.providerInstanceId)
  )
}

export function compareActivities(a: ThreadActivity, b: ThreadActivity) {
  const aSeq =
    typeof a.sequence === "number" ? a.sequence : Number.NEGATIVE_INFINITY
  const bSeq =
    typeof b.sequence === "number" ? b.sequence : Number.NEGATIVE_INFINITY
  if (aSeq !== bSeq) return aSeq - bSeq
  const created = a.createdAt.localeCompare(b.createdAt)
  if (created !== 0) return created
  return a.id.localeCompare(b.id)
}

function isPlanBoundaryToolActivity(activity: ThreadActivity): boolean {
  const payload = asRecord(activity.payload)
  const toolName =
    nonEmptyString(payload.toolName) ??
    nonEmptyString(payload.tool_name) ??
    nonEmptyString(payload.tool) ??
    nonEmptyString(payload.name)
  if ((toolName ?? "").toLowerCase() === "exitplanmode") return true
  const detail =
    nonEmptyString(payload.detail) ??
    nonEmptyString(payload.output_delta) ??
    nonEmptyString(payload.delta)
  return Boolean(detail?.startsWith("ExitPlanMode:"))
}

function fallbackToolLifecycleKey(
  activity: ThreadActivity,
  payload: Record<string, unknown>
): string | undefined {
  if (
    activity.kind !== "tool.updated" &&
    activity.kind !== "tool.completed" &&
    activity.kind !== "tool.failed"
  ) {
    return undefined
  }
  const parts = [
    nonEmptyString(payload.itemType) ?? nonEmptyString(payload.item_type),
    nonEmptyString(payload.title),
    nonEmptyString(payload.toolName) ??
      nonEmptyString(payload.tool_name) ??
      nonEmptyString(payload.tool),
    nonEmptyString(payload.detail),
    nonEmptyString(payload.summary) ?? activity.summary,
  ]
    .map((part) => normalizeLifecycleKeyPart(part))
    .filter((part): part is string => Boolean(part))
  return parts.length > 0 ? parts.join("\u0000") : undefined
}

function normalizeLifecycleKeyPart(
  value: string | undefined
): string | undefined {
  const normalized = value?.trim().toLowerCase().replace(/\s+/g, " ")
  return normalized && normalized.length > 0 ? normalized : undefined
}

function stringPreview(value: unknown): string {
  if (typeof value === "string") return value
  if (value === null || value === undefined) return ""
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function summarizeOutput(output: unknown) {
  // Show the result's text (file lines, stdout, matches), not the envelope
  // the provider wrapped it in. Only a result without any text falls back
  // to its JSON.
  const text = extractToolOutputText(output) ?? stringPreview(output)
  const truncated = text.length > 16_000
  const outputPreview = truncated ? text.slice(0, 16_000) : text
  return {
    outputPreview,
    outputTruncated: truncated,
    outputBytes: text.length,
    outputLineCount: text ? text.split(/\r?\n/).length : 0,
  }
}

function toolDurationMs(startedAt: string | undefined, completedAt: string) {
  if (!startedAt) return undefined
  const start = Date.parse(startedAt)
  const end = Date.parse(completedAt)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return undefined
  return Math.max(0, end - start)
}
