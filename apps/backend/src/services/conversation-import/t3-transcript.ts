import type Database from "better-sqlite3"
import type { T3File, T3Schema } from "./t3-source"
import {
  isoTimestamp,
  parseJsonRecord,
  record,
  stringOf,
  TranscriptBuilder,
} from "./transcript-builder"
import { IMPORT_LIMITS, type ImportedTranscript } from "./types"

type Row = Record<string, unknown>
const toolTypes = new Set([
  "command_execution",
  "dynamic_tool",
  "dynamic_tool_call",
  "mcp_tool_call",
  "mcp_tool",
  "file_change",
  "web_search",
  "subagent",
  "collab_agent_tool_call",
  "tool_call",
  "image_generation",
])

function parseAttachments(raw: unknown) {
  if (typeof raw !== "string") return raw
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

function messageText(data: Row) {
  const files = parseAttachments(data.attachments ?? data.attachments_json)
  const lines = [stringOf(data.text)]
  // Keep the record of an attachment without resolving any transcript-supplied path.
  if (Array.isArray(files))
    for (const file of files.slice(0, 32)) {
      const name = stringOf(record(file)?.name)
      if (name)
        lines.push("Attachment · " + name.replace(/[\r\n]/g, " ").slice(0, 256))
    }
  return lines.filter(Boolean).join("\n\n")
}

function addTool(
  builder: TranscriptBuilder,
  row: Row,
  item: Row,
  type: string,
  at: string,
  model?: string
) {
  const data = record(item.data) ?? item
  const name =
    stringOf(data.toolName) ??
    stringOf(item.toolName) ??
    (type === "command_execution" ? "shell" : type)
  const id = String(item.toolCallId ?? row.turn_item_id ?? row.activity_id)
  const status = String(row.status ?? item.status ?? "completed")
  const failed =
    ["failed", "interrupted", "error", "cancelled", "canceled"].includes(
      status
    ) ||
    (typeof item.exitCode === "number" && item.exitCode !== 0)
  const input =
    data.input ??
    item.input ??
    item.prompt ??
    item.query ??
    item.fileName ??
    item.detail ??
    item.title
  const output =
    data.result ??
    item.output ??
    item.result ??
    item.diffStr ??
    item.changes ??
    item.detail ??
    row.summary ??
    status
  builder.toolCall(
    {
      id,
      name,
      input:
        typeof input === "string" && name === "shell"
          ? { command: input }
          : input,
    },
    at,
    model
  )
  builder.toolResult(
    id,
    typeof output === "string" ? output : JSON.stringify(output),
    failed
  )
}

/** Merge canonical messages with supplemental items, never replay a tool or a runtime request. */
export function buildT3Transcript(
  db: Database.Database,
  { modern, tables }: T3Schema,
  file: T3File
): ImportedTranscript {
  const builder = new TranscriptBuilder({
    keepMessages: true,
    fallbackAt: new Date(file.mtimeMs).toISOString(),
  })
  const models = new Map<string, string>()
  if (modern && tables.has("orchestration_v2_projection_runs")) {
    for (const run of db
      .prepare(
        "SELECT run_id,payload_json FROM orchestration_v2_projection_runs WHERE thread_id=? LIMIT 5000"
      )
      .iterate(file.threadId) as Iterable<Row>) {
      const selection = record(
        parseJsonRecord(String(run.payload_json))?.modelSelection
      )
      const model = stringOf(selection?.model)
      if (model) models.set(String(run.run_id), model.slice(0, 256))
    }
  }

  const events: { at: string; user: boolean; emit: () => void }[] = []
  const messages = modern
    ? "orchestration_v2_projection_messages"
    : "projection_thread_messages"
  for (const row of db
    .prepare(
      "SELECT * FROM " + messages + " WHERE thread_id=? ORDER BY created_at"
    )
    .iterate(file.threadId) as Iterable<Row>) {
    const data = modern ? parseJsonRecord(String(row.payload_json)) : row
    if (!data) continue
    const text = messageText(data)
    if (!text.trim()) continue
    const at = builder.stamp(row.created_at)
    const model = models.get(String(row.run_id)) ?? file.summary.model
    const user = row.role === "user"
    events.push({
      at,
      user,
      emit() {
        if (user) builder.user(text, at)
        else if (row.role === "assistant")
          builder.assistantText(text, at, model)
        else if (row.role === "reasoning") builder.reasoning(text, at, model)
      },
    })
  }

  const items = modern
    ? "orchestration_v2_projection_turn_items"
    : "projection_thread_activities"
  if (tables.has(items)) {
    const filter = modern
      ? "type NOT IN ('assistant_message','user_message') ORDER BY ordinal DESC"
      : "kind='tool.completed' ORDER BY created_at DESC"
    let bytes = file.size
    for (const row of db
      .prepare(
        "SELECT * FROM " +
          items +
          " WHERE thread_id=? AND " +
          filter +
          " LIMIT 5000"
      )
      .iterate(file.threadId) as Iterable<Row>) {
      const raw = stringOf(row.payload_json)
      if (!raw) continue
      bytes += Buffer.byteLength(raw)
      if (bytes > IMPORT_LIMITS.maxFileBytes) break
      const item = parseJsonRecord(raw)
      if (!item) continue
      const type = String(row.type ?? item.itemType)
      if (!toolTypes.has(type) && type !== "reasoning") continue
      const at = builder.stamp(
        isoTimestamp(item.startedAt) ?? row.created_at ?? row.updated_at
      )
      const model = models.get(String(row.run_id)) ?? file.summary.model
      events.push({
        at,
        user: false,
        emit() {
          if (type === "reasoning")
            builder.reasoning(stringOf(item.text) ?? "", at, model)
          else addTool(builder, row, item, type, at, model)
        },
      })
    }
  }
  events.sort(
    (a, b) => a.at.localeCompare(b.at) || Number(b.user) - Number(a.user)
  )
  for (const event of events) event.emit()
  const transcript = builder.finish()
  return {
    ...file.summary,
    ...transcript,
    title: file.summary.title ?? transcript.title,
    startedAt: file.summary.startedAt ?? transcript.startedAt,
    endedAt: file.summary.endedAt ?? transcript.endedAt,
  }
}
