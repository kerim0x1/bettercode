export interface CrossChatMessageData {
  readonly fromThreadId: string | null
  readonly fromTitle: string
  readonly fromProjectName: string | null
  readonly fromBranch: string | null
  readonly fromProviderKind: string | null
  readonly fromProviderLabel: string | null
  readonly fromModelId: string | null
  readonly hopCount: number | null
  readonly mode: "trigger" | "note"
  readonly isReply: boolean
  readonly body: string
}

const STRUCTURED_RE =
  /^\s*<!--\s*betterc0de-cross-chat:v1\s+(\{[\s\S]*?\})\s*-->\s*(?:\r?\n)?/
// The title is written as it is: it can contain `]` and line breaks, so the
// header ends at the first `]` that is followed by the end of its line.
const HEADER_LINE_RE =
  /^(?:\*\*)?\[(Reply from chat|From chat):\s*([\s\S]+?)\](?:\*\*)?\s*(?:\r?\n)+/i
const LEGACY_RE =
  /^\s*(?:\*\*)?\[(Reply from chat|From chat):\s*([\s\S]+?)\](?:\*\*)?\s*(?:\r?\n)+([\s\S]*)$/i

function cleanString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

/**
 * Parses a cross-chat agent relay message persisted by `ChatBridgeService`.
 * Supports both the structured `<!-- betterc0de-cross-chat:v1 {...} -->`
 * envelope (carrying provider, AI model, source thread id, project, branch,
 * and reply flag) and legacy `**[From chat: <title>]**` messages already in
 * SQLite. Returns `null` for ordinary human user messages.
 */
export function parseCrossChatMessage(
  content: string | null | undefined
): CrossChatMessageData | null {
  if (!content) return null

  const structured = STRUCTURED_RE.exec(content)
  if (structured) {
    try {
      const raw = JSON.parse(structured[1]!) as Record<string, unknown>
      let remainder = content.slice(structured[0].length)
      const headerMatch = HEADER_LINE_RE.exec(remainder)
      if (headerMatch) {
        remainder = remainder.slice(headerMatch[0].length)
      }
      const fromTitle = cleanString(raw.fromTitle) ?? "Another chat"
      return {
        fromThreadId: cleanString(raw.fromThreadId),
        fromTitle,
        fromProjectName: cleanString(raw.fromProjectName),
        fromBranch: cleanString(raw.fromBranch),
        fromProviderKind: cleanString(raw.fromProviderKind),
        fromProviderLabel: cleanString(raw.fromProviderLabel),
        fromModelId: cleanString(raw.fromModelId),
        hopCount:
          typeof raw.hopCount === "number" && Number.isFinite(raw.hopCount)
            ? raw.hopCount
            : null,
        mode: raw.mode === "note" ? "note" : "trigger",
        isReply: raw.isReply === true,
        body: remainder.trim(),
      }
    } catch {
      // Fall through to legacy header parser if envelope JSON is malformed.
    }
  }

  const legacy = LEGACY_RE.exec(content)
  if (!legacy) return null
  const isReply = legacy[1]!.toLowerCase().startsWith("reply")
  const headerSegments = legacy[2]!
    .split(/\s*·\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
  const fromTitle = headerSegments[0] ?? "Another chat"
  const fromProviderLabel = headerSegments[1] ?? null
  const fromModelId = headerSegments[2] ?? null
  return {
    fromThreadId: null,
    fromTitle,
    fromProjectName: null,
    fromBranch: null,
    fromProviderKind: null,
    fromProviderLabel,
    fromModelId,
    hopCount: null,
    mode: "trigger",
    isReply,
    body: legacy[3]!.trim(),
  }
}
