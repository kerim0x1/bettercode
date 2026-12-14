/**
 * Provider tool observations share these rules on the journal, activity and
 * live chat paths. A provider can send any subset of start, update and result.
 */
import type { ToolCall } from "./domain"
import { asRecord, readString } from "./json-read"

export function toolFailureText(value: unknown, depth = 0): string | undefined {
  if (typeof value === "string") return value.trim() || undefined
  if (value === null || typeof value !== "object" || depth > 3) return undefined
  const data = asRecord(value)
  for (const key of ["message", "error", "stderr", "errorMessage", "detail"]) {
    const text = toolFailureText(data[key], depth + 1)
    if (text) return text
  }
  const exitCode = data.exit_code ?? data.exitCode
  return typeof exitCode === "number" && exitCode !== 0
    ? `Command exited with code ${exitCode}.`
    : undefined
}

export function toolCompletionError(
  payload: Record<string, unknown>
): string | undefined {
  const item = asRecord(payload.item)
  const data = asRecord(payload.data ?? item.data)
  const status = (
    readString(payload, "status", "state") ??
    readString(item, "status") ??
    readString(data, "status")
  )?.toLowerCase()
  const explicit = toolFailureText(
    payload.error ?? payload.errorMessage ?? item.error
  )
  if (explicit) return explicit
  switch (status) {
    case "declined":
    case "denied":
    case "rejected":
      return readString(payload, "reason") ?? "Tool denied"
    case "cancelled":
    case "canceled":
    case "aborted":
    case "interrupted":
      return readString(payload, "reason") ?? "Tool cancelled"
    case "failed":
    case "error":
      return (
        toolFailureText(data.error) ??
        toolFailureText(payload.output) ??
        readString(payload, "detail") ??
        "Tool failed"
      )
  }
  return undefined
}

// A result can contain the final arguments even if no start was delivered.
// Never substitute unstructured result metadata for missing arguments.
export function explicitToolInput(payload: Record<string, unknown>): unknown {
  const item = asRecord(payload.item)
  const data = asRecord(payload.data ?? item.data)
  return (
    payload.input ??
    payload.arguments ??
    payload.args ??
    item.input ??
    data.input ??
    data.rawInput ??
    data.raw_input
  )
}

export function toolCallTimestamp(value: unknown): string | undefined {
  if (typeof value === "string" && Number.isFinite(Date.parse(value)))
    return value
  if (typeof value !== "number" || value <= 0) return undefined
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}

// An item snapshot replaces the entire previous preview. Older ACP rows
// mirror the snapshot into detail without an explicit cumulative flag.
export function isCumulativeToolOutputPayload(
  payload: Record<string, unknown>
): boolean {
  if (typeof payload.cumulative === "boolean") return payload.cumulative
  const delta = payload.output_delta ?? payload.delta
  return (
    typeof delta === "string" && delta.length > 0 && payload.detail === delta
  )
}

export function toolUpdateActivityKey(
  payload: Record<string, unknown>,
  toolId: string | undefined,
  sequence: number
): string | number {
  if (!toolId) return sequence
  const delta = payload.output_delta ?? payload.delta
  if (typeof delta !== "string" || delta.length === 0) return toolId
  return isCumulativeToolOutputPayload(payload) ? toolId : sequence
}

export function updatedToolOutput(
  previous: unknown,
  payload: Record<string, unknown>
): unknown {
  const delta = payload.output_delta ?? payload.delta
  if (typeof delta !== "string") return payload.output ?? previous
  if (isCumulativeToolOutputPayload(payload)) return delta
  return (typeof previous === "string" ? previous : "") + delta
}

export function completedToolOutput(
  previous: unknown,
  payload: Record<string, unknown>
): unknown {
  const result = payload.output ?? payload.result
  if (result === undefined || result === null) return previous
  if (previous !== undefined) {
    // Older bridges use the error or a display-only detail as a result
    // when the process has already sent all of its stdout as deltas.
    if (result === "" || result === payload.error) return previous
    if (typeof result === "object" && !Array.isArray(result)) {
      const keys = Object.keys(result)
      if (
        !keys.length ||
        (keys.length === 1 &&
          keys[0] === "detail" &&
          asRecord(result).detail === payload.detail)
      )
        return previous
    }
  }
  return result
}

/** A failed turn can end without a final event for each pending call. */
export function interruptOpenTools(
  calls: ToolCall[],
  completedAt: string,
  reason: string
): ToolCall[] {
  return calls.map((call) => {
    if (call.state !== "input-available") return call
    const elapsed = Date.parse(completedAt) - Date.parse(call.startedAt ?? "")
    return {
      ...call,
      state: "output-error",
      outcomeUnknown: true,
      progress: undefined,
      completedAt,
      ...(Number.isFinite(elapsed) ? { durationMs: Math.max(0, elapsed) } : {}),
      error: reason,
    }
  })
}

/** Native tool ids are reusable in later turns of the same CLI session. */
export function scopedToolActivityId(
  id: string,
  kind: string,
  turnId: string | null | undefined
): string {
  if (!turnId || !kind.startsWith("tool.")) return id
  return `${id}::turn:${encodeURIComponent(turnId)}`
}
