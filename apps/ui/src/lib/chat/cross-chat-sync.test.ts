import { beforeEach, describe, expect, it } from "vitest"
import { useChatStore } from "@/lib/chat-store"
import { applyCrossChatBridgeActivity } from "./cross-chat-sync"

describe("applyCrossChatBridgeActivity", () => {
  beforeEach(() => {
    useChatStore.setState({
      threads: [
        {
          id: "thread-vps",
          title: "VPS Hosting",
          projectName: "Documents",
          projectPath: "C:/Users/dev/Documents",
          envMode: "local",
          branch: null,
          worktreePath: null,
          baseBranch: null,
          worktreeState: "none",
          parentThreadId: null,
          codexThreadId: null,
          messages: [],
          createdAt: "2026-12-11T00:00:00.000Z",
          updatedAt: "2026-12-11T00:00:00.000Z",
        },
      ],
      messagesLoadedByThread: { "thread-vps": true },
      streamingByThread: {},
    })
  })

  it("injects an incoming triggered cross-chat message once into a loaded thread", () => {
    const activity = {
      threadId: "thread-vps",
      kind: "chat_bridge.message",
      createdAt: "2026-12-11T00:30:00.000Z",
      payload: {
        noteId: "note-1",
        messageId: "msg-cross-1",
        displayContent:
          "**[From chat: was gehtr (fork)]**\n\nBitte Port prüfen.",
        modelId: "claude-opus-5-5",
        createdAt: "2026-12-11T00:30:00.000Z",
      },
    }

    expect(applyCrossChatBridgeActivity(activity)).toBe(true)
    const thread = useChatStore
      .getState()
      .threads.find((t) => t.id === "thread-vps")
    expect(thread?.messages).toHaveLength(1)
    expect(thread?.messages[0]).toMatchObject({
      id: "msg-cross-1",
      role: "user",
      content: "**[From chat: was gehtr (fork)]**\n\nBitte Port prüfen.",
      modelId: "claude-opus-5-5",
    })

    // Duplicate delivery is ignored.
    expect(applyCrossChatBridgeActivity(activity)).toBe(false)
    expect(
      useChatStore.getState().threads.find((t) => t.id === "thread-vps")
        ?.messages
    ).toHaveLength(1)
  })

  it("immediately marks the target thread streaming when mode is trigger", () => {
    const applied = applyCrossChatBridgeActivity({
      threadId: "thread-vps",
      kind: "chat_bridge.message",
      createdAt: "2026-12-11T00:31:00.000Z",
      payload: {
        noteId: "note-wake",
        mode: "trigger",
        messageId: "msg-cross-wake",
        displayContent: "**[From chat: was gehtr]**\n\nHallo!",
        modelId: "gpt-6-astra",
        createdAt: "2026-12-11T00:31:00.000Z",
      },
    })
    expect(applied).toBe(true)
    const stream = useChatStore.getState().streamingByThread["thread-vps"]
    expect(stream?.isStreaming).toBe(true)
    expect(typeof stream?.turnStartedAt).toBe("number")
  })

  it("does not overwrite modelId or streamingModelId when a passive agent reply arrives", () => {
    const applied = applyCrossChatBridgeActivity({
      threadId: "thread-vps",
      kind: "chat_bridge.message",
      createdAt: "2026-12-11T00:32:00.000Z",
      payload: {
        noteId: "note-reply",
        mode: "note",
        isReply: true,
        messageId: "msg-cross-reply",
        displayContent: "**[Reply from chat: was gehtr]**\n\nAlles klar!",
        modelId: "gpt-6.2-sol",
        createdAt: "2026-12-11T00:32:00.000Z",
      },
    })
    expect(applied).toBe(true)
    const thread = useChatStore
      .getState()
      .threads.find((t) => t.id === "thread-vps")
    expect(thread?.messages[0]?.modelId).toBeUndefined()
    expect(
      useChatStore.getState().streamingByThread["thread-vps"]?.streamingModelId
    ).toBeUndefined()
  })

  it("ignores passive inbox notes without messageId and unloaded threads", () => {
    expect(
      applyCrossChatBridgeActivity({
        threadId: "thread-vps",
        kind: "chat_bridge.message",
        createdAt: "2026-12-11T00:30:00.000Z",
        payload: {
          noteId: "note-2",
          messageId: null,
          content: "Passive note",
        },
      })
    ).toBe(false)

    useChatStore.setState({ messagesLoadedByThread: { "thread-vps": false } })
    expect(
      applyCrossChatBridgeActivity({
        threadId: "thread-vps",
        kind: "chat_bridge.message",
        createdAt: "2026-12-11T00:30:00.000Z",
        payload: {
          noteId: "note-3",
          messageId: "msg-unloaded",
          displayContent: "Hello",
        },
      })
    ).toBe(false)
  })
})
