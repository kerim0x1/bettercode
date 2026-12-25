import type { ProviderRuntimeEvent } from "../../contracts"
import type { CodexNotificationContext } from "./context"
import {
  readOptionalString,
  readItemText,
  readReasoningSummary,
  base,
  readToolId,
  readItemId,
  readTurnId,
  normalizeCodexToolName,
  isCodexToolItem,
  compactCodexToolPayload,
  readToolOutput,
  readToolError,
  normalizeCodexItemType,
  readOptionalNumber,
} from "./shared"

/**
 * Item lifecycle: started, completed, raw responses and in-place updates.
 *
 * Returns the translated events, or null when the notification is not one
 * of this family's.
 */
export function translateItemEvents(
  ctx: CodexNotificationContext
): ProviderRuntimeEvent[] | null {
  const { threadId, method, params } = ctx
  const out: ProviderRuntimeEvent[] = []

  if (method === "item/started" || method === "item/completed") {
    const item = ((params as { item?: Record<string, unknown> }).item ??
      {}) as Record<string, unknown>
    const kind = typeof item.type === "string" ? item.type : "unknown"
    const id = readItemId(item) || readItemId(params) || ""
    const turnId = readTurnId(params)
    if (normalizeCodexItemType(kind) === "sub agent activity") {
      // These are notifications about a child, not tool calls named
      // "started" or "completed". The CLI may emit only item/completed.
      if (method === "item/started") return []
      const taskId = readOptionalString(item, [
        "agentThreadId",
        "agent_thread_id",
      ])
      if (!taskId) return []
      const description = readOptionalString(item, ["agentPath", "agent_path"])
      const fields = {
        ...base(threadId),
        itemId: id,
        turnId,
        agentId: taskId,
        taskId,
      }
      if (item.kind === "started") {
        return [
          {
            ...fields,
            type: "task.started",
            payload: { taskId, taskType: "subagent", description },
          },
        ]
      }
      if (item.kind === "interacted") {
        return [
          {
            ...fields,
            type: "task.progress",
            payload: {
              taskId,
              description: description ?? "Subagent activity",
            },
          },
        ]
      }
      if (
        item.kind === "completed" ||
        item.kind === "interrupted" ||
        item.kind === "failed"
      ) {
        return [
          {
            ...fields,
            type: "task.completed",
            payload: {
              taskId,
              status: item.kind === "interrupted" ? "stopped" : item.kind,
            },
          },
        ]
      }
      return []
    }
    if (normalizeCodexItemType(kind) === "context compaction") {
      return method === "item/started"
        ? []
        : [
            {
              ...base(threadId),
              type: "thread.state.changed",
              turnId,
              payload: { state: "compacted" },
            },
          ]
    }
    if (isCodexToolItem(item)) {
      const input = compactCodexToolPayload(item)
      const timestamp = readOptionalNumber(params, [
        method === "item/started" ? "startedAtMs" : "completedAtMs",
      ])
      const fields = {
        ...base(threadId),
        ...(timestamp !== undefined &&
        Number.isSafeInteger(timestamp) &&
        timestamp > 0 &&
        timestamp <= 8.64e15
          ? { at: timestamp }
          : {}),
        itemId: id || undefined,
        toolId: id || readToolId(item),
        toolName: normalizeCodexToolName(item) || kind,
        turnId,
        ...(input !== undefined ? { input } : {}),
      }
      if (method === "item/started")
        return [{ ...fields, type: "tool.started" }]
      const error = readToolError(item)
      const output = readToolOutput(item)
      return error
        ? [{ ...fields, type: "tool.failed", error, output }]
        : [{ ...fields, type: "tool.completed", output }]
    }
    if (method === "item/started") {
      return [
        {
          ...base(threadId),
          type: "item.started",
          itemId: id,
          turnId,
          kind,
          payload: item,
        },
      ]
    }
    const lowered = kind.toLowerCase()
    if (lowered === "plan" || lowered.includes("plan")) {
      const text = readItemText(item) || readReasoningSummary(item.summary)
      const planItemId = id || readItemId(params)
      if (text)
        out.push({
          ...base(threadId),
          type: "turn.proposed.completed",
          ...(planItemId ? { itemId: planItemId } : {}),
          turnId: readTurnId(params),
          payload: {
            planMarkdown: text,
            ...(planItemId ? { itemId: planItemId, item_id: planItemId } : {}),
          },
        })
    } else if (lowered.includes("agent") || lowered.includes("assistant")) {
      const text = readItemText(item)
      if (text)
        out.push({
          ...base(threadId),
          type: "content.replace",
          streamKind: "assistant_text",
          itemId: id || undefined,
          turnId,
          text,
        })
    } else if (lowered.includes("reasoning")) {
      // `summary` is the standard field when `reasoningSummary: "concise"` is
      // requested, but some Codex CLI builds park the reasoning text in
      // `text`/`content`/`aggregatedText` instead — falling back through
      // `readItemText` keeps the final replace from being silently dropped.
      const text =
        readReasoningSummary(item.summary, "\n\n") || readItemText(item)
      if (text)
        out.push({
          ...base(threadId),
          type: "reasoning.replace",
          streamKind: "reasoning_summary_text",
          itemId: id || undefined,
          turnId,
          text,
        })
    }
    out.push({
      ...base(threadId),
      type: "item.completed",
      itemId: id,
      turnId,
      kind,
      payload: item,
    })
    return out
  }
  if (method === "rawResponseItem/completed") {
    const item = ((params as { item?: Record<string, unknown> }).item ??
      {}) as Record<string, unknown>
    const type = typeof item.type === "string" ? item.type : "unknown"
    out.push({
      ...base(threadId),
      type: "item.completed",
      itemId: readToolId(item),
      kind: `raw:${type}`,
      turnId: readTurnId(params),
      payload: item,
    })
    return out
  }
  if (
    method === "item/updated" ||
    method === "item/reasoning/summaryPartAdded" ||
    method === "item/commandExecution/terminalInteraction"
  ) {
    const item = ((params as { item?: Record<string, unknown> }).item ??
      params) as Record<string, unknown>
    const itemId = readToolId(item)
    const itemType =
      method === "item/reasoning/summaryPartAdded"
        ? "reasoning"
        : method === "item/commandExecution/terminalInteraction"
          ? "command_execution"
          : typeof item.type === "string"
            ? item.type
            : "unknown"
    out.push({
      ...base(threadId),
      type: "item.updated",
      itemId,
      kind: itemType,
      turnId: readTurnId(params),
      payload: {
        itemType,
        ...(typeof item.status === "string" ? { status: item.status } : {}),
        ...(readOptionalString(item, ["title", "name"])
          ? { title: readOptionalString(item, ["title", "name"]) }
          : {}),
        ...(readOptionalString(item, ["detail", "message", "text"])
          ? { detail: readOptionalString(item, ["detail", "message", "text"]) }
          : {}),
        // stdin can contain an interactive password. The command's own
        // start already captured its arguments and its progress needs no echo.
        ...(method === "item/commandExecution/terminalInteraction"
          ? {}
          : { data: params }),
      },
    })
    return out
  }

  return null
}
