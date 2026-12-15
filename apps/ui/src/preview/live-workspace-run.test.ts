import type { ChatMessage, ThreadActivity, ToolCall } from "@betterc0de/schema"
import { describe, expect, it } from "vitest"
import { workspaceTurn } from "./live-workspace-run"

const tool: ToolCall = {
  id: "reader",
  name: "Read",
  state: "input-available",
  input: { file: "notes.txt" },
}
const messages: ChatMessage[] = [
  {
    id: "prompt",
    role: "user",
    content: "Check notes",
    createdAt: "2026-03-20T01:00:00Z",
  },
  {
    id: "reply",
    role: "assistant",
    content: "Done",
    turnId: "one",
    createdAt: "2026-03-20T01:00:06Z",
    toolCalls: [tool],
  },
]
function event(kind: string, turnId = "one"): ThreadActivity {
  return {
    id: kind + turnId,
    kind,
    threadId: "chat",
    turnId,
    tone: "tool",
    summary: kind,
    payload: { toolId: "reader", toolName: "Read", output: "result" },
    createdAt: "2026-03-20T01:00:06Z",
  }
}
const events = [
  event("tool.started"),
  event("tool.completed"),
  event("turn.completed"),
]
const idle = { running: false, tools: [] }
describe("workspace turn", () => {
  it("counts a tool once and prefers recorded output to its transcript placeholder", () => {
    const turn = workspaceTurn(messages, events, idle)
    expect(turn).toMatchObject({ calls: 1, durationMs: 6000, hasTurn: true })
    expect(turn.tools).toMatchObject([
      { id: "reader", output: "result", state: "output-available" },
    ])
  })
  it("uses a completed turn's events when the transcript has not hydrated yet", () => {
    expect(workspaceTurn([], events, idle)).toMatchObject({
      turnId: "one",
      calls: 1,
      durationMs: null,
      hasTurn: true,
    })
  })
  it("keeps a recorded start for completed timelines without restarting a live clock", () => {
    const start = {
      ...event("turn.started"),
      createdAt: messages[0]!.createdAt,
    }
    expect(workspaceTurn(messages, [start, ...events], idle)).toMatchObject({
      startedAt: null,
      recordedStart: Date.parse(start.createdAt),
      durationMs: 6000,
    })
  })
  it("excludes the previous reply and its calls while a new turn starts", () => {
    expect(
      workspaceTurn(messages, events, { running: true, tools: [] })
    ).toMatchObject({ calls: 0, durationMs: null, startedAt: null })
    expect(
      workspaceTurn(
        [...messages, { ...messages[0]!, createdAt: "2026-03-20T01:05:00Z" }],
        events,
        idle
      )
    ).toMatchObject({ calls: 0, hasTurn: false })
  })
  it("merges live and recorded tools only for the current turn", () => {
    const turn = workspaceTurn(
      messages,
      [...events, event("turn.started", "two"), event("tool.completed", "two")],
      {
        running: true,
        tools: [tool, { ...tool, id: "other" }],
      }
    )
    expect(turn.startedAt).toBe(Date.parse("2026-03-20T01:00:06Z"))
    expect(turn.turnId).toBe("two")
    expect(turn.calls).toBe(2)
    expect(turn.tools.map((entry) => entry.id)).toEqual(["reader", "other"])
  })
  it("never fills a missing turn with sample counts or timestamps", () => {
    expect(workspaceTurn([], [], idle)).toMatchObject({
      hasTurn: false,
      startedAt: null,
      durationMs: null,
      tools: [],
    })
  })
})
