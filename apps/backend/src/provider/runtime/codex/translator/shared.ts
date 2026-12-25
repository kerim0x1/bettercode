import type { CodexNativeEvent } from "../CodexSessionRuntime"
import type { ProviderRuntimeEvent } from "../../contracts"
import { randomUUID } from "node:crypto"
import { saveInlineBase64Image } from "../../../../services/chat-images"

/**
 * Field readers, normalisers and the event `base()` every translator family
 * shares. Nothing here decides what a Codex notification *means*.
 */
export function readStringField(
  value: unknown,
  keys: readonly string[],
  depth = 0
): string {
  if (typeof value === "string") return value
  if (!value || typeof value !== "object" || depth > 4) return ""
  const record = value as Record<string, unknown>
  for (const key of keys) {
    const direct = record[key]
    if (typeof direct === "string") return direct
  }
  for (const key of keys) {
    const nested = readStringField(record[key], keys, depth + 1)
    if (nested) return nested
  }
  return ""
}

export function readOptionalString(
  value: unknown,
  keys: readonly string[]
): string | undefined {
  const text = readStringField(value, keys).trim()
  return text.length > 0 ? text : undefined
}

export function readOptionalNumber(
  value: unknown,
  keys: readonly string[]
): number | undefined {
  if (!value || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  for (const key of keys) {
    const direct = record[key]
    if (typeof direct === "number" && Number.isFinite(direct)) return direct
  }
  return undefined
}

export function readOptionalBoolean(
  value: unknown,
  keys: readonly string[]
): boolean | undefined {
  if (!value || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  for (const key of keys) {
    const direct = record[key]
    if (typeof direct === "boolean") return direct
  }
  return undefined
}

export function readNumberFromRecord(
  record: Record<string, unknown>,
  ...keys: string[]
): number | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === "number" && Number.isFinite(value)) return value
  }
  return undefined
}

export function readDelta(params: unknown): string {
  const deltaKeys = [
    "delta",
    "textDelta",
    "text",
    "thinking",
    "summary",
    "content",
    "output",
  ] as const
  const direct = readStringField(params, deltaKeys)
  if (direct) return direct
  const event = (params as { event?: unknown } | null)?.event
  const fromEvent = readStringField(event, deltaKeys)
  if (fromEvent) return fromEvent
  return ""
}

export function readBase64Text(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) return ""
  try {
    return Buffer.from(value, "base64").toString("utf8")
  } catch {
    return ""
  }
}

export function readItemKind(params: unknown): string {
  if (!params || typeof params !== "object") return ""
  const record = params as Record<string, unknown>
  const direct = record.type ?? record.kind ?? record.itemType
  if (typeof direct === "string") return direct
  const item = record.item
  if (item && typeof item === "object") {
    const itemType = (item as Record<string, unknown>).type
    if (typeof itemType === "string") return itemType
  }
  return ""
}

export function isReasoningDeltaNotification(
  method: string,
  params: unknown
): boolean {
  const lowered = method.toLowerCase()
  if (!lowered.includes("delta")) return false
  if (lowered.includes("reasoning")) return true
  return readItemKind(params).toLowerCase().includes("reasoning")
}

export function reasoningStreamKind(
  method: string,
  params: unknown
): "reasoning_text" | "reasoning_summary_text" {
  const lowered = method.toLowerCase()
  if (lowered.includes("summary")) return "reasoning_summary_text"
  if (params && typeof params === "object" && "summaryIndex" in params)
    return "reasoning_summary_text"
  return "reasoning_text"
}

export function readItemText(item: Record<string, unknown>): string {
  for (const key of ["text", "message", "content", "aggregatedText"]) {
    const v = item[key]
    if (typeof v === "string" && v.trim()) return v
  }
  const msg = item.message
  if (msg && typeof msg === "object") {
    const r = msg as Record<string, unknown>
    if (typeof r.text === "string" && r.text.trim()) return r.text
    if (Array.isArray(r.content)) return readReasoningSummary(r.content)
  }
  if (Array.isArray(item.content)) return readReasoningSummary(item.content)
  return ""
}

export function readReasoningSummary(
  summary: unknown,
  separator = "\n"
): string {
  if (typeof summary === "string") return summary.trim()
  if (!Array.isArray(summary)) return ""
  return summary
    .map((e) => {
      if (typeof e === "string") return e
      if (
        e &&
        typeof e === "object" &&
        typeof (e as { text?: unknown }).text === "string"
      ) {
        return (e as { text: string }).text
      }
      return ""
    })
    .join(separator)
    .trim()
}

export function base(threadId: string): {
  threadId: string
  providerKind: "codex"
  eventId: string
  at: number
} {
  return {
    threadId,
    providerKind: "codex",
    eventId: randomUUID(),
    at: Date.now(),
  }
}

export function isTraceEnabled(): boolean {
  return process.env.BETTERC0DE_TRACE_PROVIDER_EVENTS === "1"
}

export function _logXlat(
  native: CodexNativeEvent,
  out: ProviderRuntimeEvent[]
): void {
  if (!isTraceEnabled()) return
  // [REASON-TRACE:CODEX-XLAT-OUT]
  const label = native.method ?? native.kind
  const produced = out.map((e) => e.type).join("|") || "DROPPED"
  console.log(
    `[REASON-TRACE:CODEX-XLAT-OUT] method=${label} producedTypes=${produced}`
  )
}

export function readToolId(item: Record<string, unknown>): string {
  return findToolId(item, 0) ?? randomUUID()
}

function findToolId(
  item: Record<string, unknown>,
  depth: number
): string | undefined {
  // Native notifications are untrusted JSON; nested aliases must have a bound.
  if (depth > 8) return undefined
  for (const key of [
    "id",
    "itemId",
    "item_id",
    "toolCallId",
    "tool_call_id",
    "callId",
    "call_id",
  ]) {
    const value = item[key]
    if (typeof value === "string" && value) return value
  }
  for (const key of ["item", "tool", "call"]) {
    const nested = item[key]
    if (nested && typeof nested === "object") {
      const id = findToolId(nested as Record<string, unknown>, depth + 1)
      if (id) return id
    }
  }
  return undefined
}

export function readItemId(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  for (const key of ["itemId", "item_id", "id"]) {
    const value = record[key]
    if (typeof value === "string" && value) return value
  }
  const item = record.item
  if (item && typeof item === "object") {
    const id = (item as Record<string, unknown>).id
    if (typeof id === "string" && id) return id
  }
  return undefined
}

export function readTurnId(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  for (const key of ["turnId", "turn_id"]) {
    const direct = record[key]
    if (typeof direct === "string" && direct) return direct
  }
  const turn = record.turn
  if (turn && typeof turn === "object") {
    const id = (turn as Record<string, unknown>).id
    if (typeof id === "string" && id) return id
  }
  return undefined
}

export function normalizeThreadState(method: string, params: unknown): string {
  if (method === "thread/archived") return "archived"
  if (method === "thread/closed") return "closed"
  if (method === "thread/compacted") return "compacted"
  const status = readOptionalString(params, ["status", "state"])
  return status ?? "active"
}

export function normalizeUsageSnapshot(
  raw: unknown
): Record<string, unknown> | null {
  const usage =
    raw && typeof raw === "object"
      ? ((raw as Record<string, unknown>).usage ??
        (raw as Record<string, unknown>).tokenUsage ??
        raw)
      : raw
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) return null
  const record = usage as Record<string, unknown>
  const breakdown = normalizeUsageBreakdown(record)
  if (breakdown !== undefined) return breakdown
  const inputTokens = readNumberFromRecord(
    record,
    "inputTokens",
    "input_tokens"
  )
  const outputTokens = readNumberFromRecord(
    record,
    "outputTokens",
    "output_tokens"
  )
  const usedTokens =
    readNumberFromRecord(
      record,
      "usedTokens",
      "used_tokens",
      "totalTokens",
      "total_tokens"
    ) ?? (inputTokens ?? 0) + (outputTokens ?? 0)
  if (!Number.isFinite(usedTokens) || usedTokens <= 0) return null
  const out: Record<string, unknown> = { usedTokens }
  const fields: Array<[string, string[]]> = [
    [
      "totalProcessedTokens",
      ["totalProcessedTokens", "total_processed_tokens"],
    ],
    ["maxTokens", ["maxTokens", "max_tokens"]],
    ["inputTokens", ["inputTokens", "input_tokens"]],
    ["cachedInputTokens", ["cachedInputTokens", "cached_input_tokens"]],
    ["outputTokens", ["outputTokens", "output_tokens"]],
    [
      "reasoningOutputTokens",
      ["reasoningOutputTokens", "reasoning_output_tokens"],
    ],
    ["lastUsedTokens", ["lastUsedTokens", "last_used_tokens"]],
    ["lastInputTokens", ["lastInputTokens", "last_input_tokens"]],
    [
      "lastCachedInputTokens",
      ["lastCachedInputTokens", "last_cached_input_tokens"],
    ],
    ["lastOutputTokens", ["lastOutputTokens", "last_output_tokens"]],
    [
      "lastReasoningOutputTokens",
      ["lastReasoningOutputTokens", "last_reasoning_output_tokens"],
    ],
    ["toolUses", ["toolUses", "tool_uses"]],
    ["durationMs", ["durationMs", "duration_ms"]],
    [
      "totalCostUsd",
      ["totalCostUsd", "total_cost_usd", "totalCost", "total_cost", "cost"],
    ],
  ]
  for (const [target, keys] of fields) {
    const value = readNumberFromRecord(record, ...keys)
    if (value !== undefined) out[target] = value
  }
  const compactsAutomatically =
    record.compactsAutomatically ?? record.compacts_automatically
  if (typeof compactsAutomatically === "boolean")
    out.compactsAutomatically = compactsAutomatically
  return out
}

/**
 * The app-server's `ThreadTokenUsage`: `{ total, last, modelContextWindow }`.
 * `last` is the latest request, so its total is what fills the window now;
 * `total` is everything the thread has processed. Codex compacts its own
 * context near the limit. Returns `undefined` for any other shape.
 */
function normalizeUsageBreakdown(
  record: Record<string, unknown>
): Record<string, unknown> | null | undefined {
  const last = codexRecord(record.last ?? record.last_token_usage)
  const total = codexRecord(record.total ?? record.total_token_usage)
  if (!last && !total) return undefined
  const lastTokens = last
    ? readNumberFromRecord(last, "totalTokens", "total_tokens")
    : undefined
  const totalTokens = total
    ? readNumberFromRecord(total, "totalTokens", "total_tokens")
    : undefined
  const usedTokens = lastTokens ?? totalTokens
  if (usedTokens === undefined || usedTokens <= 0) return null
  const out: Record<string, unknown> = {
    usedTokens,
    compactsAutomatically: true,
  }
  if (totalTokens !== undefined) out.totalProcessedTokens = totalTokens
  const maxTokens = readNumberFromRecord(
    record,
    "modelContextWindow",
    "model_context_window"
  )
  if (maxTokens !== undefined && maxTokens > 0) out.maxTokens = maxTokens
  const fields: Array<[string, string, string]> = [
    ["InputTokens", "inputTokens", "input_tokens"],
    ["CachedInputTokens", "cachedInputTokens", "cached_input_tokens"],
    ["OutputTokens", "outputTokens", "output_tokens"],
    [
      "ReasoningOutputTokens",
      "reasoningOutputTokens",
      "reasoning_output_tokens",
    ],
  ]
  for (const [suffix, camel, snake] of fields) {
    const totalValue = total
      ? readNumberFromRecord(total, camel, snake)
      : undefined
    if (totalValue !== undefined) out[camel] = totalValue
    const lastValue = last
      ? readNumberFromRecord(last, camel, snake)
      : undefined
    if (lastValue !== undefined) out[`last${suffix}`] = lastValue
  }
  if (lastTokens !== undefined) out.lastUsedTokens = lastTokens
  return out
}

export function codexRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function notificationThreadId(value: unknown): string | undefined {
  const params = codexRecord(value)
  const id =
    params?.threadId ?? params?.thread_id ?? codexRecord(params?.thread)?.id
  return typeof id === "string" && id ? id : undefined
}

export function normalizePlanSteps(
  raw: unknown
): Array<{ step: string; status: string }> {
  if (!Array.isArray(raw)) return []
  return raw
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null
      const record = entry as Record<string, unknown>
      const step = readOptionalString(record, ["step", "text", "description"])
      if (!step) return null
      const status = readOptionalString(record, ["status"]) ?? "pending"
      return { step, status: status === "inProgress" ? "in_progress" : status }
    })
    .filter(
      (entry): entry is { step: string; status: string } => entry !== null
    )
}

const MAX_INLINE_IMAGE_BASE64_CHARS = 44_000

export function normalizeCodexToolName(item: Record<string, unknown>): string {
  const type = normalizeCodexItemType(item.type ?? item.itemType)
  // The item's kind/name can describe an agent or delivery phase, not a tool.
  if (
    [
      "agent message",
      "assistant message",
      "user message",
      "sub agent activity",
      "reasoning",
      "plan",
    ].includes(type)
  )
    return ""
  if (type === "dynamic tool call" || type === "function call output") {
    const namespace = readOptionalString(item, ["namespace"])
    const tool = readOptionalString(item, [
      "tool",
      "toolName",
      "tool_name",
      "name",
    ])
    if (namespace && tool && !tool.startsWith(`${namespace}.`))
      return `${namespace}.${tool}`
  }
  if (type.includes("mcp")) {
    const server = readOptionalString(item, [
      "server",
      "serverName",
      "server_name",
    ])
    const tool = readOptionalString(item, [
      "tool",
      "toolName",
      "tool_name",
      "name",
    ])
    if (server && tool) {
      return tool.startsWith("mcp__") ? tool : `mcp__${server}__${tool}`
    }
  }
  for (const key of ["tool", "name", "toolName", "tool_name", "kind"]) {
    const value = item[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  if (type.includes("image generation")) return "image_generation"
  if (
    type.includes("image view") ||
    type.includes("view image") ||
    type === "local image"
  ) {
    return "view_image"
  }
  if (type.includes("web search")) return "web_search"
  if (type.includes("collab agent")) return "collab_agent"
  if (type.includes("command")) return "shell"
  if (type.includes("file change") || type.includes("patch")) return "file_edit"
  if (type.includes("file read") || type.includes("read")) return "file_read"
  if (type.includes("search") || type.includes("grep")) return "search"
  if (type.includes("tool")) return "tool"
  return ""
}

export function normalizeCodexItemType(value: unknown): string {
  if (typeof value !== "string") return ""
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[._/-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
}

export function isCodexToolItem(item: Record<string, unknown>): boolean {
  const name = normalizeCodexToolName(item)
  if (name) return true
  const type = normalizeCodexItemType(item.type ?? item.itemType)
  return (
    type.includes("command") ||
    type.includes("file change") ||
    type.includes("file read") ||
    type.includes("image generation") ||
    type.includes("image view") ||
    type.includes("view image") ||
    type === "local image" ||
    type.includes("web search") ||
    type.includes("collab agent") ||
    type.includes("tool") ||
    type === "function call"
  )
}

export function compactCodexToolPayload(
  item: Record<string, unknown>
): unknown {
  const input = item.input ?? item.arguments ?? item.params
  if (input !== undefined && input !== null) return input
  const out: Record<string, unknown> = {}
  if (typeof item.command === "string") out.command = item.command
  if (typeof item.cwd === "string") out.cwd = item.cwd
  if (typeof item.path === "string") out.path = item.path
  if (item.changes !== undefined) out.changes = item.changes
  for (const key of [
    "prompt",
    "revisedPrompt",
    "revised_prompt",
    "query",
    "queries",
    "url",
    "savedPath",
    "saved_path",
    "imagePath",
    "image_path",
    "receiverThreadIds",
    "receiver_thread_ids",
    "model",
    "reasoningEffort",
    "action",
  ]) {
    if (item[key] !== undefined) out[key] = item[key]
  }
  // On completion the envelope can contain a result, metadata or image data.
  // Only actual arguments belong in the persisted tool input.
  return Object.keys(out).length > 0 ? out : undefined
}

function compactCodexImageOutput(
  item: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const status = readOptionalString(item, ["status"])
  if (status) out.status = status
  const savedPath = readOptionalString(item, [
    "savedPath",
    "saved_path",
    "path",
    "imagePath",
    "image_path",
    "filePath",
    "file_path",
  ])
  if (savedPath) {
    out.savedPath = savedPath
    out.path = savedPath
  }
  const revisedPrompt = readOptionalString(item, [
    "revisedPrompt",
    "revised_prompt",
    "prompt",
  ])
  if (revisedPrompt) out.revisedPrompt = revisedPrompt
  const mimeType =
    readOptionalString(item, ["mimeType", "mime_type", "mediaType"]) ??
    "image/png"
  const rawResult =
    typeof item.result === "string"
      ? item.result.trim()
      : typeof item.image === "string"
        ? item.image.trim()
        : null
  const images: Array<Record<string, unknown>> = []
  if (rawResult) {
    const saved = saveInlineBase64Image({ data: rawResult, mimeType })
    if (saved) {
      out.ok = true
      out.path = saved.path
      out.mimeType = saved.mimeType
      out.bytes = saved.bytes
      images.push({
        path: saved.path,
        mimeType: saved.mimeType,
        bytes: saved.bytes,
        ...(revisedPrompt ? { prompt: revisedPrompt } : {}),
      })
    } else if (rawResult.startsWith("data:image/")) {
      if (rawResult.length <= MAX_INLINE_IMAGE_BASE64_CHARS) {
        out.imageDataUrl = rawResult
        images.push({
          dataUrl: rawResult,
          mimeType,
          ...(revisedPrompt ? { prompt: revisedPrompt } : {}),
        })
      } else {
        out.imageOmitted = true
        out.imageBytes = Math.floor((rawResult.length * 3) / 4)
      }
    } else if (/^[A-Za-z0-9+/=\s]{64,}$/.test(rawResult)) {
      const compactB64 = rawResult.replace(/\s+/g, "")
      if (compactB64.length <= MAX_INLINE_IMAGE_BASE64_CHARS) {
        const dataUrl = `data:${mimeType};base64,${compactB64}`
        out.imageDataUrl = dataUrl
        images.push({
          dataUrl,
          mimeType,
          ...(revisedPrompt ? { prompt: revisedPrompt } : {}),
        })
      } else {
        out.imageOmitted = true
        out.imageBytes = Math.floor((compactB64.length * 3) / 4)
      }
    } else if (!savedPath) {
      out.result = rawResult
    }
  }
  if (savedPath && images.length === 0) {
    out.ok = true
    images.push({
      path: savedPath,
      mimeType,
      ...(revisedPrompt ? { prompt: revisedPrompt } : {}),
    })
  }
  if (images.length > 0) out.images = images
  if (!out.mimeType) out.mimeType = mimeType
  return out
}

function extractMcpContentImages(result: unknown): unknown {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return result
  }
  const record = result as Record<string, unknown>
  if (!Array.isArray(record.content)) return result
  const images: Array<Record<string, unknown>> = []
  let replaced = false
  const nextContent = record.content.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return entry
    }
    const block = entry as Record<string, unknown>
    if (block.type === "image" && typeof block.data === "string") {
      const mimeType =
        readOptionalString(block, ["mimeType", "mime_type", "mediaType"]) ??
        "image/png"
      const saved = saveInlineBase64Image({ data: block.data, mimeType })
      if (saved) {
        replaced = true
        images.push({ ...saved })
        return {
          type: "image",
          path: saved.path,
          mimeType: saved.mimeType,
          bytes: saved.bytes,
        }
      }
    }
    return entry
  })
  if (!replaced) return result
  return { ...record, content: nextContent, images }
}

export function readToolOutput(item: Record<string, unknown>): unknown {
  const type = normalizeCodexItemType(item.type ?? item.itemType)
  if (type.includes("image generation")) {
    return compactCodexImageOutput(item)
  }
  if (
    type.includes("image view") ||
    type.includes("view image") ||
    type === "local image"
  ) {
    const imagePath = readOptionalString(item, [
      "path",
      "imagePath",
      "image_path",
      "filePath",
      "file_path",
    ])
    if (imagePath && item.output === undefined && item.result === undefined) {
      return {
        path: imagePath,
        images: [{ path: imagePath }],
      }
    }
  }
  for (const key of [
    "output",
    "result",
    "contentItems",
    "aggregatedOutput",
    "content",
    "text",
    "stdout",
    "stderr",
  ]) {
    if (item[key] != null) return extractMcpContentImages(item[key])
  }
  // Output may have arrived only as streaming chunks. Returning the entire
  // command or MCP request here would overwrite that output with its input.
  if (
    type.includes("command") ||
    type === "mcp tool call" ||
    type === "dynamic tool call"
  )
    return undefined
  if (Array.isArray(item.changes) && item.changes.length > 0) {
    return {
      ...(typeof item.path === "string" ? { path: item.path } : {}),
      changes: item.changes,
      ...(typeof item.status === "string" ? { status: item.status } : {}),
    }
  }
  return item
}

export function readToolError(item: Record<string, unknown>): string | null {
  const error = item.error ?? item.failure
  if (codexRecord(error)?.type === "usageLimitExceeded")
    return "Image generation usage limit reached"
  if (typeof error === "string" && error) return error
  if (error && typeof error === "object") {
    const message = (error as Record<string, unknown>).message
    if (typeof message === "string" && message) return message
  }
  const status =
    typeof item.status === "string" ? item.status.toLowerCase() : ""
  if (status === "declined" || status === "denied")
    return "Tool request declined"
  if (
    status === "canceled" ||
    status === "cancelled" ||
    status === "interrupted"
  )
    return "Tool request cancelled"
  const exitCode = readOptionalNumber(item, ["exitCode", "exit_code"])
  if (exitCode !== undefined && exitCode !== 0)
    return `Command exited with code ${exitCode}`
  const result = codexRecord(item.result)
  if (
    status === "failed" ||
    status === "error" ||
    item.success === false ||
    result?.isError === true
  )
    return readStringField(item, ["message"]) || "Tool failed"
  return null
}

export function basename(value: string | undefined): string | undefined {
  if (!value) return undefined
  const normalized = value.replace(/\\/g, "/")
  const leaf = normalized.split("/").filter(Boolean).pop()
  return leaf && leaf.length > 0 ? leaf : value
}

export function hookRun(params: unknown): Record<string, unknown> {
  const record =
    params && typeof params === "object" && !Array.isArray(params)
      ? (params as Record<string, unknown>)
      : {}
  const run = record.run
  return run && typeof run === "object" && !Array.isArray(run)
    ? (run as Record<string, unknown>)
    : record
}

export function hookOutput(run: Record<string, unknown>): {
  output?: string
  stderr?: string
} {
  const direct =
    readOptionalString(run, ["output", "stdout", "statusMessage"]) ?? undefined
  const entries = Array.isArray(run.entries) ? run.entries : []
  const texts = entries
    .map((entry) => {
      if (!entry || typeof entry !== "object") return ""
      const record = entry as Record<string, unknown>
      const text = readOptionalString(record, ["text"])
      const kind = readOptionalString(record, ["kind"])
      return text ? (kind ? `[${kind}] ${text}` : text) : ""
    })
    .filter((entry) => entry.length > 0)
  const output = direct ?? (texts.length > 0 ? texts.join("\n") : undefined)
  const stderr = entries.some((entry) => {
    if (!entry || typeof entry !== "object") return false
    const kind = readOptionalString(entry, ["kind"])
    return kind === "error"
  })
    ? output
    : undefined
  return {
    ...(output ? { output } : {}),
    ...(stderr ? { stderr } : {}),
  }
}

export function normalizeHookOutcome(
  status: string | undefined
): "success" | "error" | "cancelled" {
  const normalized = (status ?? "").toLowerCase()
  if (normalized === "failed" || normalized === "blocked") return "error"
  if (normalized === "stopped" || normalized === "cancelled") return "cancelled"
  return "success"
}

export function patchUpdatedDiff(params: unknown): {
  itemId: string
  turnId?: string
  delta: string
  detail?: string
} | null {
  const record =
    params && typeof params === "object" && !Array.isArray(params)
      ? (params as Record<string, unknown>)
      : {}
  const changes = Array.isArray(record.changes) ? record.changes : []
  const deltas: string[] = []
  const paths: string[] = []
  for (const change of changes) {
    if (!change || typeof change !== "object") continue
    const entry = change as Record<string, unknown>
    const diff = readStringField(entry, ["diff"])
    const path = readOptionalString(entry, ["path"])
    if (diff) {
      // Some app-server updates are per-file hunks without Git's header.
      // Supply the path to the shared diff parser and keep hunk bytes intact.
      const bareHunk = diff.startsWith("@@") && path && !/[\r\n]/.test(path)
      deltas.push(bareHunk ? `diff --git a/${path} b/${path}\n${diff}` : diff)
    }
    if (path) paths.push(path)
  }
  const delta = deltas.reduce(
    (previous, next) =>
      previous && !previous.endsWith("\n")
        ? previous + "\n" + next
        : previous + next,
    ""
  )
  if (!delta) return null
  return {
    itemId:
      readRequestId(record, readOptionalString(record, ["itemId"])) ||
      randomUUID(),
    turnId: readTurnId(record),
    delta,
    ...(paths.length > 0 ? { detail: paths.join(", ") } : {}),
  }
}

export function readRequestId(value: unknown, fallback?: string): string {
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    for (const key of [
      "requestId",
      "request_id",
      "approvalId",
      "approval_id",
      "itemId",
      "item_id",
      "callId",
      "call_id",
    ]) {
      const raw = record[key]
      if (typeof raw === "number" && Number.isFinite(raw)) return String(raw)
    }
  }
  const direct = readOptionalString(value, [
    "requestId",
    "request_id",
    "approvalId",
    "approval_id",
    "itemId",
    "item_id",
    "callId",
    "call_id",
  ])
  return direct ?? fallback ?? ""
}

export function normalizeApprovalDecision(
  value: unknown
): "approve" | "deny" | "answer" {
  const raw =
    typeof value === "string"
      ? value
      : value && typeof value === "object"
        ? readOptionalString(value, ["decision", "outcome", "status"])
        : undefined
  const key = (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "")
  if (
    key === "deny" ||
    key === "denied" ||
    key === "decline" ||
    key === "declined" ||
    key === "reject" ||
    key === "rejected"
  ) {
    return "deny"
  }
  if (key === "answer" || key === "answered" || key === "userinput")
    return "answer"
  return "approve"
}

export function isFatalCodexProcessStderrMessage(message: string): boolean {
  return message.toLowerCase().includes("failed to connect to websocket")
}

export function normalizeUserInputQuestions(raw: unknown): Array<{
  id?: string
  header?: string
  question?: string
  text?: string
  options?: Array<string | { label: string; description?: string }>
  multiSelect?: boolean
}> {
  if (!Array.isArray(raw)) return []
  return raw
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null
      const record = entry as Record<string, unknown>
      const question =
        typeof record.question === "string"
          ? record.question
          : typeof record.text === "string"
            ? record.text
            : ""
      const header =
        typeof record.header === "string" && record.header.length > 0
          ? record.header
          : question || `Question ${index + 1}`
      const id =
        typeof record.id === "string" && record.id.length > 0
          ? record.id
          : question || header
      const options = Array.isArray(record.options)
        ? record.options
            .map((option) => {
              if (typeof option === "string") return option
              if (!option || typeof option !== "object") return null
              const opt = option as Record<string, unknown>
              const label = typeof opt.label === "string" ? opt.label : ""
              if (!label) return null
              const description =
                typeof opt.description === "string"
                  ? opt.description
                  : undefined
              return description ? { label, description } : { label }
            })
            .filter(
              (
                option
              ): option is string | { label: string; description?: string } =>
                option !== null
            )
        : []
      return {
        id,
        header,
        question,
        text: question || header,
        options,
        ...(typeof record.multiSelect === "boolean"
          ? { multiSelect: record.multiSelect }
          : {}),
      }
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
}

export function normalizeMcpElicitationQuestions(
  params: Record<string, unknown>
): Array<{
  id?: string
  header?: string
  question?: string
  text?: string
  options?: Array<string | { label: string; description?: string }>
  multiSelect?: boolean
}> {
  const message =
    typeof params.message === "string" && params.message.trim()
      ? params.message.trim()
      : "MCP server requested input"
  const serverName =
    typeof params.serverName === "string" && params.serverName.trim()
      ? params.serverName.trim()
      : "MCP"
  if (params.mode === "url") {
    const url = typeof params.url === "string" ? params.url.trim() : ""
    return [
      {
        id:
          typeof params.elicitationId === "string" && params.elicitationId
            ? params.elicitationId
            : "url",
        header: `${serverName} request`,
        question: message,
        text: url ? `${message}\n${url}` : message,
      },
    ]
  }

  const schema =
    params.requestedSchema &&
    typeof params.requestedSchema === "object" &&
    !Array.isArray(params.requestedSchema)
      ? (params.requestedSchema as Record<string, unknown>)
      : null
  const properties =
    schema?.properties &&
    typeof schema.properties === "object" &&
    !Array.isArray(schema.properties)
      ? (schema.properties as Record<string, unknown>)
      : null
  if (!properties) {
    return [
      {
        id: "response",
        header: `${serverName} request`,
        question: message,
        text: message,
      },
    ]
  }

  const questions = Object.entries(properties)
    .map(([id, raw], index) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
      const property = raw as Record<string, unknown>
      const title =
        typeof property.title === "string" && property.title.trim()
          ? property.title.trim()
          : id
      const description =
        typeof property.description === "string" && property.description.trim()
          ? property.description.trim()
          : undefined
      const options = mcpElicitationOptions(property)
      const multiSelect = property.type === "array"
      return {
        id,
        header: title || `Question ${index + 1}`,
        question: description ?? message,
        text: description ?? title ?? message,
        options,
        ...(multiSelect ? { multiSelect: true } : {}),
      }
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)

  return questions.length > 0
    ? questions
    : [
        {
          id: "response",
          header: `${serverName} request`,
          question: message,
          text: message,
        },
      ]
}

/** What a form field lets the user pick, and the value its server expects back. */
function mcpElicitationChoices(
  schema: Record<string, unknown>
): Array<{ label: string; value: unknown; description?: string }> {
  if (schema.type === "boolean")
    return [
      { label: "Yes", value: true },
      { label: "No", value: false },
    ]
  const nested =
    (schema.type === "array" ? codexRecord(schema.items) : null) ?? schema
  const enumValues = Array.isArray(nested.enum) ? nested.enum : schema.enum
  const plain = (Array.isArray(enumValues) ? enumValues : []).flatMap(
    (value) =>
      typeof value === "string" && value.trim()
        ? [{ label: value.trim(), value }]
        : []
  )
  if (plain.length > 0) return plain
  const titled = Array.isArray(nested.oneOf) ? nested.oneOf : nested.anyOf
  return (Array.isArray(titled) ? titled : []).flatMap((choice) => {
    const record = codexRecord(choice)
    const label =
      readOptionalString(record, ["title"]) ??
      readOptionalString(record, ["const"])
    if (!record || !label) return []
    const description = readOptionalString(record, ["description"])
    return [
      {
        label,
        value: record.const ?? label,
        ...(description ? { description } : {}),
      },
    ]
  })
}

export function mcpElicitationOptions(
  schema: Record<string, unknown>
): Array<string | { label: string; description?: string }> {
  return mcpElicitationChoices(schema).map(({ label, description }) =>
    description ? { label, description } : label
  )
}

/**
 * The form content for the MCP server. Clients answer with the label or the
 * typed text; the server validates against its schema, so labels, booleans,
 * numbers and lists are turned back into what the field asks for. An answer
 * that does not fit goes back as typed, so the server can report it.
 */
export function mcpElicitationContent(
  params: unknown,
  answers: Record<string, unknown>
): Record<string, unknown> {
  const properties = codexRecord(
    codexRecord(codexRecord(params)?.requestedSchema)?.properties
  )
  return Object.fromEntries(
    Object.entries(answers).map(([id, answer]) => {
      const property =
        properties && Object.hasOwn(properties, id)
          ? codexRecord(properties[id])
          : null
      if (!property) return [id, answer]
      if (property.type !== "array")
        return [id, mcpElicitationValue(property, answer)]
      const values: unknown[] = Array.isArray(answer) ? answer : [answer]
      return [id, values.map((value) => mcpElicitationValue(property, value))]
    })
  )
}

function mcpElicitationValue(
  property: Record<string, unknown>,
  answer: unknown
): unknown {
  const choice = mcpElicitationChoices(property).find(
    (candidate) => candidate.label === answer
  )
  if (choice) return choice.value
  if (typeof answer !== "string" || !answer.trim()) return answer
  if (property.type === "boolean") {
    if (/^(?:true|yes)$/i.test(answer.trim())) return true
    if (/^(?:false|no)$/i.test(answer.trim())) return false
  }
  if (property.type === "number" || property.type === "integer") {
    const number = Number(answer)
    if (Number.isFinite(number)) return number
  }
  return answer
}
