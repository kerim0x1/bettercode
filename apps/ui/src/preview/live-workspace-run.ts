import type { ChatMessage, ThreadActivity, ToolCall } from "@betterc0de/schema"
import {
  buildActivityTools,
  groupToolActivitiesByTurn,
} from "@betterc0de/schema/activity-tools"
import { withActivityOutputBounds } from "@/lib/tool-full-output"
import { turnDurationMs } from "@/lib/turn-duration"

/** A tool may appear in all three streams. Prefer the recorded lifecycle
 * (including its full-output reference) over a message or live placeholder. */
export function workspaceTurn(
  messages: ChatMessage[],
  activities: ThreadActivity[],
  live: {
    running: boolean
    turnId?: string | null
    startedAt?: number | null
    tools: ToolCall[]
  }
) {
  const assistantIndex = messages.findLastIndex(
    (message) => message.role === "assistant"
  )
  const lastUser = messages.findLastIndex((message) => message.role === "user")
  const reply =
    live.running || assistantIndex < lastUser
      ? undefined
      : messages[assistantIndex]
  const boundary = activities.findLast((event) =>
    [
      "turn.started",
      "turn.completed",
      "turn.aborted",
      "runtime.error",
    ].includes(event.kind)
  )
  const lastStart = boundary?.kind === "turn.started" ? boundary : undefined
  const finished =
    boundary &&
    !lastStart &&
    (lastUser < 0 ||
      Date.parse(boundary.createdAt) >=
        Date.parse(messages[lastUser]!.createdAt))
      ? boundary.turnId
      : undefined
  const latestTurn = live.running
    ? (live.turnId ?? lastStart?.turnId)
    : (reply?.turnId ?? finished)
  const turnEvents = latestTurn
    ? activities.filter((event) => event.turnId === latestTurn)
    : []
  const toolEvents = latestTurn
    ? (groupToolActivitiesByTurn(turnEvents).get(latestTurn) ?? [])
    : []
  const recorded = withActivityOutputBounds(
    buildActivityTools(toolEvents),
    toolEvents
  )
  const tools = new Map(
    (live.running ? live.tools : (reply?.toolCalls ?? [])).map(
      (tool) => [tool.id, tool] as const
    )
  )
  for (const event of recorded) tools.delete(event.id)
  const steps = [...recorded, ...tools.values()]
  const startRecord = live.running
    ? lastStart?.turnId === latestTurn
      ? lastStart
      : undefined
    : turnEvents.findLast((event) => event.kind === "turn.started")
  const recordedStart = startRecord ? Date.parse(startRecord.createdAt) : NaN
  const started = Number.isFinite(recordedStart) ? recordedStart : null
  return {
    turnId: latestTurn ?? reply?.id,
    tools: steps,
    startedAt: live.running ? (live.startedAt ?? started) : null,
    recordedStart: started,
    durationMs: reply ? turnDurationMs(messages, assistantIndex) : null,
    modelId: reply?.modelId,
    calls: Math.max(steps.length, reply?.usage?.toolUses ?? 0),
    hasTurn: !!reply || live.running || !!finished,
  }
}
