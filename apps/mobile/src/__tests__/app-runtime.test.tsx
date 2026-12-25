import { afterEach, describe, expect, it } from "@jest/globals"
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
  const desktop = { threads: [chat("work", false)] }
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
        listActivities: async (threadId) =>
          desktop.threads.some(({ id, session }) => id === threadId && session)
            ? [approval(threadId)]
            : [],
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
