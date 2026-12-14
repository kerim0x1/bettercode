/** Read only the fallback envelope written by transcriptHandoff. A normal
 * provider summary, including Markdown that mentions tools, is left alone. */
const fallbackHeader =
  /^([a-z0-9_-]+) could not summarize the conversation, so the most recent part follows as recorded( \(earlier messages left out\))?\.\n\n/i
const metadata =
  /^Thread metadata:\n- Title: (.*)\n- Workspace: (.*)\n- Messages compacted: (\d+)(?:\n- Older messages omitted: (\d+))?\n\nCompact transcript:\n/
const messageHeading =
  /^### (\d+)\. (USER|ASSISTANT|SYSTEM|MESSAGE|TOOL)(?: \(([^()\n]+)\))?$/gm

export interface RecordedMessage {
  role: string
  timestamp?: string
  text: string
  reasoning?: string
  calls: string[]
  changes: string[]
}

export interface RecordedHandoff {
  provider: string
  title?: string
  workspace?: string
  total?: number
  partial: boolean
  messages: RecordedMessage[]
}

function readMessage(
  heading: RegExpMatchArray,
  block: string
): RecordedMessage {
  // The backend writes these lists *after* the message. Match only a final
  // block of bullet lines, never an example in the middle of prose or code.
  const tail = (label: string) => {
    const marker = "\n" + label + ":\n- "
    const start = block.lastIndexOf(marker)
    if (start < 0) return []
    const rows = block.slice(start + marker.length).split("\n- ")
    if (rows.some((row) => row.includes("\n"))) return []
    block = block.slice(0, start).trimEnd()
    return rows
  }
  const changes = tail("File changes")
  const calls = tail("Tool calls")
  const reasoningAt = block.lastIndexOf("\nReasoning: ")
  const text = reasoningAt < 0 ? block : block.slice(0, reasoningAt)
  return {
    role: heading[2]!,
    timestamp: heading[3],
    text: text.trim(),
    reasoning:
      reasoningAt < 0 ? undefined : block.slice(reasoningAt + 12).trim(),
    calls,
    changes,
  }
}

export function readRecordedHandoff(summary: string): RecordedHandoff | null {
  const normalized = summary.replace(/\r\n?/g, "\n")
  const header = normalized.match(fallbackHeader)
  if (!header) return null
  const body = normalized.slice(header[0].length)
  const meta = body.match(metadata)
  const content = meta ? body.slice(meta[0].length) : body
  const total = meta ? Number(meta[3]) : undefined
  const omitted = Number(meta?.[4] ?? 0)
  // Message text can quote a transcript heading. Only ordinals in the
  // retained range can start a message when the metadata survived the cut.
  const headings = [...content.matchAll(messageHeading)].filter((heading) => {
    const ordinal = Number(heading[1])
    return total === undefined || (ordinal > omitted && ordinal <= total)
  })
  // The 24K excerpt can start in a previous call's JSON. The original view
  // always contains this fragment, but it does not represent a new message.
  const messages = headings.map((heading, i) =>
    readMessage(
      heading,
      content
        .slice(heading.index! + heading[0].length, headings[i + 1]?.index)
        .trimEnd()
    )
  )
  return {
    provider: header[1]!,
    title: meta?.[1],
    workspace: meta?.[2] === "not set" ? undefined : meta?.[2],
    total,
    partial:
      !!header[2] || !!meta?.[4] || !!headings[0]?.index || !headings.length,
    messages,
  }
}
