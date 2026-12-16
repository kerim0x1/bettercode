import { parseMarkdownIntoBlocks } from "streamdown"
import type { TurnTeam, WorkerSpeaker } from "./team-activity"

export interface DialogueTurn {
  name: string
  kind: "self" | "person" | "provider" | "worker"
  worker?: WorkerSpeaker
  text: string
}

type Part =
  | { type: "markdown"; text: string }
  | { type: "dialogue"; turns: DialogueTurn[]; claudeModel?: string }

const provider =
  /^(?:Claude(?: Code)?|(?:Claude )?(?:Opus|Sonnet|Haiku|Fable)(?: \d+(?:\.\d+)?)?|Codex|ChatGPT|OpenAI|Gemini(?: \d+(?:\.\d+)?(?: Pro| Flash| Neon)?)?|Grok(?: \d+(?:\.\d+)?(?: Fast| Build Fast)?)?|DeepSeek)$/i
const self = /^(?:Ich|I|Me|Assistant|Assistent|Agent)$/i
const person = /^(?:Du|You|User|Nutzer)$/i

function parseTurn(line: string): DialogueTurn | null {
  // Support **Claude:**, **Claude**: and plain labels, only at a paragraph
  // boundary. A list item, block quote or indented code cannot start a turn.
  const label =
    /^ {0,3}(?:[🔵🟠🟡🟢🔴🟣⚪⚫🟤]\uFE0F?[ \t]+)?(?:(\*\*|__)([^:*_\n]{1,48}?)(?::\1|\1(?::|[ \t]+[·–—-][ \t]+))|([^:*_\n]{1,48}?)(?::|[ \t]+[·–—-][ \t]+))[ \t]*/u.exec(
      line
    )
  if (!label) return null
  const name = label[2] ?? label[3]
  const text = line.slice(label[0].length).trimEnd()
  if (!name || !text || /^(?:#{1,6}\s|[>*+-]\s|\d+\.\s|\x60{3}|~~~)/.test(text))
    return null
  if (self.test(name)) return { name, kind: "self", text }
  if (person.test(name)) return { name, kind: "person", text }
  if (provider.test(name)) return { name, kind: "provider", text }
  return null
}

function isDialogue(turns: DialogueTurn[]) {
  if (turns.some((turn) => turn.worker)) return true
  if (!turns.some((turn) => turn.kind === "provider")) return false
  return (
    turns.some((turn) => /^["„“«»‘’「]/.test(turn.text)) ||
    new Set(turns.map((turn) => turn.name.toLowerCase())).size > 1
  )
}

// This descriptor belongs to the quoted text only. Never promote it to the
// runtime identity or take a model from the current composer.
function mentionedClaudeModel(intro: string) {
  const paragraph = intro.trimEnd().split(/\n\n/).pop() ?? ""
  if (paragraph.length > 420) return undefined
  const matches = [
    ...paragraph.matchAll(
      /\bClaude (Sonnet|Opus|Haiku|Fable) (\d+(?:\.\d+)?)\b/gi
    ),
  ]
  return matches.length === 1
    ? matches[0]![1] + " " + matches[0]![2]
    : undefined
}

// A Markdown paragraph and its blockquote are separate Streamdown blocks.
// Match a whole, recorded label only, outside code, lists and headings.
function quotedWorker(
  blocks: string[],
  at: number,
  speakers: TurnTeam["speakers"]
) {
  const block = blocks[at]!.trimEnd()
  if (/^(?: {4}|\t)|[\r\n]/.test(block)) return null
  const label = block
    .trimStart()
    .replace(/^🤖\uFE0F?\s*/u, "")
    .replace(/:$/, "")
  const name = label
    .replace(/^(\*\*|__)(.+)\1$/, "$2")
    .replace(/^🤖\uFE0F?\s*/u, "")
    .replace(/:$/, "")
    .trim()
  const worker = speakers.get(name.toLowerCase())
  if (!worker) return null
  let next = at + 1
  while (next < blocks.length && !blocks[next]!.trim()) next++
  const quote = blocks[next]
  if (!quote || !/^ {0,3}>/.test(quote)) return null
  const text = quote.replace(/^ {0,3}>[ \t]?/gm, "").trimEnd()
  if (!text) return null
  return { next, turn: { name, kind: "worker" as const, worker, text } }
}

/** A presentation pass for assistant prose. Keep ordinary replies on the
 * single Markdown path and let Streamdown determine protected block boundaries. */
export function splitAssistantDialogue(
  source: string,
  speakers?: TurnTeam["speakers"]
): Part[] | null {
  if (
    source.length > 200_000 ||
    (!(speakers?.size && /^ {0,3}>/m.test(source)) &&
      !/\b(?:Claude|Opus|Sonnet|Haiku|Fable|Codex|ChatGPT|OpenAI|Gemini|Grok|DeepSeek)\b[^\n:]{0,40}(?::|[ \t][·–—-][ \t])/im.test(
        source
      )) ||
    /^ {0,3}\[[^\]\n]+\]:/m.test(source)
  )
    return null

  const parts: Part[] = []
  let markdown = ""
  let pending = ""
  let turns: DialogueTurn[] = []
  let count = 0
  const flush = () => {
    if (isDialogue(turns)) {
      if (markdown.trim())
        parts.push({ type: "markdown", text: markdown.trimEnd() })
      parts.push({
        type: "dialogue",
        turns,
        claudeModel: mentionedClaudeModel(markdown),
      })
      markdown = ""
    } else {
      markdown += pending
    }
    pending = ""
    turns = []
  }
  const blocks = parseMarkdownIntoBlocks(source)
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!
    if (!block.trim()) {
      if (turns.length) pending += block
      else markdown += block
      continue
    }
    const reply = speakers?.size ? quotedWorker(blocks, i, speakers) : null
    if (reply) {
      count++
      if (count > 80) return null
      turns.push(reply.turn)
      i = reply.next
      continue
    }
    const lines = block.trimEnd().split("\n")
    const parsed = lines.map(parseTurn)
    if (parsed.every((line) => line !== null)) {
      count += parsed.length
      if (count > 80) return null
      turns.push(...parsed)
      pending += block
    } else {
      flush()
      markdown += block
    }
  }
  flush()
  if (!parts.length) return null
  if (markdown.trim()) parts.push({ type: "markdown", text: markdown })
  return parts
}
