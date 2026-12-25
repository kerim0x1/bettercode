import { afterEach, describe, expect, it, jest } from "@jest/globals"
import { act, render, waitFor } from "@testing-library/react-native"
import { AppRuntime } from "@/components/app-runtime"
import { useAppStore } from "@/store/app-store"
import { useSessionStore } from "@/store/session-store"
import type { ChannelHandlers } from "@/transport/types"
import type { ChatThread, ThreadActivity } from "@/types/remote"
import { pairWithTestDesktop } from "./support/sessions"

afterEach(async () => {
  await useSessionStore.getState().forget()
})

const chat = (id: string, running: boolean): ChatThread => ({
  id,
  title: id,
  projectName: "Project",
  projectPath: "/repo",
  messages: [],
  createdAt: "2026-09-24T08:00:00.000Z",
  updatedAt: "2026-09-24T08:00:00.000Z",
  session: running ? { activeTurnId: "turn" } : null,
})

const approval = (threadId: string): ThreadActivity => ({
  id: `${threadId}-approval`,
  threadId,
  turnId: "turn",
  providerInstanceId: "claude-1",
  kind: "approval.requested",
  tone: "approval",
  summary: "Bash",
  payload: { requestId: "r1", providerKind: "claude", toolName: "Bash" },
  sequence: 1,
  createdAt: "2026-09-24T10:00:00.000Z",
})

/** A connected phone; `desktop.threads` is what the desktop lists now. */
async function connect() {
  const desktop = {
    threads: [chat("work", false)],
    /** The chats whose messages or activities were read, in order. */
    reads: [] as string[],
  }
  let handlers!: ChannelHandlers
  // The runtime first looks for a stored pairing; there is none.
  await render(<AppRuntime />)
  await waitFor(() => expect(useSessionStore.getState().state).toBe("unpaired"))
  await act(async () => {
    const transport = pairWithTestDesktop({
      api: {
        listThreadsPage: async () => ({
          threads: desktop.threads,
          nextCursor: null,
        }),
        listMessages: async (threadId, options) => {
          desktop.reads.push(`${threadId} messages ${options?.limit}`)
          return []
        },
        listActivities: async (threadId) => {
          desktop.reads.push(`${threadId} activities`)
          return desktop.threads.some(
            ({ id, session }) => id === threadId && session
          )
            ? [approval(threadId)]
            : []
        },
      },
    })
    transport.createChannel = (given) => {
      handlers = given
      return {
        start: () => undefined,
        stop: () => undefined,
        reconnectNow: () => undefined,
        call: async () => undefined,
      }
    }
  })
  await act(async () => handlers.onState("live"))
  await waitFor(() =>
    expect(useAppStore.getState().threads.map(({ id }) => id)).toEqual(["work"])
  )
  return { desktop, handlers }
}

const openRequests = () =>
  Object.values(useAppStore.getState().requestsByThread).flat()

describe("catching up with the desktop", () => {
  it("finds the approval of a turn that started while the phone was away", async () => {
    const { desktop, handlers } = await connect()
    await act(async () => handlers.onState("reconnecting"))
    desktop.threads = [chat("work", true)]
    await act(async () => handlers.onState("live"))
    await waitFor(() =>
      expect(openRequests()).toMatchObject([{ id: "r1", threadId: "work" }])
    )
  })

  it("finds the approval of a chat never opened here after a replay gap", async () => {
    const { desktop, handlers } = await connect()
    desktop.threads = [chat("work", false), chat("other", true)]
    await act(async () => handlers.onFrame({ type: "provider_replay_gap" }))
    await waitFor(() =>
      expect(openRequests()).toMatchObject([{ id: "r1", threadId: "other" }])
    )
  })
})

describe("the end of a turn", () => {
  const turnEnds = (threadId: string) => ({
    channel: "provider.runtimeEvent",
    data: {
      type: "turn.completed",
      threadId,
      payload: { turnId: "turn", state: "completed" },
    },
  })

  it("downloads only the chat on screen, and little of it", async () => {
    const { desktop, handlers } = await connect()
    const { api } = useSessionStore.getState().transport!
    await act(() => useAppStore.getState().showThread(api, "work", true))
    desktop.reads = []
    jest.useFakeTimers()
    try {
      await act(async () => {
        handlers.onFrame(turnEnds("other"))
        handlers.onFrame(turnEnds("work"))
        await jest.advanceTimersByTimeAsync(1_000)
      })
    } finally {
      jest.useRealTimers()
    }
    expect(desktop.reads).toEqual(["work messages 10"])
  })

  it("leaves a chat that missed frames for when it is shown", async () => {
    const { desktop, handlers } = await connect()
    const { api } = useSessionStore.getState().transport!
    await act(() => useAppStore.getState().showThread(api, "work", true))
    await act(async () => useAppStore.getState().hideThread("work"))
    desktop.reads = []
    await act(async () => handlers.onFrame({ type: "provider_replay_gap" }))
    expect(desktop.reads).toEqual([])
    await act(() => useAppStore.getState().showThread(api, "work", false))
    expect(desktop.reads).toEqual(["work messages 200", "work activities"])
  })
})
