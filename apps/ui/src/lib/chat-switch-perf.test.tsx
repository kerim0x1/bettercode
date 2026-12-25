// @vitest-environment jsdom
import { act, useEffect, useRef } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatMessage, ThreadActivity } from "@betterc0de/schema"

vi.mock("@/services/backend/coreApi", () => ({
  loadMessages: vi.fn().mockResolvedValue([]),
  loadMessage: vi.fn().mockResolvedValue(null),
  saveThread: vi.fn().mockResolvedValue(undefined),
  upsertThreadMeta: vi.fn().mockResolvedValue(undefined),
  saveThreadMessage: vi.fn().mockResolvedValue(undefined),
  deleteThreadDb: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/services/backend/chatApi", () => ({
  loadThreadActivities: vi.fn().mockResolvedValue([]),
  generateTitle: vi.fn().mockResolvedValue(null),
}))

import { loadMessages } from "@/services/backend/coreApi"
import { loadThreadActivities } from "@/services/backend/chatApi"
import {
  useActiveThreadMeta,
  useChatStore,
  useSidebarThreads,
} from "@/lib/chat-store"
import {
  PromptInputProvider,
  usePromptInputController,
} from "@/components/ai-elements/prompt-input"
import { chatMessageItemPropsEqual } from "@/components/chat/chat-message-item"

function makeMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: overrides.id ?? "m1",
    role: overrides.role ?? "assistant",
    content: overrides.content ?? "Hello",
    createdAt: overrides.createdAt ?? "2026-08-23T10:00:00.000Z",
    ...overrides,
  }
}

function makeActivity(overrides: Partial<ThreadActivity> = {}): ThreadActivity {
  return {
    id: overrides.id ?? "a1",
    threadId: overrides.threadId ?? "t1",
    turnId: overrides.turnId ?? null,
    providerInstanceId: null,
    kind: overrides.kind ?? "tool.completed",
    tone: "info",
    summary: "Ran tool",
    payload: {},
    sequence: 1,
    createdAt: "2026-08-23T10:00:01.000Z",
    ...overrides,
  }
}

function makeThread(id: string, title = `Chat ${id}`) {
  return {
    id,
    title,
    projectName: "demo",
    projectPath: "/repo/demo",
    messages: [] as ChatMessage[],
    messageCount: 2,
    createdAt: "2026-08-23T09:00:00.000Z",
    updatedAt: "2026-08-23T09:00:00.000Z",
  }
}

describe("chat switching performance invariants", () => {
  let host: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(() => {
    ;(
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true
    vi.clearAllMocks()
    useChatStore.setState({
      threads: [],
      activeThreadId: null,
      streamingByThread: {},
      activitiesByThread: {},
      activitiesLoadedByThread: {},
      messagesLoadedByThread: {},
      messageHydrationErrorsByThread: {},
      olderMessagesCursorByThread: {},
      olderMessagesLoadingByThread: {},
      lruOrder: [],
      pinnedThreadIds: new Set(),
      draftsByThread: {},
      settingsByThread: {},
      autonomyByThread: {},
    })
  })

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    host?.remove()
    host = null
    vi.useRealTimers()
  })

  function mount(node: React.ReactNode) {
    if (!host) {
      host = document.createElement("div")
      document.body.appendChild(host)
      root = createRoot(host)
    }
    act(() => {
      root?.render(node)
    })
    return host
  }

  it("hydrates the active thread atomically before prefetching neighbors", async () => {
    vi.useFakeTimers()
    useChatStore.setState({
      threads: [
        makeThread("t1", "First"),
        makeThread("t2", "Second"),
        makeThread("t3", "Third"),
      ],
      messagesLoadedByThread: { t1: false, t2: false, t3: false },
      activitiesLoadedByThread: {},
    })

    let resolveMsgs!: (v: ChatMessage[]) => void
    let resolveActs!: (v: ThreadActivity[]) => void
    vi.mocked(loadMessages).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveMsgs = resolve
        })
    )
    vi.mocked(loadThreadActivities).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveActs = resolve
        })
    )

    useChatStore.getState().setActiveThread("t2")

    // Immediately on switch: ONLY the active thread's 2 fetches fire — neighbors
    // must not steal Chromium's HTTP/1.1 connection pool slots.
    expect(loadMessages).toHaveBeenCalledTimes(1)
    expect(loadMessages).toHaveBeenCalledWith("t2", { limit: 100, light: true })
    expect(loadThreadActivities).toHaveBeenCalledTimes(1)
    expect(loadThreadActivities).toHaveBeenCalledWith(
      "t2",
      expect.objectContaining({ limit: 200 })
    )

    let stateWritesDuringCommit = 0
    const unsub = useChatStore.subscribe(() => {
      stateWritesDuringCommit += 1
    })
    resolveMsgs([makeMessage({ id: "m-t2", content: "Loaded" })])
    resolveActs([makeActivity({ id: "a-t2", threadId: "t2" })])
    await vi.advanceTimersByTimeAsync(0)
    unsub()

    // Messages and activities commit together in ONE atomic store update.
    expect(stateWritesDuringCommit).toBe(1)
    expect(useChatStore.getState().messagesLoadedByThread.t2).toBe(true)
    expect(useChatStore.getState().activitiesLoadedByThread.t2).toBe(true)

    // After the brief idle delay, adjacent neighbors warm up in the background.
    vi.mocked(loadMessages).mockResolvedValue([])
    vi.mocked(loadThreadActivities).mockResolvedValue([])
    await vi.advanceTimersByTimeAsync(100)
    expect(loadMessages).toHaveBeenCalledWith("t1", { limit: 100, light: true })
    expect(loadMessages).toHaveBeenCalledWith("t3", { limit: 100, light: true })
  })

  it("keeps useActiveThreadMeta and useSidebarThreads stable across message hydration", () => {
    useChatStore.setState({
      threads: [makeThread("t1", "Alpha"), makeThread("t2", "Beta")],
      activeThreadId: "t1",
      messagesLoadedByThread: { t1: false, t2: false },
    })

    let metaRenders = 0
    let sidebarRenders = 0
    function Probe() {
      const meta = useActiveThreadMeta()
      const sidebar = useSidebarThreads(false)
      metaRenders += 1
      sidebarRenders += 1
      return (
        <div>
          {meta?.title}:{sidebar.threads.length}
        </div>
      )
    }

    mount(<Probe />)
    expect(metaRenders).toBe(1)
    expect(sidebarRenders).toBe(1)

    // Hydrating messages on the active thread must not re-render shell/sidebar consumers.
    act(() => {
      useChatStore.setState((s) => ({
        threads: s.threads.map((t) =>
          t.id === "t1"
            ? { ...t, messages: [makeMessage({ id: "m1", content: "hi" })] }
            : t
        ),
        messagesLoadedByThread: { ...s.messagesLoadedByThread, t1: true },
      }))
    })
    expect(metaRenders).toBe(1)
    expect(sidebarRenders).toBe(1)
  })

  it("swaps PromptInputProvider text via resetKey without remounting children", () => {
    let mountCount = 0
    function ChildProbe() {
      const controller = usePromptInputController()
      const mountedRef = useRef(false)
      useEffect(() => {
        if (!mountedRef.current) {
          mountedRef.current = true
          mountCount += 1
        }
      }, [])
      return <span data-testid="val">{controller.textInput.value}</span>
    }

    const container = mount(
      <PromptInputProvider resetKey="t1" initialInput="draft one">
        <ChildProbe />
      </PromptInputProvider>
    )
    expect(mountCount).toBe(1)
    expect(container.querySelector('[data-testid="val"]')?.textContent).toBe(
      "draft one"
    )

    mount(
      <PromptInputProvider resetKey="t2" initialInput="draft two">
        <ChildProbe />
      </PromptInputProvider>
    )
    expect(mountCount).toBe(1)
    expect(container.querySelector('[data-testid="val"]')?.textContent).toBe(
      "draft two"
    )
  })

  it("keeps ChatMessageItem memoized when providerSkills has a new array with equal entries", () => {
    const msg = makeMessage({ id: "m1" })
    const base = {
      msg,
      idx: 0,
      messages: [msg],
      activeThreadId: "t1",
      isLastMessage: true,
      turnDuration: 500,
      providerSkills: [{ name: "lint", displayName: "Lint" }],
      onRetry: () => {},
      onOpenConfirm: () => {},
      onOpenPlanModal: () => {},
    }
    expect(
      chatMessageItemPropsEqual(base, {
        ...base,
        providerSkills: [{ name: "lint", displayName: "Lint" }],
      })
    ).toBe(true)
    expect(
      chatMessageItemPropsEqual(base, {
        ...base,
        providerSkills: [{ name: "test", displayName: "Test" }],
      })
    ).toBe(false)
  })
})
