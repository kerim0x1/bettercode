// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PendingQuestionsPanel } from "@/components/chat/pending-questions-panel"
import { sendChatMessage } from "@/lib/chat/send-message"
import { useChatStore, type ThreadActivity } from "@/lib/chat-store"
import { HttpError } from "@/lib/errors/types"
import { toast } from "@/lib/toast"
import { useAnswerSubmissions } from "@/lib/chat/question-answers"
import { rejectUserInput, respondToUserInput } from "@/services/backend/chatApi"
import { loadMessages, saveThreadMessage } from "@/services/backend/coreApi"

vi.mock("@/services/backend/chatApi", async (original) => ({
  ...(await original<typeof import("@/services/backend/chatApi")>()),
  rejectUserInput: vi.fn(),
  respondToUserInput: vi.fn(),
}))
vi.mock("@/services/backend/coreApi", async (original) => ({
  ...(await original<typeof import("@/services/backend/coreApi")>()),
  loadMessages: vi.fn().mockResolvedValue([]),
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

  it("keeps a refused answer and says why", async () => {
    vi.mocked(respondToUserInput)
      .mockReset()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ status: "acknowledged" })
    const press = (label: string) =>
      act(async () =>
        [...host.querySelectorAll("button")]
          .find((button) => button.textContent?.includes(label))!
          .click()
      )
    await press("Postgres")
    await press("Submit answers")
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "Could not send your answers",
      { description: "Failed to fetch" }
    )

    await press("Submit answers")
    expect(vi.mocked(respondToUserInput).mock.lastCall![3]).toEqual({
      db: "Postgres",
    })
    expect(host.textContent).toBe("")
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
    vi.mocked(loadMessages).mockReset().mockResolvedValue([])
    vi.mocked(saveThreadMessage).mockClear()
    vi.spyOn(toast, "error").mockReturnValue(1)
    useAnswerSubmissions.setState({}, true)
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
    vi.restoreAllMocks()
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

  const sentIds = () =>
    send.mock.calls.map((call) => (call[14] as { id: string }).id)
  const messages = () => useChatStore.getState().threads[0]!.messages

  it("gives refused answers back and says why", async () => {
    send.mockRejectedValueOnce(
      new HttpError("This folder is not trusted.", 403, "/chat/send")
    )
    show()
    await press("Postgres")
    await press("Submit answers")

    expect(useChatStore.getState().streamingByThread.a).toBeUndefined()
    expect(messages().map((message) => message.id)).toEqual(["asked"])
    expect(saveThreadMessage).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "Could not send your answers",
      { description: "This folder is not trusted." }
    )

    await press("Submit answers")
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1]![1]).toBe("Which database? Postgres")
    expect(messages().at(-1)?.answeredQuestions).toEqual([
      { question: "Which database?", answer: "Postgres" },
    ])
    expect(saveThreadMessage).toHaveBeenCalledOnce()
  })

  it("keeps refused answers while another chat is shown", async () => {
    let refuse!: (error: Error) => void
    send.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        refuse = reject
      })
    )
    show()
    await press("Postgres")
    await press("Submit answers")
    show("b")
    show("a")
    expect(host.textContent).toBe("")
    show("b")
    await act(async () => refuse(new HttpError("Refused.", 403, "/chat/send")))
    show("a")

    await press("Submit answers")
    expect(send.mock.calls[1]![1]).toBe("Which database? Postgres")
  })

  it("repeats the message id after a lost response", async () => {
    send.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    show()
    await press("Postgres")
    await press("Submit answers")
    await press("Submit answers")

    const [first, second] = sentIds()
    expect(second).toBe(first)
  })

  it("uses a new message id once the backend says the first one failed", async () => {
    send.mockImplementationOnce(async (...args) => {
      const { id, createdAt } = args[14] as { id: string; createdAt: string }
      vi.mocked(loadMessages).mockResolvedValue([
        ...thread.messages,
        { id, role: "user", content: "", createdAt, dispatchStatus: "failed" },
      ])
      throw new HttpError("The provider could not start.", 500, "/chat/send")
    })
    show()
    await press("Postgres")
    await press("Submit answers")
    await press("Submit answers")

    const [first, second] = sentIds()
    expect(second).not.toBe(first)
  })

  it("leaves a running turn alone when the chat is busy", async () => {
    useChatStore.getState().appendStreamDelta("a", "working on it")
    send.mockRejectedValueOnce(
      new HttpError("busy", 409, "/chat/send", { code: "turn_active" })
    )
    show()
    await press("Postgres")
    await press("Submit answers")

    expect(useChatStore.getState().streamingByThread.a?.streamingText).toBe(
      "working on it"
    )
    expect(toast.error).toHaveBeenCalledWith("Could not send your answers", {
      description:
        "This chat is still busy. Try again when the current turn finishes.",
    })
  })

  it("asks nothing again after the answers were sent", async () => {
    show()
    await press("Postgres")
    await press("Submit answers")
    expect(host.textContent).toBe("")
    show("b")
    show("a")
    expect(host.textContent).toBe("")
  })

  it("asks nothing again after a reply from the composer", () => {
    show()
    act(() =>
      useChatStore
        .getState()
        .addMessage(
          "a",
          { id: "typed", role: "user", content: "Use Postgres", createdAt },
          { persist: false }
        )
    )
    expect(host.textContent).toBe("")
  })
})
