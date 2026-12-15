import { asRecord, readString } from "./json-read"

/** CLI output and patches belong to tools. Only assistant text enters a reply. */
export function isAssistantTextStream(streamKind: unknown): boolean {
  return (
    streamKind == null ||
    streamKind === "" ||
    streamKind === "assistant" ||
    streamKind === "assistant_text" ||
    streamKind === "text"
  )
}

export function assistantParagraphSeparator(
  previous: string,
  next: string
): string {
  const trailing =
    previous
      .slice(-4)
      .match(/(?:\r?\n)*$/)?.[0]
      .match(/\n/g)?.length ?? 0
  const leading =
    next
      .slice(0, 4)
      .match(/^(?:\r?\n)*/)?.[0]
      .match(/\n/g)?.length ?? 0
  return "\n".repeat(Math.max(0, 2 - trailing - leading))
}

export function isAssistantMessageItem(
  payload: Record<string, unknown>
): boolean {
  const itemType = readString(payload, "itemType", "item_type", "kind")
  if (
    !isAssistantTextStream(payload.streamKind ?? payload.stream_kind) ||
    itemType?.startsWith("raw:")
  )
    return false
  const role = readString(payload, "role")
  const normalizedItemType = (itemType ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
  return (
    normalizedItemType === "assistantmessage" ||
    normalizedItemType === "agentmessage" ||
    normalizedItemType === "assistant" ||
    (role === "assistant" &&
      (!normalizedItemType || normalizedItemType === "message"))
  )
}

export function assistantMessageItemText(
  payload: Record<string, unknown>
): string | undefined {
  const data = asRecord(payload.data)
  const output = asRecord(payload.output)
  const result = asRecord(payload.result)
  return (
    readString(payload, "text", "content", "detail", "message") ??
    readString(data, "text", "content", "detail", "message") ??
    readString(output, "text", "content", "detail", "message") ??
    readString(result, "text", "content", "detail", "message")
  )
}

/** A CLI may supply the text only once, on item completion. */
export function missingAssistantItemText(
  payload: Record<string, unknown>,
  previous: string,
  previousId: string | undefined,
  boundaryPending: boolean
): string | undefined {
  const text = assistantMessageItemText(payload)
  if (!text || !previous) return text
  const itemId = readString(payload, "itemId", "item_id")
  if (itemId && previousId === itemId) return undefined
  if (itemId && previousId && previousId !== itemId) return text
  if (boundaryPending && !previous.endsWith(text)) return text
  return undefined
}
