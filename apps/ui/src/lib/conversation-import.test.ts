import type { ConversationImportCandidate } from "@betterc0de/schema"
import { describe, expect, it } from "vitest"
import {
  conversationHistoryKey,
  conversationImportKey,
  filterConversationCandidates,
  formatMessageCount,
  formatSessionDate,
  groupConversationCandidates,
  groupSelectionState,
  withSelection,
} from "@/lib/conversation-import"

function candidate(
  overrides: Partial<ConversationImportCandidate>
): ConversationImportCandidate {
  return {
    provider: "claude",
    sessionId: "s1",
    projectPath: "/work/app",
    projectName: "app",
    folderExists: true,
    title: "Title",
    startedAt: null,
    updatedAt: "2026-03-01T10:00:00.000Z",
    messageCount: 4,
    threadId: null,
    resumable: true,
    archived: false,
    sizeBytes: 100,
    ...overrides,
  }
}

describe("conversation import helpers", () => {
  const sessions = [
    candidate({ sessionId: "a" }),
    candidate({
      sessionId: "b",
      provider: "codex",
      projectPath: null,
      projectName: null,
    }),
    candidate({ sessionId: "c", threadId: "thread-1" }),
  ]

  it("groups sessions by project in the order they arrive", () => {
    const groups = groupConversationCandidates(sessions)
    expect(
      groups.map((group) => [group.name, group.candidates.length])
    ).toEqual([
      ["app", 2],
      [null, 1],
    ])
  })

  it("filters by CLI", () => {
    expect(
      filterConversationCandidates(sessions, "codex").map(
        (entry) => entry.sessionId
      )
    ).toEqual(["b"])
    expect(filterConversationCandidates(sessions, "all")).toHaveLength(3)
  })

  it("finds T3 metadata across title, model, branch and folder", () => {
    const t3 = candidate({
      provider: "t3code",
      title: "Add checkout",
      originProvider: "codex",
      model: "openai/gpt-5.3-codex",
      branch: "feature/billing",
      resumable: false,
    })
    expect(
      filterConversationCandidates(
        [...sessions, t3],
        "all",
        "T3  CHECkout billing /work GPT 5.3"
      )
    ).toEqual([t3])
    expect(filterConversationCandidates([t3], "codex")).toEqual([])
    expect(filterConversationCandidates([t3], "t3code", "codex")).toEqual([t3])
  })

  it("counts a T3 chat and its exact native session once, preserving an explicit source choice", () => {
    const native = candidate({ provider: "codex", sessionId: "native" })
    const t3 = candidate({
      provider: "t3code",
      sessionId: "chat",
      originProvider: "codex",
      nativeSessionId: native.sessionId,
      resumable: false,
    })
    const fork = candidate({
      ...t3,
      sessionId: "fork",
      nativeSessionId: undefined,
    })
    const other = candidate({ provider: "claude", sessionId: "native" })
    const all = [native, t3, fork, other]
    expect(conversationHistoryKey(native)).toBe(conversationHistoryKey(t3))
    expect(filterConversationCandidates(all, "all")).toEqual([t3, fork, other])
    expect(filterConversationCandidates(all, "codex")).toEqual([native])
    const selected = withSelection(new Set(), all, true)
    expect([...selected]).toEqual([
      "t3code:chat",
      "t3code:fork",
      "claude:native",
    ])
    const switched = withSelection(selected, [native], true, all)
    expect(switched).toEqual(
      new Set(["codex:native", "t3code:fork", "claude:native"])
    )
    expect(filterConversationCandidates(all, "all", "", switched)).toEqual([
      native,
      fork,
      other,
    ])
  })

  it("selects only sessions that are not imported yet", () => {
    const [app] = groupConversationCandidates(sessions)
    const selected = withSelection(new Set(), app!.candidates, true)
    expect([...selected]).toEqual([conversationImportKey(sessions[0]!)])
    expect(groupSelectionState(app!, selected)).toBe(true)
    expect(groupSelectionState(app!, new Set())).toBe(false)
    expect(withSelection(selected, app!.candidates, false).size).toBe(0)
  })

  it("reports a partly selected project", () => {
    const [app] = groupConversationCandidates([
      candidate({ sessionId: "x" }),
      candidate({ sessionId: "y" }),
    ])
    expect(groupSelectionState(app!, new Set(["claude:x"]))).toBe(
      "indeterminate"
    )
  })

  it("formats counts and dates", () => {
    const now = new Date("2026-03-10T12:00:00.000Z")
    expect(formatMessageCount(null)).toBe("")
    expect(formatMessageCount(1)).toBe("1 message")
    expect(formatMessageCount(12)).toBe("12 messages")
    expect(formatSessionDate("2026-03-10T11:30:00.000Z", now)).toBe("30m ago")
    expect(formatSessionDate("2026-03-08T12:00:00.000Z", now)).toBe("2d ago")
    expect(formatSessionDate("not a date", now)).toBe("")
  })
})
