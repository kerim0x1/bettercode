import { isRecord } from "./json-read"

/** One entry of the conversation a provider gets with a turn. */
export interface ChatHistoryMessage {
  role: string
  content: string
  tool_calls?: Array<{ id: string; name: string; input: unknown }>
  tool_call_id?: string
}

/** What stays of a tool input or output that had to be cut. */
const CUT_TEXT_CHARS = 200
const utf8Encoder = new TextEncoder()

/**
 * The newest messages that fit into `maxBytes` of JSON. A group is one message
 * together with its tool results. Older groups are left out first, but an
 * answer that does not fit is cut instead of ending the history there: one
 * turn that read many files can be larger than the whole budget.
 *
 * `serialize` is the form that gets sent, when that is not plain JSON.
 */
export function newestChatHistory(
  groups: ReadonlyArray<ReadonlyArray<ChatHistoryMessage>>,
  options: {
    readonly maxBytes: number
    readonly maxMessages?: number
    readonly serialize?: (value: unknown) => string
  }
): ChatHistoryMessage[] {
  const {
    maxBytes,
    maxMessages = Infinity,
    serialize = JSON.stringify,
  } = options
  // Every value counts with the comma or bracket that follows it.
  const bytes = (value: unknown): number =>
    utf8Encoder.encode(serialize(value)).byteLength + 1
  const groupBytes = (group: ReadonlyArray<ChatHistoryMessage>): number =>
    group.reduce((total, message) => total + bytes(message), 0)

  let olderText = groups.reduce(
    (total, [first]) => total + (first ? bytes(textOf(first)) : 0),
    0
  )
  const selected: Array<ReadonlyArray<ChatHistoryMessage>> = []
  let messages = 0
  let room = maxBytes - 1

  for (let index = groups.length - 1; index >= 0; index -= 1) {
    const group = groups[index]
    if (!group?.[0]) continue
    olderText -= bytes(textOf(group[0]))
    if (messages + group.length > maxMessages) break
    let fitting = group
    let size = groupBytes(group)
    if (size > room) {
      // The request and the text before a large answer matter more than the
      // rest of its tool output.
      fitting = cutToolCalls(group, room - Math.min(olderText, room / 2), bytes)
      if (fitting.length === 0) break
      size = groupBytes(fitting)
    }
    selected.unshift(fitting)
    messages += fitting.length
    room -= size
  }

  return selected.flat()
}

/**
 * Cuts an answer to `room` bytes: first the input and output of its oldest
 * tool calls, then these calls themselves. Empty when not even its text fits.
 */
function cutToolCalls(
  group: ReadonlyArray<ChatHistoryMessage>,
  room: number,
  bytes: (value: unknown) => number
): ChatHistoryMessage[] {
  const [answer, ...results] = group
  if (!answer?.tool_calls?.length) return []

  const steps = answer.tool_calls.map((call) => {
    const result = results.find((entry) => entry.tool_call_id === call.id)
    const cutCall = { ...call, input: cutInput(call.input) }
    const cutResult = result && { ...result, content: cutText(result.content) }
    return {
      whole: { call, result },
      wholeBytes: bytes(call) + (result ? bytes(result) : 0),
      cut: { call: cutCall, result: cutResult },
      cutBytes: bytes(cutCall) + (cutResult ? bytes(cutResult) : 0),
    }
  })

  let left = room - bytes({ ...answer, tool_calls: [] })
  let olderCutBytes = steps.reduce((total, step) => total + step.cutBytes, 0)
  let cutting = false
  const kept: Array<(typeof steps)[number]["whole"]> = []
  for (const step of steps.reverse()) {
    olderCutBytes -= step.cutBytes
    cutting ||= step.wholeBytes + olderCutBytes > left
    const size = cutting ? step.cutBytes : step.wholeBytes
    if (size > left) break
    kept.unshift(cutting ? step.cut : step.whole)
    left -= size
  }

  if (kept.length === 0) {
    const text = textOf(answer)
    return text.content && bytes(text) <= room ? [text] : []
  }
  return [
    { ...answer, tool_calls: kept.map((step) => step.call) },
    ...kept.flatMap((step) => (step.result ? [step.result] : [])),
  ]
}

function textOf(message: ChatHistoryMessage): ChatHistoryMessage {
  return { role: message.role, content: message.content }
}

function cutText(text: string): string {
  return text.length > CUT_TEXT_CHARS * 2
    ? `${text.slice(0, CUT_TEXT_CHARS)}\n\n[…truncated for transport…]`
    : text
}

/** Cuts the values and keeps the keys: some providers accept only an object. */
function cutInput(input: unknown): unknown {
  const cutValue = (value: unknown): unknown => {
    const text =
      typeof value === "string" ? value : (JSON.stringify(value) ?? "")
    const cut = cutText(text)
    return cut === text ? value : cut
  }
  return isRecord(input)
    ? Object.fromEntries(
        Object.entries(input).map(([key, value]) => [key, cutValue(value)])
      )
    : cutValue(input)
}
