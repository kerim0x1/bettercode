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

  it.each(["ready", "stopped", "closed"])(
    "ignores a retained diagnostic on a %s provider after restart",
    (status) => {
      const session = { status, lastError: "Provider session failed." }
      const saved = { ...thread, session }
      expect(compactStatus({ thread: saved })).toBe("idle")
      expect(
        compactStatus({
          thread: {
            ...saved,
            lastMessage: { role: "assistant", createdAt: completion.createdAt },
          },
        })
      ).toBe("done")
      expect(
        compactStatus({
          thread: {
            ...saved,
            lastMessage: {
              role: "user",
              createdAt: completion.createdAt,
              dispatchStatus: "failed",
            },
          },
        })
      ).toBe("error")
    }
  )

  it("uses the latest chat evidence instead of stale runtime events or a previous reply", () => {
    const later = new Date(now + 1000).toISOString()
    const error = { kind: "runtime.error", createdAt: completion.createdAt }
    const saved = {
      ...thread,
      session: { status: "error", updatedAt: completion.createdAt },
    }
    expect(compactStatus({ thread: saved })).toBe("error")
    expect(compactStatus({ thread: saved, running: true })).toBe("working")
    const active = {
      ...thread,
      session: {
        status: "running",
        activeTurnId: "t",
        updatedAt: completion.createdAt,
      },
      lastMessage: { role: "user" as const, createdAt: later },
    }
    expect(compactStatus({ thread: active })).toBe("working")
    expect(
      compactStatus({
        thread: active,
        signal: { ...completion, createdAt: later },
      })
    ).toBe("done")
    expect(
      compactStatus({
        thread: {
          ...saved,
          lastMessage: { role: "assistant", createdAt: later },
        },
        signal: error,
      })
    ).toBe("done")
    expect(
      compactStatus({
        thread: { ...thread, lastMessage: { role: "user", createdAt: later } },
        signal: completion,
      })
    ).toBe("idle")
    expect(
      compactStatus({
        thread: {
          ...thread,
          session: { status: "interrupted", lastError: "Interrupted" },
        },
      })
    ).toBe("paused")
  })

  it("distinguishes interrupted sends from failures before and after hydration", () => {
    const user = { role: "user" as const, createdAt: completion.createdAt }
    const stopped = { status: "stopped", lastError: "Provider session failed." }
    for (const [dispatchStatus, status] of [
      ["uncertain", "paused"],
      ["reverted", "idle"],
      ["failed", "error"],
    ] as const) {
      const lastMessage = { ...user, dispatchStatus }
      const saved = { ...thread, session: stopped, lastMessage }
      expect(compactStatus({ thread: saved })).toBe(status)
      expect(
        compactStatus({
          thread: {
            session: stopped,
            messages: [
              { ...lastMessage, id: "m", content: "", dispatchFailed: true },
            ],
          },
        })
      ).toBe(status)
    }

    const interrupted = {
      ...thread,
      session: stopped,
      lastMessage: { ...user, dispatchStatus: "failed" as const },
      lastTurn: { kind: "turn.aborted", createdAt: completion.createdAt },
    }
    expect(compactStatus({ thread: interrupted })).toBe("paused")
    expect(
      compactStatus({
        thread: interrupted,
        signal: {
          ...completion,
          createdAt: new Date(now + 1000).toISOString(),
        },
      })
    ).toBe("done")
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
