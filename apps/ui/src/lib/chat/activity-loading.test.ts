import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ThreadActivity } from "@betterc0de/schema"
import { buildActivityTools } from "@betterc0de/schema/activity-tools"

vi.mock("@/services/backend/coreApi", () => ({
  deleteThreadDb: vi.fn().mockResolvedValue(undefined),
  loadMessage: vi.fn(),
  loadMessages: vi.fn().mockResolvedValue([]),
  saveThread: vi.fn().mockResolvedValue(undefined),
  saveThreadMessage: vi.fn().mockResolvedValue(undefined),
  upsertThreadMeta: vi.fn().mockResolvedValue(undefined),
}))
vi.mock("@/services/backend/chatApi", () => ({
  generateTitle: vi.fn().mockResolvedValue(null),
  loadThreadActivities: vi.fn(),
}))

import { useChatStore } from "@/lib/chat-store"
import { extractNativeSubagents } from "@/lib/native-subagents"
import { derivePendingApprovals } from "@/lib/pending-approvals"
import { derivePendingProviderUserInputs } from "@/lib/pending-user-input-requests"
import { loadThreadActivities } from "@/services/backend/chatApi"

const THREAD = "chat"
const store = () => useChatStore.getState()
const shown = () => store().activitiesByThread[THREAD] ?? []
const ids = (rows: readonly ThreadActivity[]) => rows.map((row) => row.id)

function activity(
  sequence: number,
  kind: string,
  payload: Record<string, unknown> = {}
): ThreadActivity {
  return {
    id: `row-${sequence}`,
    threadId: THREAD,
    turnId: `turn-${Math.ceil(sequence / 300)}`,
    providerInstanceId: null,
    kind,
    tone: "info",
    summary: kind,
    payload,
    sequence,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString(),
  }
}

const output = "An invented line of output.\n".repeat(40)

/** Tool calls of two rows each, with everything a user waits for far back. */
function longChat(count = 700): ThreadActivity[] {
  const special = new Map([
    [
      51,
      activity(51, "approval.requested", {
        requestId: "approval",
        providerKind: "claude",
        toolName: "Bash",
        input: { command: "npm test" },
      }),
    ],
    [
      52,
      activity(52, "user-input.requested", {
        requestId: "question",
        providerKind: "claude",
        questions: [{ id: "q", question: "Which file?", options: [] }],
      }),
    ],
    [
      53,
      activity(53, "tool.started", {
        toolId: "agent",
        toolName: "Task",
        input: { name: "Explorer", prompt: "Look around" },
      }),
    ],
    [
      54,
      activity(54, "turn.proposed.completed", { planMarkdown: "# The plan" }),
    ],
    [55, activity(55, "turn.diff.updated", { summary: "2 files" })],
    [56, activity(56, "context-window.updated", { usedTokens: 10 })],
  ])
  return Array.from({ length: count }, (_, index) => {
    const sequence = index + 1
    const toolId = `tool-${Math.ceil(sequence / 2)}`
    return (
      special.get(sequence) ??
      (sequence % 2
        ? activity(sequence, "tool.started", { toolId, toolName: "Bash" })
        : activity(sequence, "tool.completed", { toolId, output }))
    )
  })
}

/** Answers like the backend's route: a page ends where its cursor points. */
function serve(rows: ThreadActivity[], options: { knowsKinds?: boolean } = {}) {
  const gate = { wait: Promise.resolve(), open: () => {} }
  const requests: string[] = []
  vi.mocked(loadThreadActivities).mockImplementation(async (_id, page) => {
    requests.push(
      page
        ? [page.kinds ?? "rows", page.cursor ?? "newest", page.limit].join(":")
        : "all"
    )
    const end = page?.cursor ? Number(page.cursor) : rows.length
    const start = Math.max(0, end - (page?.limit ?? 1_000))
    const part = rows.slice(start, end)
    const next = start > 0 ? String(start) : null
    if (page?.kinds === "state" && options.knowsKinds !== false) {
      page.onNextCursor(page.cursor ?? null)
      return part.map((row) =>
        row.kind === "tool.completed"
          ? {
              ...row,
              payload: {
                ...(row.payload as object),
                output: "An invented…",
                outputTruncated: true,
              },
            }
          : row
      )
    }
    if (page?.cursor && !page.kinds) await gate.wait
    page?.onNextCursor(next)
    return part
  })
  return {
    requests,
    /** Older pages stay on their way until the returned function is called. */
    holdOlderPages() {
      gate.wait = new Promise((resolve) => {
        gate.open = () => resolve()
      })
      return () => gate.open()
    },
  }
}

function waitingFor(activities: ThreadActivity[]) {
  return {
    approvals: derivePendingApprovals(activities).map((item) => item.requestId),
    questions: derivePendingProviderUserInputs(activities).map(
      (item) => item.requestId
    ),
    agents: extractNativeSubagents({
      threadId: THREAD,
      activities,
      parentTurnRunning: true,
    }).map(({ title, signal }) => ({ title, signal })),
    plans: activities.filter((item) => item.kind === "turn.proposed.completed")
      .length,
    tools: buildActivityTools(activities).map(({ id, name, state }) => ({
      id,
      name,
      state,
    })),
  }
}

/** Resolves with the update that shows the chat; the rest may still load. */
async function open() {
  store().setActiveThread(THREAD)
  await vi.waitFor(() =>
    expect(store().messagesLoadedByThread[THREAD]).toBe(true)
  )
}

describe("opening a chat with many activities", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useChatStore.setState({
      ...useChatStore.getInitialState(),
      threads: [
        {
          id: THREAD,
          title: "Long chat",
          projectName: "demo",
          projectPath: "/repo/demo",
          messages: [],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    })
  })

  it("shows requests, plans, agents and every tool call before the older pages arrive", async () => {
    const rows = longChat()
    const backend = serve(rows)
    const release = backend.holdOlderPages()

    await open()

    const first = waitingFor(shown())
    expect(first).toEqual(waitingFor(rows))
    expect(first).toMatchObject({
      approvals: ["approval"],
      questions: ["question"],
      agents: [{ title: "Explorer", signal: "working" }],
      plans: 1,
    })
    expect(first.tools.length).toBeGreaterThan(340)
    expect(shown().at(-1)).toBe(rows.at(-1))
    expect(shown()[99]?.payload).toMatchObject({ outputTruncated: true })
    expect(store().activitiesLoadedByThread[THREAD]).toBe(false)

    // A command that needs the whole rows waits for them.
    const complete = store().hydrateThreadActivities(THREAD)
    let updates = 0
    const unsubscribe = useChatStore.subscribe(() => {
      updates += 1
    })
    release()
    await complete
    unsubscribe()

    expect(updates).toBe(1)
    expect(shown()).toEqual(rows)
    expect(waitingFor(shown())).toEqual(first)
    expect(store().activitiesLoadedByThread[THREAD]).toBe(true)
    expect(backend.requests).toEqual([
      "rows:newest:200",
      "state:500:800",
      "rows:500:200",
      "rows:300:200",
      "rows:100:200",
    ])
  })

  it("reads no more than the newest 1,000", async () => {
    const rows = longChat(1_500)
    const { requests } = serve(rows)

    await open()
    await store().hydrateThreadActivities(THREAD)

    expect(ids(shown())).toEqual(ids(rows.slice(-1_000)))
    expect(requests.at(-1)).toBe("rows:700:200")
  })

  it("asks once for a chat that fits into the first page", async () => {
    const rows = longChat(120)
    const { requests } = serve(rows)

    await open()

    expect(requests).toEqual(["rows:newest:200"])
    expect(shown()).toEqual(rows)
    expect(store().activitiesLoadedByThread[THREAD]).toBe(true)
  })

  it("takes the whole rows from a backend that does not know the state query", async () => {
    const rows = longChat()
    const { requests } = serve(rows, { knowsKinds: false })

    await open()

    expect(requests).toEqual(["rows:newest:200", "state:500:800"])
    expect(shown()).toEqual(rows)
    expect(store().activitiesLoadedByThread[THREAD]).toBe(true)
  })

  it("waits for all rows when the state cannot be read", async () => {
    const rows = longChat()
    serve(rows)
    const answer = vi.mocked(loadThreadActivities).getMockImplementation()!
    vi.mocked(loadThreadActivities).mockImplementation((id, page) =>
      page?.kinds ? Promise.reject(new Error("Unavailable")) : answer(id, page)
    )

    await open()

    expect(shown()).toEqual(rows)
    expect(store().activitiesLoadedByThread[THREAD]).toBe(true)
  })

  it("keeps what arrives while the older pages load", async () => {
    const rows = longChat()
    const release = serve(rows).holdOlderPages()
    await open()

    const answer = activity(701, "approval.resolved", { requestId: "approval" })
    const agent = {
      ...activity(702, "tool.completed", { toolId: "agent", output: "Done" }),
      id: "row-53",
    }
    store().upsertThreadActivity(THREAD, answer)
    store().upsertThreadActivity(THREAD, agent)
    release()
    await store().hydrateThreadActivities(THREAD)

    expect(shown()).toHaveLength(rows.length + 1)
    expect(shown().slice(-2)).toEqual([answer, agent])
    expect(waitingFor(shown()).approvals).toEqual([])
  })

  it("does not bring back what a rewind removed meanwhile", async () => {
    const rows = longChat()
    const backend = serve(rows)
    const release = backend.holdOlderPages()
    await open()

    // What applyLocalRewind does (message-rewind.ts), the backend first.
    rows.splice(150)
    useChatStore.setState((state) => ({
      activitiesByThread: Object.fromEntries(
        Object.entries(state.activitiesByThread).filter(([id]) => id !== THREAD)
      ),
      activitiesLoadedByThread: {},
    }))
    const reloaded = store().hydrateThreadActivities(THREAD)
    const live = activity(151, "tool.started", { toolId: "new" })
    store().upsertThreadActivity(THREAD, live)
    rows.push(live)
    release()
    await reloaded

    expect(shown()).toEqual(rows)
    expect(backend.requests.at(-1)).toBe("all")
    expect(store().activitiesLoadedByThread[THREAD]).toBe(true)
  })

  it("leaves an evicted chat alone", async () => {
    const backend = serve(longChat())
    const release = backend.holdOlderPages()
    await open()
    const complete = store().hydrateThreadActivities(THREAD)

    useChatStore.setState({
      activitiesByThread: {},
      activitiesLoadedByThread: {},
      messagesLoadedByThread: {},
    })
    release()
    await complete

    expect(store().activitiesByThread).toEqual({})
    expect(store().activitiesLoadedByThread).toEqual({})
    expect(backend.requests).toHaveLength(3)
  })

  it("keeps the state when an older page cannot be read and reads it with the next opening", async () => {
    const rows = longChat()
    serve(rows)
    const answer = vi.mocked(loadThreadActivities).getMockImplementation()!
    vi.mocked(loadThreadActivities).mockImplementation((id, page) =>
      page?.cursor && !page.kinds
        ? Promise.reject(new Error("Unavailable"))
        : answer(id, page)
    )

    await open()
    await store().hydrateThreadActivities(THREAD)

    expect(waitingFor(shown())).toEqual(waitingFor(rows))
    expect(store().activitiesLoadedByThread[THREAD]).toBe(true)

    vi.mocked(loadThreadActivities).mockImplementation(answer)
    await store().hydrateThreadActivities(THREAD)
    expect(shown()).toEqual(rows)
  })

  it("runs a forced refresh after the older pages and reads everything", async () => {
    const rows = longChat()
    const backend = serve(rows)
    const release = backend.holdOlderPages()
    await open()

    const refresh = store().hydrateThreadActivities(THREAD, true)
    rows.push(activity(701, "approval.requested", { requestId: "missed" }))
    release()
    await refresh

    expect(backend.requests.at(-1)).toBe("all")
    expect(shown()).toEqual(rows)
  })
})
