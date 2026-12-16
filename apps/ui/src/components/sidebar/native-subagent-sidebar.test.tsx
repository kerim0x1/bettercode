// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatThread, ToolCall } from "@betterc0de/schema"
import { TooltipProvider } from "@/components/ui/tooltip"
import { PromptProvider } from "@/components/dialogs/prompt-provider"
import { ToolCallGroup } from "@/components/chat/tool-call-group"
import { SidebarTaskList } from "@/components/sidebar/thread-task-list"
import { SidebarThreadList } from "@/components/sidebar/thread-list"
import { useChatStore } from "@/lib/chat-store"
import { emptyStreamState } from "@/lib/chat/types"
import {
  useNativeSubagentsByThread,
  useSubagentFocusStore,
} from "@/lib/native-subagents"
import { useSettingsStore } from "@/lib/settings-store"
import { usePendingDeletesStore } from "@/lib/pending-thread-deletes"
import { useAttentionStore } from "@/lib/attention-store"
import { useChatTreeExpansion } from "@/lib/chat-tree"
import { useFleetSelection } from "@/preview/live-fleet-data"
import { useLiveTeams } from "@/preview/live-orchestration"
import LiveFleetSidebar from "@/preview/live-fleet-sidebar"
import { getOrchestratorStatus } from "@/services/backend/orchestratorApi"

vi.mock("@/services/backend/coreApi", () => ({
  loadMessages: vi.fn(async () => []),
  upsertThreadMeta: vi.fn(async () => undefined),
  updateThreadSettings: vi.fn(async () => undefined),
}))
vi.mock("@/services/backend/chatApi", () => ({
  loadThreadActivities: vi.fn(async () => []),
  saveThreadModelSwitchActivity: vi.fn(async () => undefined),
}))
vi.mock("@/services/backend/orchestratorApi", () => ({
  getOrchestratorStatus: vi.fn(async () => null),
}))
vi.mock("@/services/backend/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/backend/runtime")>()),
  isRemoteRuntime: vi.fn(() => false),
  getRuntimeMode: vi.fn(() => "local"),
  isDesktopElectron: vi.fn(() => false),
}))
vi.mock("@/services/backend/gitApi", () => ({
  getGitStatus: vi.fn(async () => null),
  getGitPullRequest: vi.fn(async () => null),
}))
vi.mock("@/hooks/use-checkout-branches", () => ({
  useCheckoutBranches: () => new Map(),
}))
vi.mock("@/lib/ui-preview", () => ({
  affectUI: true,
  demoAvailable: false,
}))
vi.mock("@/lib/thread-pull-request", () => ({
  useThreadPullRequest: () => null,
}))

const createdAt = "2026-04-01T10:00:00.000Z"

function makeParentThread(toolCalls: ToolCall[] = []): ChatThread {
  return {
    id: "lead",
    title: "Refactor auth",
    createdAt,
    updatedAt: createdAt,
    projectName: "bettercode",
    projectPath: "/work/bettercode",
    session: {
      providerKind: "claude",
      providerInstanceId: "claude",
    },
    messages: [
      {
        id: "u1",
        role: "user",
        content: "Spawn 2 subagents to audit auth and tests",
        createdAt,
      },
      {
        id: "a1",
        role: "assistant",
        content: "Working on it",
        createdAt,
        toolCalls,
      },
    ],
  }
}

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  host = document.createElement("div")
  document.body.appendChild(host)
  root = createRoot(host)
  useChatStore.setState({
    threads: [],
    activeThreadId: null,
    streamingByThread: {},
    activitiesByThread: {},
    settingsByThread: {},
    draftsByThread: {},
    autonomyByThread: {},
    messagesLoadedByThread: {},
  })
  useSettingsStore.setState({
    archivedThreadIds: [],
    pinnedThreadIds: [],
    snoozedThreads: [],
  })
  usePendingDeletesStore.setState({ hidden: {} })
  useAttentionStore.setState({ byThread: {} })
  useChatTreeExpansion.setState({ byId: {} })
  useFleetSelection.setState({ expanded: undefined })
  useLiveTeams.setState({ teams: new Map() })
  useSubagentFocusStore.getState().clear()
  vi.mocked(getOrchestratorStatus).mockClear()
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe("chat-spawned subagents in left sidebar layouts", () => {
  it("skips the chat directory during text streaming and publishes only subagent changes", async () => {
    const parent = makeParentThread()
    let reads = 0
    const threads = [
      parent,
      ...Array.from({ length: 999 }, (_, index) => ({
        ...parent,
        get id() {
          reads++
          return `idle-${index}`
        },
        messages: [],
      })),
    ]
    let renders = 0
    function Directory() {
      const agents = useNativeSubagentsByThread(threads)
      renders++
      const agent = agents.get(parent.id)?.[0]
      return agent ? `${agent.title} ${agent.signal} ${agent.modelId}` : null
    }

    const stream = { ...emptyStreamState, isStreaming: true }
    useChatStore.setState({ streamingByThread: { lead: stream } })
    await act(async () => root.render(<Directory />))
    const initialRenders = renders
    reads = 0
    await act(async () => {
      for (let i = 0; i < 100; i++) {
        useChatStore.setState({
          streamingByThread: { lead: { ...stream, streamingText: String(i) } },
        })
      }
    })
    expect(reads).toBe(0)
    expect(renders).toBe(initialRenders)

    const tool: ToolCall = {
      id: "agent-1",
      name: "Agent",
      state: "input-available",
      startedAt: createdAt,
      input: { name: "Reviewer" },
    }
    await act(async () => {
      useChatStore
        .getState()
        .addToolCall(parent.id, { ...tool, id: "read", name: "Read" })
    })
    expect(renders).toBe(initialRenders)
    await act(async () => useChatStore.getState().addToolCall(parent.id, tool))
    expect(host.textContent).toContain("Reviewer working")
    await act(async () => {
      useChatStore.setState({
        settingsByThread: { lead: { selectedModel: "model" } },
      })
    })
    expect(host.textContent).toBe("Reviewer working model")
    const active = useChatStore.getState().streamingByThread.lead
    await act(async () => {
      useChatStore.setState({
        streamingByThread: { lead: { ...active, isStreaming: false } },
      })
    })
    expect(host.textContent).toBe("Reviewer done model")
    await act(async () => {
      useChatStore.setState({ streamingByThread: { other: active } })
    })
    expect(host.textContent).toBe("")
  })

  it("renders native subagents nested under parent cards in cards and compact layouts and focuses on click", async () => {
    const parent = makeParentThread([
      {
        id: "agent-1",
        name: "Agent",
        state: "input-available",
        startedAt: createdAt,
        input: {
          subagent_type: "Explore",
          description: "Audit auth routes",
          model: "claude-sonnet-4-6",
        },
      },
    ])
    useChatStore.setState({
      threads: [parent],
      messagesLoadedByThread: { lead: true },
      streamingByThread: {
        lead: {
          ...emptyStreamState,
          isStreaming: true,
          streamingTools: parent.messages[1].toolCalls ?? [],
        },
      },
    })

    await act(async () =>
      root.render(
        <TooltipProvider>
          <PromptProvider>
            <SidebarTaskList variant="cards" />
          </PromptProvider>
        </TooltipProvider>
      )
    )

    const group = host.querySelector(
      '[role="group"][aria-label="Chats under Refactor auth"]'
    )
    expect(group).not.toBeNull()
    const subRow = group!.querySelector<HTMLElement>(
      '[data-native-subagent="agent-1"][data-sub-agent][data-task-entry="compact"]'
    )
    expect(subRow).not.toBeNull()
    expect(subRow!.textContent).toContain("Explore")
    expect(subRow!.textContent).toContain("Audit auth routes")

    await act(async () => subRow!.click())
    expect(useChatStore.getState().activeThreadId).toBe("lead")
    expect(useSubagentFocusStore.getState().target).toMatchObject({
      threadId: "lead",
      toolId: "agent-1",
    })

    // Switch to compact layout and verify subagent row stays nested under parent.
    await act(async () =>
      root.render(
        <TooltipProvider>
          <PromptProvider>
            <SidebarTaskList variant="compact" />
          </PromptProvider>
        </TooltipProvider>
      )
    )
    expect(
      host.querySelector('[data-native-subagent="agent-1"][data-sub-agent]')
    ).not.toBeNull()
  })

  it("renders native subagents nested under parent chats in folders layout", async () => {
    const parent = makeParentThread([
      {
        id: "agent-1",
        name: "Agent",
        state: "output-available",
        startedAt: createdAt,
        completedAt: "2026-04-01T10:00:04.000Z",
        durationMs: 4000,
        input: {
          name: "Security Reviewer",
          description: "Check token verification",
        },
      },
    ])
    useChatStore.setState({
      threads: [parent],
      messagesLoadedByThread: { lead: true },
    })

    await act(async () =>
      root.render(
        <TooltipProvider>
          <PromptProvider>
            <SidebarThreadList minimal />
          </PromptProvider>
        </TooltipProvider>
      )
    )

    // Expand the project folder first (folders start collapsed).
    const folderToggle = host.querySelector<HTMLButtonElement>(
      'button[aria-expanded="false"]'
    )
    expect(folderToggle).not.toBeNull()
    await act(async () => folderToggle!.click())

    const subRow = host.querySelector<HTMLElement>(
      '[data-native-subagent="agent-1"][data-sidebar-chat="folders"]'
    )
    expect(subRow).not.toBeNull()
    expect(subRow!.textContent).toContain("Security Reviewer")
    expect(subRow!.textContent).toContain("4.0s")
  })

  it("renders native subagents in Fleet sidebar without polling Orchestrator status", async () => {
    const parent = makeParentThread([
      {
        id: "agent-1",
        name: "spawnAgent",
        state: "output-available",
        startedAt: createdAt,
        completedAt: "2026-04-01T10:00:02.000Z",
        durationMs: 2000,
        input: {
          name: "Test Runner",
          message: "Execute unit tests",
        },
      },
    ])
    useChatStore.setState({
      threads: [parent],
      messagesLoadedByThread: { lead: true },
    })
    const onClose = vi.fn()

    await act(async () =>
      root.render(
        <TooltipProvider>
          <LiveFleetSidebar
            providers={[]}
            search=""
            overview={false}
            onOverview={vi.fn()}
            onClose={onClose}
            onNewThread={vi.fn()}
          />
        </TooltipProvider>
      )
    )

    expect(host.textContent).toContain("1/1 done")
    const subRow = host.querySelector<HTMLButtonElement>(
      ".fleet-sub-row .fleet-chat-row"
    )
    expect(subRow).not.toBeNull()
    expect(subRow!.textContent).toContain("Test Runner")
    expect(subRow!.getAttribute("draggable")).toBe("false")
    expect(
      host.querySelector('button[aria-label="Open Test Runner to the right"]')
    ).toBeNull()
    expect(getOrchestratorStatus).not.toHaveBeenCalled()

    await act(async () => subRow!.click())
    expect(onClose).toHaveBeenCalled()
    expect(useSubagentFocusStore.getState().target).toMatchObject({
      threadId: "lead",
      toolId: "agent-1",
    })
  })

  it("keeps [Sub Agent] worker threads nested under their parent card even before orchestrationWorker setting is persisted", async () => {
    const parent = makeParentThread()
    const worker: ChatThread = {
      id: "worker-thread-1",
      title: "[Sub Agent] Auditor",
      parentThreadId: "lead",
      createdAt,
      updatedAt: createdAt,
      projectName: "bettercode",
      projectPath: "/work/bettercode",
      messages: [],
    }
    useChatStore.setState({
      threads: [parent, worker],
      messagesLoadedByThread: { lead: true, "worker-thread-1": true },
      settingsByThread: {},
    })

    await act(async () =>
      root.render(
        <TooltipProvider>
          <PromptProvider>
            <SidebarTaskList variant="cards" />
          </PromptProvider>
        </TooltipProvider>
      )
    )

    const group = host.querySelector(
      '[role="group"][aria-label="Chats under Refactor auth"]'
    )
    expect(group).not.toBeNull()
    const workerRow = group!.querySelector(
      '[data-sub-agent][data-task-entry="compact"]'
    )
    expect(workerRow).not.toBeNull()
    expect(workerRow!.textContent).toContain("[Sub Agent] Auditor")
  })
})

describe("ToolCallGroup subagent click-to-focus", () => {
  it("opens a closed ToolCallGroup and expands the targeted subagent ToolCallItem", async () => {
    const tools: ToolCall[] = [
      {
        id: "agent-1",
        name: "Agent",
        state: "output-available",
        startedAt: createdAt,
        completedAt: "2026-04-01T10:00:03.000Z",
        durationMs: 3000,
        input: { subagent_type: "Explore", prompt: "Inspect routes" },
        output: "Found 4 route handlers",
      },
      {
        id: "agent-2",
        name: "Agent",
        state: "output-available",
        startedAt: createdAt,
        completedAt: "2026-04-01T10:00:04.000Z",
        durationMs: 4000,
        input: { subagent_type: "Plan", prompt: "Draft migration" },
        output: "Plan ready",
      },
    ]

    await act(async () =>
      root.render(<ToolCallGroup tools={tools} defaultOpen={false} />)
    )

    expect(host.querySelector('[data-subagent-tool-id="agent-2"]')).toBeNull()

    await act(async () => {
      useSubagentFocusStore.getState().focus({
        threadId: "lead",
        toolId: "agent-2",
      })
    })

    const focusedRow = host.querySelector('[data-subagent-tool-id="agent-2"]')
    expect(focusedRow).not.toBeNull()
    expect(focusedRow!.querySelector('[data-open="true"]')).not.toBeNull()
    expect(focusedRow!.textContent).toContain("Plan ready")
  })
})
