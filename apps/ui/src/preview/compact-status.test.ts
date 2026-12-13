import { afterEach, describe, expect, it, vi } from "vitest"
import { compactStatus, lastTurnSignal } from "./compact-status"
import { addTurn, replaySample, selectChat, useDemo } from "./demo"

const now = Date.parse("2026-12-01T10:00:00Z")
const thread = { messages: [] }
const completion = {
  kind: "turn.completed",
  createdAt: new Date(now).toISOString(),
}
const base = { thread }

describe("Compact chat signals", () => {
  it("shows a single done state for all completed replies", () => {
    expect(compactStatus({ ...base, signal: completion })).toBe("done")
    expect(
      compactStatus({
        ...base,
        thread: {
          messages: [
            {
              id: "a",
              role: "assistant",
              createdAt: completion.createdAt,
              content: "Reply",
            },
          ],
        },
      })
    ).toBe("done")
    expect(compactStatus(base)).toBe("idle")
  })
  it("gives a refused send priority over the last successful turn", () => {
    const notice = {
      id: "refused",
      role: "assistant" as const,
      dispatchStatus: "failed" as const,
      content: "Access denied",
      createdAt: completion.createdAt,
    }
    expect(
      compactStatus({ thread: { messages: [notice] }, signal: completion })
    ).toBe("error")
  })
  it("shows approvals and keeps ordinary questions neutral", () => {
    const running = { ...base, running: true }
    const attention = { questions: 1, approvals: 0, planApprovals: 0 }
    expect(compactStatus(running)).toBe("working")
    expect(compactStatus({ ...running, attention })).toBe("idle")
    expect(compactStatus({ ...running, question: true })).toBe("idle")
    expect(
      compactStatus({ ...running, attention: { ...attention, approvals: 1 } })
    ).toBe("approval")
    expect(
      compactStatus({
        ...running,
        attention: { ...attention, planApprovals: 1 },
      })
    ).toBe("approval")
  })
  it("keeps a failed or stopped turn distinct from a successful result", () => {
    const signal = lastTurnSignal([
      completion,
      { ...completion, kind: "runtime.error" },
      { ...completion, kind: "runtime.warning" },
    ])
    expect(compactStatus({ ...base, signal })).toBe("error")
    expect(compactStatus({ ...base, signal, limited: true })).toBe("limited")
    expect(
      compactStatus({
        ...base,
        signal: { ...completion, kind: "turn.aborted" },
      })
    ).toBe("paused")
    expect(
      compactStatus({
        ...base,
        thread: { messages: [], session: { lastError: "Permission denied" } },
      })
    ).toBe("error")
  })
})

describe("Sample chat pings", () => {
  afterEach(() => {
    vi.useRealTimers()
    useDemo.setState(useDemo.getInitialState(), true)
  })
  it("shows done immediately when a replay finishes in the background", () => {
    vi.useFakeTimers()
    selectChat(0)
    replaySample(0, 4)
    selectChat(1)
    vi.advanceTimersByTime(950)
    expect(useDemo.getState().replays[0]).toBe(1)
    vi.advanceTimersByTime(2850)
    expect(useDemo.getState().replays[0]).toBeUndefined()
    expect(useDemo.getState().statuses[0]).toBe("done")
    selectChat(0)
    expect(useDemo.getState().statuses[0]).toBe("done")
  })
  it("preserves unresolved approvals and lets an answer resolve a question", () => {
    const { examples } = useDemo.getState()
    const csv = examples.findIndex((e) => e.test === "exports")
    const welcome = examples.findIndex((e) => e.test === "welcome")
    selectChat(welcome)
    addTurn("What needs approval?")
    expect(useDemo.getState().statuses[welcome]).toBe("approval")
    selectChat(csv)
    expect(useDemo.getState().statuses[csv]).toBe("question")
    addTurn("Just the token counts")
    expect(useDemo.getState().statuses[csv]).toBe("done")
  })
})
