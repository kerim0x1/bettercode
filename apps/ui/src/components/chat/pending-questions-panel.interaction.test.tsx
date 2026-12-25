// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PendingQuestionsPanel } from "@/components/chat/pending-questions-panel"
import { sendChatMessage } from "@/lib/chat/send-message"
import { useChatStore, type ThreadActivity } from "@/lib/chat-store"
import { HttpError } from "@/lib/errors/types"
import { toast } from "@/lib/toast"
import { rejectUserInput } from "@/services/backend/chatApi"

vi.mock("@/services/backend/chatApi", async (original) => ({
  ...(await original<typeof import("@/services/backend/chatApi")>()),
  rejectUserInput: vi.fn(),
}))
vi.mock("@/services/backend/coreApi", async (original) => ({
  ...(await original<typeof import("@/services/backend/coreApi")>()),
  saveThreadMessage: vi.fn().mockResolvedValue(undefined),
  upsertThreadMeta: vi.fn().mockResolvedValue(undefined),
}))
vi.mock("@/lib/chat/send-message", () => ({ sendChatMessage: vi.fn() }))
vi.mock("@/lib/resolve-provider-target", () => ({
  resolveProviderTarget: vi.fn().mockResolvedValue({
    providerKind: "codex",
    providerInstanceId: "codex",
    openaiTransport: null,
  }),
}))

function activity(
  kind: string,
  sequence: number,
  payload: Record<string, unknown>
): ThreadActivity {
  return {
    id: `${kind}-${sequence}`,
    threadId: "thread-1",
    kind,
    tone: "info",
    summary: kind,
    payload: { requestId: "question-1", ...payload },
    sequence,
    createdAt: "2026-05-11T10:00:00.000Z",
  }
}

const REQUESTED = activity("user-input.requested", 1, {
  providerKind: "cursor",
  providerInstanceId: "cursor-2",
  questions: [
    { id: "db", question: "Which database?", options: ["SQLite", "Postgres"] },
  ],
})

describe("closing a provider's question", () => {
  let host: HTMLDivElement
  let root: Root
  const reject = vi.mocked(rejectUserInput)

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    reject.mockReset()
    vi.spyOn(toast, "error").mockReturnValue(1)
    useChatStore.setState({ activitiesByThread: { "thread-1": [REQUESTED] } })
    useChatStore.getState().appendStreamDelta("thread-1", "")
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
    act(() =>
      root.render(
        <PendingQuestionsPanel
          threadId="thread-1"
          selectedModel="auto"
          thinkingMode={null}
          chatMode="agent"
          specialMode={null}
          permissionLevel="ask-on-edit"
        />
      )
    )
    expect(host.textContent).toContain("Which database?")
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useChatStore.setState({ activitiesByThread: {}, streamingByThread: {} })
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const close = () =>
    act(async () => {
      host
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Dismiss questions"]'
        )!
        .click()
    })

  it("tells the waiting provider that there is no answer", async () => {
    reject.mockResolvedValue({ status: "acknowledged" })
    await close()
    expect(reject).toHaveBeenCalledExactlyOnceWith(
      "thread-1",
      "cursor",
      "question-1",
      "cursor-2"
    )
    expect(host.textContent).toBe("")
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("shows the question again when the provider could not be told", async () => {
    reject.mockRejectedValue(
      new HttpError(
        "Provider user-input response failed.",
        502,
        "/chat/user-input/reject"
      )
    )
    await close()
    expect(host.textContent).toContain("Which database?")
    expect(toast.error).toHaveBeenCalledOnce()
  })

  it("stays closed when the provider no longer knows the question", async () => {
    reject.mockRejectedValue(
      new HttpError(
        "Stale pending user-input request: question-1.",
        502,
        "/chat/user-input/reject"
      )
    )
    await close()
    expect(host.textContent).toBe("")
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("stays closed when the turn was stopped and its provider is gone", async () => {
    act(() => useChatStore.setState({ streamingByThread: {} }))
    reject.mockRejectedValue(
      new HttpError(
        "Provider user-input response failed.",
        502,
        "/chat/user-input/reject"
      )
    )
    await close()
    expect(host.textContent).toBe("")
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("disappears without a reply when another client answers it", () => {
    act(() =>
      useChatStore.setState({
        activitiesByThread: {
          "thread-1": [
            REQUESTED,
            activity("user-input.resolved", 2, { decision: "answer" }),
          ],
        },
      })
    )
    expect(host.textContent).toBe("")
    expect(reject).not.toHaveBeenCalled()
  })
})

describe("answering the questions of a reply", () => {
  let host: HTMLDivElement
  let root: Root
  const send = vi.mocked(sendChatMessage)
  const createdAt = "2026-12-20T10:00:00.000Z"
  const thread = {
    id: "a",
    title: "a",
    projectName: "repo",
    projectPath: "/repo",
    messages: [
      {
        id: "asked",
        role: "assistant" as const,
        content: "Which database?",
        questions: [
          {
            id: "db",
            text: "Which database?",
            options: [{ label: "SQLite" }, { label: "Postgres" }],
          },
        ],
        createdAt,
      },
    ],
    createdAt,
    updatedAt: createdAt,
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    send.mockReset().mockResolvedValue(undefined)
    useChatStore.setState({
      threads: [thread],
      messagesLoadedByThread: { a: true },
      activitiesByThread: {},
      streamingByThread: {},
    })
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  })

  const show = (threadId = "a") =>
    act(() =>
      root.render(
        <PendingQuestionsPanel
          threadId={threadId}
          selectedModel="gpt-6-astra"
          thinkingMode={null}
          selectedProvider={{ id: "codex", providerKind: "codex" }}
          chatMode="agent"
          specialMode={null}
          permissionLevel="ask-on-edit"
        />
      )
    )
  async function press(label: string) {
    const button = [...host.querySelectorAll("button")].find((candidate) =>
      candidate.textContent?.includes(label)
    )
    expect(button, label).toBeDefined()
    await act(async () => button!.click())
  }

  it("sends them to the worktree the chat runs in", async () => {
    useChatStore.setState({
      threads: [{ ...thread, worktreePath: "/worktrees/a" }],
    })
    show()
    await press("Postgres")
    await press("Submit answers")

    expect(send).toHaveBeenCalledOnce()
    expect(send.mock.calls[0]![1]).toBe("Which database? Postgres")
    expect(send.mock.calls[0]![6]).toBe("/worktrees/a")
  })
})
