import { beforeEach, describe, expect, it, vi } from "vitest"
import type { RemoteApi } from "@/transport/types"
import type { ChatMessage, ModelOption, PendingRequest } from "@/types/remote"
import { TURN_PAGE_SIZE, useAppStore } from "./app-store"
import { useQueueStore } from "./queue-store"

// What the phone reads again when a turn ends or the connection comes back:
// little, and only for the chat somebody looks at.

const CHAT = "chat"
const store = () => useAppStore.getState()
const shown = () => store().messagesByThread[CHAT]!.map((item) => item.id)

/** A desktop whose messages a test changes; it numbers them as they stand. */
function desktop(ids: string[], numbered = true) {
  const state = { ids, content: {} as Record<string, string> }
  const listMessages = vi.fn(
    async (
      _threadId: string,
      options: { limit?: number; beforeSequence?: number } = {}
    ) =>
      state.ids
        .map((id, index) => ({
          id,
          role: "assistant",
          content: state.content[id] ?? id,
          createdAt: "2026-09-24T10:00:00.000Z",
          ...(numbered ? { sequence: index + 1 } : {}),
        }))
        .filter((item, index) => index + 1 < (options.beforeSequence ?? 1e9))
        .slice(-(options.limit ?? 1_000)) as ChatMessage[]
  )
  const listActivities = vi.fn(async () => [])
  return {
    state,
    listMessages,
    listActivities,
    limits: () => listMessages.mock.calls.map(([, options]) => options?.limit),
    api: { listMessages, listActivities } as unknown as RemoteApi,
  }
}

const ids = (count: number, from = 1) =>
  Array.from({ length: count }, (_, index) => `m${from + index}`)

beforeEach(() => {
  store().reset()
  useQueueStore.getState().discardAll()
})

/** The chat is on screen and loaded; the reads until then are forgotten. */
async function open(host: ReturnType<typeof desktop>) {
  await store().showThread(host.api, CHAT, true)
  host.listMessages.mockClear()
  host.listActivities.mockClear()
}

describe("after a turn in the chat on screen", () => {
  it("reads only the newest messages, and no activities", async () => {
    const host = desktop(ids(30))
    await open(host)
    host.state.ids = ids(32)
    host.state.content.m30 = "edited"
    await store().refreshAfterTurn(host.api, CHAT)
    expect(host.limits()).toEqual([TURN_PAGE_SIZE])
    expect(host.listActivities).not.toHaveBeenCalled()
    expect(shown()).toEqual(ids(32))
    expect(store().messagesByThread[CHAT]![29]!.content).toBe("edited")
    expect(store().earlierMessagesByThread[CHAT]).toBe(false)
  })

  it("reads the usual page when messages would be missing in between", async () => {
    const host = desktop(ids(30))
    await open(host)
    host.state.ids = ids(45)
    await store().refreshAfterTurn(host.api, CHAT)
    expect(host.limits()).toEqual([TURN_PAGE_SIZE, 200])
    expect(shown()).toEqual(ids(45))
  })

  it("reads the usual page from a desktop that does not number messages", async () => {
    const host = desktop(ids(30), false)
    await open(host)
    host.state.ids = ids(31)
    await store().refreshAfterTurn(host.api, CHAT)
    expect(shown()).toEqual(ids(31))
  })

  it("drops messages the desktop reverted", async () => {
    const host = desktop(ids(30))
    await open(host)
    host.state.ids = ids(24)
    await store().refreshAfterTurn(host.api, CHAT)
    expect(shown()).toEqual(ids(24))
    host.state.ids = ids(3)
    await store().refreshAfterTurn(host.api, CHAT)
    expect(shown()).toEqual(ids(3))
  })

  it("neither repeats nor loses a message when the numbers shifted", async () => {
    const host = desktop(ids(30))
    await open(host)
    host.state.ids = ["m1", "recovered", ...ids(29, 2), "m31"]
    await store().refreshAfterTurn(host.api, CHAT)
    expect(shown()).toEqual(ids(31))
    host.state.ids = [...ids(4), ...ids(28, 6)]
    await store().refreshAfterTurn(host.api, CHAT)
    expect(shown()).toEqual(ids(33))
  })

  it("still offers earlier messages when there are any", async () => {
    const host = desktop(ids(230))
    await open(host)
    expect(store().earlierMessagesByThread[CHAT]).toBe(true)
    host.state.ids = ids(231)
    await store().refreshAfterTurn(host.api, CHAT)
    expect(shown()).toEqual(ids(201, 31))
    expect(store().earlierMessagesByThread[CHAT]).toBe(true)
  })

  it("reads everything when frames were missed before", async () => {
    const host = desktop(ids(30))
    await open(host)
    store().markThreadsStale()
    await store().refreshAfterTurn(host.api, CHAT)
    expect(host.limits()).toEqual([200])
    expect(host.listActivities).toHaveBeenCalledTimes(1)
    await store().refreshAfterTurn(host.api, CHAT)
    expect(host.limits()).toEqual([200, TURN_PAGE_SIZE])
  })
})

describe("after a turn in another chat", () => {
  it("reads nothing, and loads the chat when it is shown again", async () => {
    const host = desktop(ids(2))
    await open(host)
    store().hideThread(CHAT)
    host.state.ids = ids(4)
    await store().refreshAfterTurn(host.api, CHAT)
    await store().refreshAfterTurn(host.api, "never-opened")
    expect(host.listMessages).not.toHaveBeenCalled()
    expect(host.listActivities).not.toHaveBeenCalled()

    await store().showThread(host.api, CHAT, false)
    expect(shown()).toEqual(ids(4))
    await store().showThread(host.api, CHAT, false)
    expect(host.listMessages).toHaveBeenCalledTimes(1)
  })

  it("keeps the streamed reply until the chat is opened, and then shows it once", async () => {
    const host = desktop(ids(2))
    useAppStore.setState({
      streamsByThread: {
        [CHAT]: {
          turnId: null,
          content: "m2",
          reasoning: "",
          running: false,
          error: null,
          startedAt: "2026-09-24T09:00:00.000Z",
        },
      },
    })
    await store().refreshAfterTurn(host.api, CHAT)
    expect(store().streamsByThread[CHAT]!.content).toBe("m2")
    await store().showThread(host.api, CHAT, true)
    expect(shown()).toEqual(ids(2))
    expect(store().streamsByThread[CHAT]).toBeUndefined()
  })

  it("checks a request that is still open", async () => {
    const host = desktop(ids(2))
    useAppStore.setState({
      requestsByThread: { [CHAT]: [{ id: "r1" } as PendingRequest] },
    })
    await store().refreshAfterTurn(host.api, CHAT)
    expect(host.listActivities).toHaveBeenCalledTimes(1)
    expect(host.listMessages).not.toHaveBeenCalled()
    expect(store().requestsByThread[CHAT]).toEqual([])
  })

  it("reads the history the chat's next queued message goes out with", async () => {
    const host = desktop(ids(2))
    await open(host)
    store().hideThread(CHAT)
    useQueueStore.getState().enqueue(CHAT, {
      text: "Next",
      selection: { modelId: "m" } as ModelOption,
      thinkingMode: null,
      fastMode: false,
    })
    host.state.ids = ids(4)
    await store().refreshAfterTurn(host.api, CHAT)
    expect(shown()).toEqual(ids(4))
  })
})

it("loads a chat again that could not be loaded", async () => {
  const host = desktop(ids(2))
  await open(host)
  store().markThreadsStale()
  host.listMessages.mockRejectedValueOnce(new Error("offline"))
  await store().showThread(host.api, CHAT, false)
  expect(host.listMessages).toHaveBeenCalledTimes(1)
  await store().showThread(host.api, CHAT, false)
  expect(host.listMessages).toHaveBeenCalledTimes(2)
})
