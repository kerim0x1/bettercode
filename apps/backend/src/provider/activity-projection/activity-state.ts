import { asRecord, readString } from "@betterc0de/schema"
import { providerToolId } from "@betterc0de/schema/activity-tools"
import type { ThreadActivityProjection } from "../../persistence/projections"
import { boundThreadActivity, truncateInlineText } from "./output-bounds"

/** Rows that carry whole diffs; the transcript shows only their label. */
const DIFF_KINDS: ReadonlySet<string> = new Set([
  "turn.diff.updated",
  "checkpoint.captured",
])
const USAGE_KIND = "context-window.updated"

const OUTLINE_TEXT_MAX_CHARS = 300
const OUTLINE_MAX_ITEMS = 50
const OUTLINE_MAX_DEPTH = 6

/**
 * What a chat needs to know of its older activities before it has read them
 * (`GET /threads/:id/activities?kinds=state`): requests, plans, tasks and
 * sub-agent calls whole; every other tool call, and each diff, as an outline
 * that keeps its ids, name and status but cuts long text; of the context
 * usage only the latest. Takes and returns rows oldest first.
 */
export function threadActivityState(
  rows: readonly ThreadActivityProjection[]
): ThreadActivityProjection[] {
  const latestUsage = rows.filter((row) => row.kind === USAGE_KIND).at(-1)
  const agentToolIds = new Set(
    rows.filter(isAgentCall).map((row) => providerToolId(asRecord(row.payload)))
  )
  return rows
    .filter((row) => row.kind !== USAGE_KIND || row === latestUsage)
    .map((row) => {
      if (DIFF_KINDS.has(row.kind)) return outlineActivity(row)
      if (!row.kind.startsWith("tool.") || isAgentCall(row))
        return boundThreadActivity(row)
      const toolId = providerToolId(asRecord(row.payload))
      return toolId !== undefined && agentToolIds.has(toolId)
        ? boundThreadActivity(row)
        : outlineActivity(row)
    })
}

/** Loose on purpose: a call taken for a sub-agent's is only sent whole. */
function isAgentCall(row: ThreadActivityProjection): boolean {
  if (!row.kind.startsWith("tool.")) return false
  const payload = asRecord(row.payload)
  const data = asRecord(payload.data)
  return [
    readString(payload, "tool_name", "toolName", "tool", "name"),
    readString(payload, "itemType", "item_type"),
    readString(payload, "title"),
    readString(data, "toolName", "tool_name", "kind"),
  ].some((name) => name !== undefined && /agent|task/i.test(name))
}

function outlineActivity(
  row: ThreadActivityProjection
): ThreadActivityProjection {
  const payload = asRecord(row.payload)
  const outline = asRecord(cutLongValues(payload, 0))
  return {
    ...row,
    summary: truncateInlineText(row.summary, OUTLINE_TEXT_MAX_CHARS),
    payload:
      outline.output === payload.output
        ? outline
        : { ...outline, outputTruncated: true },
  }
}

/** The same value when nothing in it had to be cut. */
function cutLongValues(value: unknown, depth: number): unknown {
  if (typeof value === "string")
    return truncateInlineText(value, OUTLINE_TEXT_MAX_CHARS)
  if (value === null || typeof value !== "object") return value
  if (depth >= OUTLINE_MAX_DEPTH) return null
  if (Array.isArray(value)) {
    const items = value
      .slice(0, OUTLINE_MAX_ITEMS)
      .map((item) => cutLongValues(item, depth + 1))
    return items.length === value.length &&
      items.every((item, index) => item === value[index])
      ? value
      : items
  }
  const entries = Object.entries(value)
  const cut = entries
    .slice(0, OUTLINE_MAX_ITEMS)
    .map(([key, item]) => [key, cutLongValues(item, depth + 1)] as const)
  return cut.length === entries.length &&
    cut.every(([, item], index) => item === entries[index]![1])
    ? value
    : Object.fromEntries(cut)
}
