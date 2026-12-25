import { afterAll, afterEach, describe, expect, it, vi } from "vitest"
import { useChatStore } from "@/lib/chat-store"
import { interruptTurn, sendChatMessage } from "@/lib/chat/send-message"
import { useMultiAgentStore } from "@/lib/multi-agent-store"
import { usePreferencesStore } from "@/lib/preferences-store"
import { createThreadWorktree } from "@/services/backend/coreApi"

vi.hoisted(() => {
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: vi.fn(),
    removeItem: vi.fn(),
  })
})
vi.mock("@/lib/chat/send-message", () => ({
  interruptTurn: vi.fn().mockResolvedValue(undefined),
  sendChatMessage: vi.fn(),
}))
vi.mock("@/services/backend/coreApi", () => ({
  upsertThreadMeta: vi.fn().mockResolvedValue(undefined),
  saveThreadMessage: vi.fn().mockResolvedValue(undefined),
  updateThreadSettings: vi.fn().mockResolvedValue(undefined),
  loadMessages: vi.fn().mockResolvedValue([]),
  createThreadWorktree: vi.fn(async (id: string) => ({
    worktreePath: `/workspace/${id}`,
    branch: id,
    baseBranch: "main",
  })),
}))
vi.mock("@/services/backend/chatApi", () => ({
  generateTitle: vi.fn().mockResolvedValue("Task"),
  loadThreadActivities: vi.fn().mockResolvedValue([]),
}))

afterAll(() => vi.unstubAllGlobals())
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  useChatStore.setState(useChatStore.getInitialState())
  usePreferencesStore.setState(usePreferencesStore.getInitialState())
  useMultiAgentStore.getState().clearSession()
})

const resolveProvider = async (providerKind: string) => ({
  providerKind,
  openaiTransport: null,
})
const instruction = () => ""
/** What the event handler does when an agent's turn ends. */
function endTurn(threadId: string) {
  useChatStore.getState().clearStreaming(threadId)
  useMultiAgentStore
    .getState()
    .handleAgentTurnComplete(threadId, resolveProvider, instruction)
}

describe("multi-agent permission inheritance", () => {
  it.each([
    ["plan", "plan"],
    [" Ask ", "ask"],
    ["security", "ask"],
  ] as const)(
    "keeps %s work read-only across pane switches, follow-ups and resume",
    async (sourceMode, expectedMode) => {
      vi.useFakeTimers()
      usePreferencesStore.setState({
        chatMode: "agent",
        permissionLevel: "bypass",
      })
      const chat = useChatStore.getState()
      const other = chat.createThread("Other", "Other", "/other")
      const source = chat.createThread("Source", "Project", "/project")
      chat.setThreadSetting(source, "chatMode", sourceMode)
      const swarm = useMultiAgentStore.getState()
      swarm.openConfig()
      swarm.setTask("Review the project")
      swarm.addAgent("gpt", "codex")
      // The focused pane can change while the global setup dialog is open.
      chat.setActiveThread(other)
      await swarm.startSession(resolveProvider, instruction)
      expect(useChatStore.getState().activeThreadId).toBe(other)
      expect(useMultiAgentStore.getState().session).toMatchObject({
        projectPath: "/project",
        chatMode: expectedMode,
        permissionLevel: "read-only",
      })
      const calls = vi.mocked(sendChatMessage).mock.calls
      const [child] = calls[0]
      expect(chat.getThreadSettings(child)).toMatchObject({
        chatMode: expectedMode,
        permissionLevel: "read-only",
      })
      chat.setThreadSetting(source, "chatMode", "agent")
      swarm.handleAgentTurnComplete(child, resolveProvider, instruction)
      await vi.waitFor(() => expect(calls).toHaveLength(2))
      swarm.pauseSession()
      endTurn(child)
      swarm.resumeSession(resolveProvider, instruction)
      await vi.waitFor(() => expect(calls).toHaveLength(3))
      for (const call of calls) {
        expect(call[5]).toBe(expectedMode)
        expect(call[8]).toBe("read-only")
      }
    }
  )

  it.each([
    ["ask-on-edit", "bypass", "bypass"],
    ["bypass", "read-only", "read-only"],
    ["bypass", "ask-on-edit", "ask-on-edit"],
    ["bypass", "default", "default"],
    ["bypass", "allow-edits", "allow-edits"],
    ["allow-edits", undefined, "allow-edits"],
    ["bypass", undefined, "bypass"],
  ] as const)(
    "uses the active chat over global %s when its override is %s",
    async (globalLevel, override, expected) => {
      vi.useFakeTimers()
      usePreferencesStore.setState({ permissionLevel: globalLevel })
      const chat = useChatStore.getState()
      const source = chat.createThread("Parent", "Project", "/project")
      if (override) chat.setThreadSetting(source, "permissionLevel", override)
      const swarm = useMultiAgentStore.getState()
      swarm.openConfig()
      swarm.setTask("Review the project")
      swarm.addAgent("sonnet", "claude")
      swarm.addAgent("gpt", "codex")
      swarm.setMaxTurns(2)
      await swarm.startSession(resolveProvider, instruction)

      expect(useChatStore.getState().activeThreadId).toBe(source)
      expect(usePreferencesStore.getState().permissionLevel).toBe(globalLevel)
      expect(useMultiAgentStore.getState().session?.permissionLevel).toBe(
        expected
      )
      const calls = vi.mocked(sendChatMessage).mock.calls
      expect(calls.map((call) => [call[3], call[8]])).toEqual([
        ["claude", expected],
        ["codex", expected],
      ])
      for (const [threadId] of calls) {
        expect(chat.getThreadSettings(threadId).permissionLevel).toBe(expected)
      }

      // Changing the composer after launch must not affect this run.
      const next = expected === "bypass" ? "read-only" : "bypass"
      usePreferencesStore.setState({ permissionLevel: next })
      chat.setThreadSetting(source, "permissionLevel", next)
      const [child] = calls[0]
      swarm.handleAgentTurnComplete(child, resolveProvider, instruction)
      await vi.waitFor(() => expect(calls).toHaveLength(3))
      expect(calls[2][8]).toBe(expected)

      // The first worker has reached its limit. Resume only the second.
      swarm.handleAgentTurnComplete(child, resolveProvider, instruction)
      swarm.pauseSession()
      endTurn(calls[1][0])
      swarm.resumeSession(resolveProvider, instruction)
      await vi.waitFor(() => expect(calls).toHaveLength(4))
      expect(calls[3][0]).toBe(calls[1][0])
      expect(calls[3][8]).toBe(expected)
    }
  )
})

describe("stopping and pausing a swarm", () => {
  function configure(...models: string[]) {
    useChatStore.getState().createThread("Source", "Project", "/project")
    const swarm = useMultiAgentStore.getState()
    swarm.openConfig()
    swarm.setTask("Review the project")
    for (const model of models) swarm.addAgent(model, "codex")
    return swarm
  }
  function holdWorktree() {
    let release!: () => void
    vi.mocked(createThreadWorktree).mockImplementationOnce(
      (id) =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              worktreePath: `/workspace/${id}`,
              branch: id,
              baseBranch: "main",
            } as Awaited<ReturnType<typeof createThreadWorktree>>)
        })
    )
    return () => release()
  }
  const sends = vi.mocked(sendChatMessage).mock
  const session = () => useMultiAgentStore.getState().session!

  it("interrupts every agent that works, also after a pause", async () => {
    const swarm = configure("gpt", "sol")
    await swarm.startSession(resolveProvider, instruction)
    swarm.pauseSession()
    swarm.cancelSession()
    expect(vi.mocked(interruptTurn).mock.calls.map(([id]) => id)).toEqual(
      session().agents.map((agent) => agent.threadId)
    )
  })

  it("sends nothing when it is stopped during the preparation", async () => {
    const release = holdWorktree()
    const swarm = configure("gpt")
    const started = swarm.startSession(resolveProvider, instruction)
    await vi.waitFor(() => expect(createThreadWorktree).toHaveBeenCalled())
    swarm.cancelSession()
    release()
    await started
    expect(sends.calls).toHaveLength(0)
    expect(session().status).toBe("cancelled")
  })

  it("starts with the task when it was paused during the preparation", async () => {
    const release = holdWorktree()
    const swarm = configure("gpt")
    const started = swarm.startSession(resolveProvider, instruction)
    await vi.waitFor(() => expect(createThreadWorktree).toHaveBeenCalled())
    swarm.pauseSession()
    release()
    await started
    expect(sends.calls).toHaveLength(0)
    swarm.resumeSession(resolveProvider, instruction)
    await vi.waitFor(() => expect(sends.calls).toHaveLength(1))
    expect(sends.calls[0]![1]).toContain("Review the project")
    expect(sends.calls[0]![6]).toMatch(/^\/workspace\//)
  })

  it("leaves an agent alone that still works when the swarm resumes", async () => {
    const swarm = configure("gpt")
    await swarm.startSession(resolveProvider, instruction)
    swarm.pauseSession()
    swarm.resumeSession(resolveProvider, instruction)
    await Promise.resolve()
    expect(sends.calls).toHaveLength(1)
    expect(session().agents[0]!.status).toBe("working")
  })

  it("keeps an answer that arrives during a pause", async () => {
    const swarm = configure("gpt")
    await swarm.startSession(resolveProvider, instruction)
    swarm.pauseSession()
    endTurn(session().agents[0]!.threadId!)
    expect(session().bulletin).toHaveLength(1)
    expect(session().agents[0]!.status).toBe("waiting")
    expect(sends.calls).toHaveLength(1)
  })

  it("ends when its last agent fails", async () => {
    vi.mocked(sendChatMessage).mockRejectedValueOnce(new Error("no login"))
    await configure("gpt").startSession(resolveProvider, instruction)
    expect(session().status).toBe("completed")
    expect(session().completedAt).toBeDefined()
  })
})

describe("a swarm restored after a restart", () => {
  it("sends to its agents again on resume", async () => {
    const swarm = useMultiAgentStore.getState()
    useChatStore.getState().createThread("Source", "Project", "/project")
    swarm.openConfig()
    swarm.setTask("Review the project")
    swarm.addAgent("gpt", "codex")
    await swarm.startSession(resolveProvider, instruction)
    const session = useMultiAgentStore.getState().session!
    useChatStore.setState({ streamingByThread: {} })
    vi.spyOn(localStorage, "getItem").mockReturnValueOnce(
      JSON.stringify({ state: { session }, version: 0 })
    )
    await useMultiAgentStore.persist.rehydrate()
    expect(useMultiAgentStore.getState().session!.status).toBe("paused")

    useMultiAgentStore.getState().resumeSession(resolveProvider, instruction)
    await vi.waitFor(() =>
      expect(vi.mocked(sendChatMessage).mock.calls).toHaveLength(2)
    )
  })
})
