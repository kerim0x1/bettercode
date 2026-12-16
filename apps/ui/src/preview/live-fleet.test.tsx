// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  orchestratorSessionSchema,
  type AutomationView,
  type ChatThread,
} from "@betterc0de/schema"
import { TooltipProvider } from "@/components/ui/tooltip"
import { OrchestratorTeamStatus } from "@/components/chat/orchestrator-team-status"
import { useThreadStatus } from "./status-ping"
import { usePanes, type PaneLayout } from "@/hooks/use-panes"
import { useChatStore } from "@/lib/chat-store"
import { emptyStreamState } from "@/lib/chat/types"
import { openChatListSlot, useChatListNavStore } from "@/lib/chat-list-nav"
import { usePreferencesStore } from "@/lib/preferences-store"
import { useSettingsStore } from "@/lib/settings-store"
import { usePendingDeletesStore } from "@/lib/pending-thread-deletes"
import * as clipboard from "@/lib/clipboard"
import * as workspaceGit from "@/lib/workspace-git-store"
import * as git from "@/services/backend/gitApi"
import { getOrchestratorStatus } from "@/services/backend/orchestratorApi"
import { loadMessages } from "@/services/backend/coreApi"
import { isRemoteRuntime } from "@/services/backend/runtime"
import { ipcApi } from "@/services/ipc-facade"
import { listProjectAgents } from "@/services/backend/workspaceApi"
import {
  useFleetSelection,
  useLiveChatBranches,
  useLiveFleet,
  type LiveBranch,
} from "./live-fleet-data"
import { useLiveTeams } from "./live-orchestration"
import LiveFleetSidebar from "./live-fleet-sidebar"
import LiveAgents from "./live-agents"
import { LiveWorkflow, workflowGraph } from "./live-workflow"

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
  getOrchestratorStatus: vi.fn(),
}))
vi.mock("@/services/backend/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/backend/runtime")>()),
  isRemoteRuntime: vi.fn(() => false),
}))
vi.mock("@/services/backend/workspaceApi", () => ({
  listProjectAgents: vi.fn(),
}))
vi.mock("@/lib/runtime-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/runtime-config")>()),
  canManageRuntimeConfig: () => true,
}))
vi.mock("@/hooks/use-providers", () => ({ useProviders: () => [] }))

const createdAt = "2026-01-01T10:00:00Z"
const lead: ChatThread = {
  id: "lead",
  title: "Migration",
  createdAt,
  updatedAt: createdAt,
  projectName: "Project",
  projectPath: "/work",
  messages: [],
  usage: { totalCostUsd: 1.24 },
}
const team = orchestratorSessionSchema.parse({
  threadId: lead.id,
  projectPath: lead.projectPath,
  status: "ready",
  permissionLevel: "read-only",
  createdAt,
  team: {
    main: {
      providerKind: "claude",
      providerInstanceId: "main",
      modelId: "fable",
    },
    members: [
      {
        id: "actor",
        name: "Builder",
        role: "Implement",
        providerKind: "codex",
        providerInstanceId: "worker",
        modelId: "gpt-6",
      },
    ],
  },
  jobs: [
    {
      id: "job",
      memberId: "actor",
      name: "Review",
      threadId: "worker",
      task: "Check migration",
      createdAt,
      status: "waiting",
      output: "",
      error: null,
      truncated: false,
      finishedAt: null,
    },
  ],
})
const automation: AutomationView = {
  id: "schedule",
  name: "Scheduled review",
  projectPath: "/work",
  prompt: "Check commits",
  providerKind: "codex",
  providerInstanceId: "worker",
  modelId: "gpt-6",
  modelSelection: null,
  reasoningEffort: null,
  permissionLevel: "read-only",
  runLocation: "worktree",
  trigger: {
    type: "schedule",
    schedule: { kind: "interval", every: 5, unit: "minutes" },
  },
  enabled: true,
  createdAt,
  updatedAt: createdAt,
  nextRunAt: createdAt,
  running: false,
  webhook: null,
  lastRun: {
    id: "run",
    status: "failed",
    error: "Project unavailable",
    trigger: "schedule",
    scheduledFor: createdAt,
    startedAt: createdAt,
    finishedAt: createdAt,
    threadTitle: "Review run",
    threadId: "run-chat",
    deliveryId: null,
  },
}

let layout: PaneLayout
const props = {
  providers: [],
  onPage: vi.fn(),
  onClose: vi.fn(),
  onOverview: vi.fn(),
  search: "",
  onNewThread: () =>
    window.dispatchEvent(
      new CustomEvent("betterc0de:open-thread", { detail: { newTab: true } })
    ),
}
function Workspace({ page }: { page: "fleet" | "agents" }) {
  layout = usePanes().paneLayout
  return (
    <TooltipProvider>
      <LiveFleetSidebar {...props} overview={page === "fleet"} />
      <LiveAgents page={page} {...props} />
    </TooltipProvider>
  )
}

describe("Live agent workspace", () => {
  let host: HTMLDivElement
  let root: Root
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    vi.mocked(getOrchestratorStatus).mockResolvedValue(team)
    vi.spyOn(git, "isGitRepo").mockResolvedValue(false)
    vi.spyOn(git, "gitListPullRequests").mockResolvedValue({
      available: false,
      pullRequests: [],
    })
    vi.mocked(isRemoteRuntime).mockReturnValue(false)
    vi.mocked(listProjectAgents).mockResolvedValue([])
    vi.spyOn(ipcApi.subagent, "list").mockResolvedValue([])
    vi.spyOn(ipcApi.subagent, "save").mockResolvedValue({ id: "reviewer" })
    usePreferencesStore.setState({ appMode: "agent" })
    useSettingsStore.setState({ archivedThreadIds: [] })
    usePendingDeletesStore.setState({ hidden: {} })
    useLiveTeams.setState({ teams: new Map() })
    useFleetSelection.setState({ expanded: undefined })
    useChatStore.setState({
      ...useChatStore.getInitialState(),
      threads: [lead],
      activeThreadId: lead.id,
      settingsByThread: {
        lead: { orchestration: { enabled: true, providers: ["codex"] } },
      },
      draftsByThread: { lead: "Keep me" },
    })
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    useChatStore.getState().setActiveThread(null)
    vi.clearAllMocks()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  const select = (selector: string) => {
    const button = document.querySelector<HTMLButtonElement>(selector)
    expect(button, selector).toBeTruthy()
    return button!
  }
  async function click(selector: string) {
    await act(async () => select(selector).click())
  }
  async function clickText(label: string) {
    const button = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === label
    )
    expect(button, label).toBeTruthy()
    await act(async () => button!.click())
  }

  it("keeps a tools-only turn out of the team UI until the main agent creates a job", async () => {
    vi.useFakeTimers()
    try {
      const offered = {
        ...team,
        mode: "chat" as const,
        allowedProviders: ["codex" as const],
        promptMessageId: "auto",
        jobs: [],
      }
      useChatStore.setState({
        settingsByThread: {},
        streamingByThread: {
          lead: {
            ...emptyStreamState,
            isStreaming: true,
            orchestrationPrompt: true,
          },
        },
      })
      vi.mocked(getOrchestratorStatus).mockResolvedValue(offered)
      let rows: LiveBranch[] = []
      function Probe() {
        rows = useLiveFleet([]).branches
        return <OrchestratorTeamStatus threadId={lead.id} />
      }
      await act(async () =>
        root.render(
          <TooltipProvider>
            <Probe />
          </TooltipProvider>
        )
      )
      expect(rows).toHaveLength(1)
      expect(rows[0]?.role).toBe("Chat")
      expect(rows[0]?.children).toHaveLength(0)
      expect(rows[0]?.session).toBeUndefined()
      expect(host.querySelector('[data-turn-panel="agents"]')).toBeNull()
      expect(
        useChatStore.getState().settingsByThread.lead?.orchestration
      ).toBeUndefined()
      vi.mocked(getOrchestratorStatus).mockResolvedValue({
        ...offered,
        currentTaskCount: 1,
        jobs: team.jobs,
      })
      await act(async () => vi.advanceTimersByTimeAsync(1000))
      expect(rows[0]?.role).toBe("Orchestrator")
      expect(rows[0]?.children).toHaveLength(1)
      expect(host.querySelector('[data-agent-job="waiting"]')).toBeTruthy()
      expect(host.textContent).not.toContain("assigned")
      expect(host.textContent).toContain("1 waiting")
      expect(
        useChatStore.getState().settingsByThread.lead?.orchestration
      ).toBeUndefined()
      vi.mocked(getOrchestratorStatus).mockResolvedValue({
        ...offered,
        promptMessageId: "solo-follow-up",
        jobs: [
          {
            ...team.jobs[0]!,
            promptMessageId: "auto",
            status: "completed",
            finishedAt: createdAt,
          },
        ],
      })
      await act(async () => vi.advanceTimersByTimeAsync(1000))
      expect(host.querySelector('[data-agent-job="completed"]')).toBeTruthy()
      expect(host.textContent).not.toMatch(/Stop all|End session/)
    } finally {
      vi.useRealTimers()
    }
  })

  it("continues to show a manually configured team before it gets its first task", async () => {
    vi.mocked(getOrchestratorStatus).mockResolvedValue({ ...team, jobs: [] })
    await act(async () =>
      root.render(
        <TooltipProvider>
          <OrchestratorTeamStatus threadId={lead.id} />
        </TooltipProvider>
      )
    )
    expect(host.textContent).toContain("No tasks delegated yet.")
  })

  it("discovers assignments from an unfocused temporary turn without opening its transcript", async () => {
    vi.useFakeTimers()
    try {
      const offered = {
        ...team,
        mode: "chat" as const,
        promptMessageId: "automatic",
        jobs: [],
      }
      useChatStore.setState({
        settingsByThread: {},
        activeThreadId: "other",
        threads: [lead, { ...lead, id: "other", title: "Notes" }],
        streamingByThread: {
          lead: {
            ...emptyStreamState,
            isStreaming: true,
            orchestrationPrompt: true,
          },
        },
      })
      vi.mocked(getOrchestratorStatus).mockResolvedValue(offered)
      let rows: LiveBranch[] = []
      function Probe() {
        rows = useLiveFleet([]).branches
        return null
      }
      await act(async () => root.render(<Probe />))
      const current = () => rows.find((row) => row.id === lead.id)
      expect(current()?.role).toBe("Chat")
      expect(getOrchestratorStatus).toHaveBeenCalledTimes(1)
      vi.mocked(getOrchestratorStatus).mockResolvedValue({
        ...offered,
        currentTaskCount: 1,
        jobs: team.jobs,
      })
      await act(async () => vi.advanceTimersByTimeAsync(2600))
      expect(current()?.role).toBe("Orchestrator")
      expect(current()?.children[0]?.id).toBe("worker")
      expect(useChatStore.getState().activeThreadId).toBe("other")
      expect(loadMessages).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it("discovers a prompt team after an empty probe and restores its status without enabling manual delegation", async () => {
    vi.useFakeTimers()
    try {
      useChatStore.setState({ settingsByThread: {} })
      vi.mocked(getOrchestratorStatus).mockResolvedValue(null)
      const renderStatus = () =>
        root.render(
          <TooltipProvider>
            <OrchestratorTeamStatus threadId={lead.id} />
          </TooltipProvider>
        )
      await act(async () => renderStatus())
      await act(async () => vi.advanceTimersByTimeAsync(300))
      expect(getOrchestratorStatus).toHaveBeenCalledTimes(1)
      vi.mocked(getOrchestratorStatus).mockResolvedValue({
        ...team,
        mode: "chat",
        allowedProviders: ["codex"],
        promptTaskCount: 20,
        currentTaskCount: 20,
        team: { ...team.team, maxTasks: 20, maxConcurrent: 4 },
        jobs: Array.from({ length: 20 }, (_, i) => ({
          ...team.jobs[0]!,
          id: `task-${i}`,
          threadId: `worker-${i}`,
          name: `Builder #${i + 1}`,
          role: `Worker ${i + 1} of 20`,
          status: i < 16 ? "queued" : i === 16 ? "waiting" : "running",
        })),
      })
      await act(async () => {
        useChatStore.getState().setStreamingModelId(lead.id, "fable", true)
        useChatStore.getState().appendStreamDelta(lead.id, "")
      })
      expect(host.textContent).toContain("20 of 20 assigned")
      expect(host.textContent).toContain("3 running · 16 queued · 1 waiting")
      expect(host.querySelectorAll("[data-agent-job]")).toHaveLength(20)
      const first = host.querySelector("[data-agent-job]")!
      expect(first.getAttribute("data-agent-job")).toBe("waiting")
      expect(first.textContent?.match(/Builder/g)).toHaveLength(1)
      expect(
        useChatStore.getState().settingsByThread.lead?.orchestration
      ).toBeUndefined()
      await act(async () => root.render(null))
      useChatStore.getState().clearStreaming(lead.id)
      await act(async () => renderStatus())
      await act(async () => vi.advanceTimersByTimeAsync(300))
      expect(host.querySelector('[data-agent-job="waiting"]')).toBeTruthy()
      expect(
        useChatStore.getState().settingsByThread.lead?.orchestration
      ).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it("discovers workers in the transcript, opens their chat and reconciles a reused worker's next task", async () => {
    function Status() {
      const thread = useChatStore((s) =>
        s.threads.find((t) => t.id === "worker")
      )
      const { label } = useThreadStatus(thread ?? lead)
      return <output>{label}</output>
    }
    vi.useFakeTimers()
    try {
      await act(async () =>
        root.render(
          <TooltipProvider>
            <OrchestratorTeamStatus threadId={lead.id} />
            <Status />
          </TooltipProvider>
        )
      )
      expect(useChatStore.getState().threads).toHaveLength(2)
      expect(useChatStore.getState().activeThreadId).toBe("lead")
      expect(host.querySelector("output")?.textContent).toBe("Needs you")
      const opened = vi.fn()
      window.addEventListener("betterc0de:open-thread", opened, { once: true })
      await click('[data-agent-job="waiting"]')
      expect(opened).toHaveBeenCalledWith(
        expect.objectContaining({
          detail: expect.objectContaining({ threadId: "worker" }),
        })
      )
      expect(useChatStore.getState().activeThreadId).toBe("worker")
      const first = team.jobs[0]!
      vi.mocked(getOrchestratorStatus).mockResolvedValue({
        ...team,
        jobs: [
          { ...first, status: "completed", finishedAt: createdAt },
          { ...first, id: "again", status: "running", role: "Verify changes" },
        ],
      })
      const before = vi.mocked(loadMessages).mock.calls.length
      await act(async () => vi.advanceTimersByTimeAsync(1000))
      expect(host.querySelectorAll("[data-agent-job]")).toHaveLength(1)
      expect(
        host.querySelector('[data-agent-job="running"]')?.textContent
      ).toContain("Verify changes")
      expect(host.querySelector("output")?.textContent).toBe("Running")
      expect(vi.mocked(loadMessages).mock.calls.length).toBeGreaterThan(before)
      expect(useChatStore.getState().threads).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("shares live jobs and expansion, and opens separate worker panes without replacing the lead", async () => {
    await act(async () => root.render(<Workspace page="fleet" />))
    expect(getOrchestratorStatus).toHaveBeenCalledTimes(1)
    expect(host.querySelector(".fleet-heading")?.textContent).toContain("$1.24")
    expect(host.querySelector(".fleet-child")?.textContent).toContain(
      "Check migration"
    )
    expect(useChatStore.getState().threads).toHaveLength(1)
    await click(".fleet-toggle")
    expect(host.querySelector(".fleet-child")).toBeNull()
    expect(useChatListNavStore.getState().order).toEqual(["lead"])
    await click(".fleet-lead")
    expect(useChatListNavStore.getState().order).toEqual(["lead", "worker"])
    await click('.fleet-sub-row [title="Open to the right"]')
    expect(layout.panes.map((pane) => pane.primaryThreadId)).toEqual([
      "lead",
      "worker",
    ])
    expect(useChatStore.getState().activeThreadId).toBe("worker")
    expect(useChatStore.getState().draftsByThread.lead).toBe("Keep me")
    expect(useChatStore.getState().settingsByThread.worker).toMatchObject({
      orchestrationWorker: true,
      selectedModel: "gpt-6",
      permissionLevel: "read-only",
    })
    await click(".fleet-main-row button")
    expect(useChatStore.getState().activeThreadId).toBe("lead")
    expect(layout.activePaneId).toBe(layout.panes[0]!.id)
    await click(".fleet-child")
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "Needs you"
    )
    await clickText("Review in chat")
    expect(layout.activePaneId).toBe(layout.panes[1]!.id)
    expect(useChatStore.getState().threads).toHaveLength(2)
  })

  it("keeps ordinary forks distinct and never revives archived or pending-deletion chats", async () => {
    const child = {
      ...lead,
      id: "fork",
      title: "Alternative",
      parentThreadId: lead.id,
    }
    useChatStore.setState({
      threads: [lead, child, { ...child, id: "hidden", title: "Hidden fork" }],
    })
    useSettingsStore.setState({ archivedThreadIds: ["worker"] })
    usePendingDeletesStore.setState({ hidden: { hidden: true } })
    await act(async () => root.render(<Workspace page="fleet" />))
    expect(host.querySelector(".fleet-child")?.textContent).toContain("Fork")
    expect(useChatListNavStore.getState().order).toEqual(["lead", "fork"])
    expect(host.textContent).not.toContain("Check migration")
    expect(host.textContent).not.toContain("Hidden fork")
    expect(host.textContent).not.toContain("Pulse")
  })

  it("shares the actual model, timer, context and location across the lead and worker views", async () => {
    const now = Date.parse(createdAt) + 62000
    vi.spyOn(Date, "now").mockReturnValue(now)
    useChatStore.setState({
      threads: [
        {
          ...lead,
          branch: "project/review",
          lastModelId: "gpt-6-mini",
          usage: { usedTokens: 123 },
        },
        {
          ...lead,
          id: "worker",
          title: "[Agent] Review",
          projectName: "Storefront",
          projectPath: "/checkout/store",
          branch: "fix/totals",
          worktreePath: "/trees/commission",
          lastModelId: "gpt-6-mini",
          usage: { usedTokens: 14000 },
        },
      ],
      streamingByThread: {
        lead: {
          ...emptyStreamState,
          isStreaming: true,
          streamingModelId: "anthropic/claude-sonnet-5",
          turnStartedAt: Date.parse(createdAt),
        },
      },
      activitiesByThread: {
        lead: [
          {
            id: "usage",
            threadId: lead.id,
            createdAt,
            kind: "context-window.updated",
            tone: "info",
            summary: "",
            payload: { usedTokens: 24567, maxTokens: 100000 },
          },
        ],
      },
    })
    await act(async () => root.render(<Workspace page="fleet" />))
    for (const selector of [".fleet-main-row", ".fleet-lead"]) {
      const row = select(selector)
      expect(row.querySelector("img")?.alt).toBe("Claude")
      expect(row.querySelector(".compact-model")?.textContent).toContain(
        "Sonnet"
      )
      expect(row.querySelector("time")?.textContent).toBe("1m 2s")
      expect(row.querySelector("[data-chat-ping=working]")).toBeTruthy()
      expect(
        row.querySelector(".compact-context")?.getAttribute("aria-label")
      ).toContain("24,567 of 100,000")
      expect(row.querySelector(".compact-repo")?.textContent).toContain(
        "project/review"
      )
    }
    for (const selector of [".fleet-sub-row", ".fleet-child"]) {
      const row = select(selector)
      expect(row.querySelector("img")?.alt).toBe("OpenAI")
      expect(row.querySelector(".compact-model")?.textContent).toBe(
        "GPT-6-Mini"
      )
      expect(row.querySelector("time")?.textContent).toBe("1m")
      expect(row.querySelector("[data-chat-ping=approval]")).toBeTruthy()
      expect(row.querySelector(".compact-context")?.textContent).toBe("14K")
      expect(row.querySelector(".compact-context i")).toBeNull()
      expect(
        row.querySelector('[aria-label="/checkout/store"]')?.textContent
      ).toBe("Storefront")
      expect(row.querySelector('[aria-label="Branch fix/totals"]')).toBeTruthy()
      expect(
        row.querySelector('[aria-label="Worktree /trees/commission"]')
      ).toBeTruthy()
    }
    expect(git.isGitRepo).not.toHaveBeenCalled()
    await click(".fleet-child")
    expect(select('[role="dialog"]').textContent).toContain(
      "14,000 context tokens"
    )
    expect(select('[role="dialog"]').textContent).toContain("/trees/commission")
    expect(loadMessages).not.toHaveBeenCalled()
  })

  it("looks up the visible worktree once, without probing inherited or provider paths", async () => {
    vi.mocked(git.isGitRepo).mockResolvedValue(true)
    const list = vi.spyOn(git, "gitListBranches").mockResolvedValue({
      current: "fix/fees",
      branches: ["fix/fees"],
    })
    useChatStore.setState({
      threads: [
        { ...lead, worktreePath: "/trees/warehouse" },
        {
          ...lead,
          id: "other",
          projectPath: "",
          session: { cwd: "/provider" },
        },
      ],
    })
    await act(async () => root.render(<Workspace page="fleet" />))
    expect(list).toHaveBeenCalledExactlyOnceWith("/trees/warehouse")
    expect(
      host.querySelectorAll('[aria-label="Current branch fix/fees"]')
    ).toHaveLength(2)
    expect(select(".fleet-child").querySelector(".compact-context")).toBeNull()
    expect(select(".fleet-child").textContent).not.toContain("fix/fees")
    await click('[title="Inspect lead"]')
    expect(select('[role="dialog"]').textContent).toContain("Current branch")
    expect(select('[role="dialog"]').textContent).toContain("fix/fees")
  })

  it("finds workers by their current branch after folding and only reads expanded checkouts", async () => {
    vi.mocked(git.isGitRepo).mockResolvedValue(true)
    const list = vi.spyOn(git, "gitListBranches").mockResolvedValue({
      current: "fix/late",
      branches: ["fix/late"],
    })
    useFleetSelection.setState({ expanded: null })
    useChatStore.setState({
      threads: [
        { ...lead, branch: "main" },
        {
          ...lead,
          id: "worker",
          parentThreadId: lead.id,
          worktreePath: "/trees/commission",
        },
      ],
    })
    await act(async () => root.render(<Workspace page="fleet" />))
    expect(list).not.toHaveBeenCalled()
    await click(".fleet-toggle")
    expect(list).toHaveBeenCalledExactlyOnceWith("/trees/commission")
    await click(".fleet-toggle")
    expect(host.querySelector(".fleet-child")).toBeNull()
    const input = host.querySelector("input[aria-label='Search fleet']")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, "fix/late")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(select(".fleet-child").textContent).toContain("fix/late")
    expect(select(".fleet-lead").textContent).toContain("main")
    expect(list).toHaveBeenCalledTimes(1)
  })

  it("groups leads by checkout before paging and keeps each worker attached to its own lead", async () => {
    useChatStore.setState({
      threads: [
        lead,
        { ...lead, id: "tree", title: "Worktree", worktreePath: "/trees/work" },
        {
          ...lead,
          id: "elsewhere",
          title: "Other",
          projectPath: "/other/work",
        },
        {
          ...lead,
          id: "worker",
          parentThreadId: lead.id,
          projectPath: "/other/work",
        },
        ...Array.from({ length: 6 }, (_, index) => ({
          ...lead,
          id: "sibling-" + index,
          title: "Chat sibling " + index,
        })),
      ],
    })
    await act(async () => root.render(<Workspace page="fleet" />))
    expect(host.querySelectorAll(".fleet-folder")).toHaveLength(1)
    const first = select('.fleet-folder[aria-label="/work"]')
    expect(first.querySelector("small")?.textContent).toBe("6 of 7")
    expect(first.querySelectorAll(".fleet-lead")).toHaveLength(6)
    expect(first.querySelector(".fleet-child")?.textContent).toContain("Review")
    expect(first.querySelectorAll(".fleet-wires path")).toHaveLength(1)
    await click('[aria-label="Next chats"]')
    const folders = Array.from(host.querySelectorAll(".fleet-folder"))
    expect(folders.map((item) => item.getAttribute("aria-label"))).toEqual([
      "/work",
      "/trees/work",
      "/other/work",
    ])
    expect(folders[0]?.querySelector("small")?.textContent).toBe("1 of 7")
    expect(host.querySelector(".fleet-child")).toBeNull()
    const buttons = host.querySelectorAll<HTMLButtonElement>(".fleet-lead")
    await act(async () => {
      buttons[0]!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true })
      )
    })
    expect(document.activeElement).toBe(buttons[2])
    await click('[aria-label="Previous chats"]')
    expect(select(".fleet-child").textContent).toContain("Check migration")
  })

  it("keeps the directory stable on token and tool payload changes but updates visible activity", async () => {
    const stream = {
      ...emptyStreamState,
      isStreaming: true,
      streamingModelId: "gpt-6",
    }
    const activity = {
      id: "tool",
      threadId: lead.id,
      createdAt,
      kind: "tool.updated",
      tone: "tool" as const,
      summary: "Check changes",
      payload: { output: "first" },
    }
    useChatStore.setState({
      threads: [
        lead,
        ...Array.from({ length: 300 }, (_, index) => ({
          ...lead,
          id: "other-" + index,
        })),
      ],
      streamingByThread: { lead: stream },
      activitiesByThread: { lead: [activity] },
    })
    let rows: LiveBranch[] = []
    const providers: never[] = []
    function Probe() {
      rows = useLiveChatBranches(providers)
      return null
    }
    await act(async () => root.render(<Probe />))
    const initial = rows
    expect(initial[0]?.work).toBe("Check changes")
    await act(async () => {
      useChatStore.setState({
        streamingByThread: { lead: { ...stream, streamingText: "more" } },
        activitiesByThread: {
          lead: [{ ...activity, payload: { output: "second" } }],
        },
      })
    })
    expect(rows).toBe(initial)
    await act(async () => {
      useChatStore.setState({
        activitiesByThread: { lead: [{ ...activity, summary: "Run tests" }] },
        streamingByThread: {},
      })
    })
    expect(rows[0]?.work).toBe("Run tests")
    expect(rows[0]?.signal).not.toBe("working")
  })

  it("uses saved chat status and workspace metadata without fetching transcripts", async () => {
    const empty = workspaceGit.getWorkspaceGitSnapshot(null)
    vi.spyOn(workspaceGit, "getWorkspaceGitSnapshot").mockImplementation(
      (cwd) =>
        cwd === "/trees/check"
          ? {
              ...empty,
              cwd,
              isRepo: true,
              updatedAt: 1,
              status: {
                branch: "review",
                is_clean: true,
                staged: [],
                modified: [],
                untracked: [],
                ahead: 0,
                behind: 0,
                upstream: null,
              },
            }
          : empty
    )
    const saved: ChatThread = {
      ...lead,
      session: { status: "stopped", lastError: "Provider session failed." },
      lastMessage: { role: "assistant", createdAt },
      projectPath: "C:\\Projects\\Portal",
      projectName: "",
      branch: "feature/analytics",
      worktreePath: "D:\\worktrees\\portal-test",
      lastModelId: "gpt-6-astra",
    }
    useChatStore.setState({
      settingsByThread: {},
      threads: [
        saved,
        { ...lead, id: "idle", session: saved.session },
        { ...lead, id: "errored", session: { status: "error" } },
        { ...lead, id: "working", session: { activeTurnId: "turn" } },
        {
          ...lead,
          id: "paused",
          worktreePath: "/trees/check",
          lastTurn: { kind: "turn.aborted", createdAt },
        },
      ],
    })
    let rows: LiveBranch[] = []
    function Probe() {
      rows = useLiveFleet([]).branches
      return null
    }
    await act(async () => root.render(<Probe />))
    expect(rows.map((item) => item.signal)).toEqual([
      "done",
      "idle",
      "error",
      "working",
      "paused",
    ])
    expect(rows[4]?.branch).toBe("review")
    expect(rows[1]?.branch).toBeUndefined()
    expect(rows[0]).toMatchObject({
      path: saved.projectPath,
      project: "Portal",
      branch: saved.branch,
      worktreePath: saved.worktreePath,
      model: "GPT-6-Astra",
    })
    expect(rows.some((item) => item.work === "Provider session failed.")).toBe(
      false
    )
    await act(async () => {
      useChatStore.setState({
        threads: [
          {
            ...lead,
            projectPath: "",
            session: { status: "ready", cwd: "/local/project" },
          },
        ],
      })
    })
    expect(rows[0]).toMatchObject({ signal: "idle", path: "/local/project" })
    expect(rows[0]?.branch).toBeUndefined()
    expect(rows[0]?.worktreePath).toBeUndefined()
    expect(loadMessages).not.toHaveBeenCalled()
    expect(getOrchestratorStatus).not.toHaveBeenCalled()
  })

  it("shows repository, branch and independent worktree paths in chat details", async () => {
    const copy = vi.spyOn(clipboard, "copyText").mockResolvedValue(true)
    useChatStore.setState({
      settingsByThread: {},
      threads: [
        {
          ...lead,
          branch: "fix/totals",
          worktreePath: "/trees/commission",
          usage: { usedTokens: 14000, maxTokens: 28000 },
        },
      ],
    })
    await act(async () => root.render(<Workspace page="fleet" />))
    await click(".fleet-lead")
    expect(document.activeElement).toBe(
      document.querySelector('[data-slot="dialog-title"]')
    )
    const rows = document.querySelectorAll('[role="dialog"] dl dd')
    expect(Array.from(rows, (row) => row.textContent)).toEqual([
      lead.projectPath,
      "fix/totals",
      "/trees/commission",
    ])
    expect(
      document.querySelector(".compact-detail-usage")?.textContent
    ).toContain("14,000 of 28,000 context tokens")
    for (const row of rows) {
      await act(async () => row.querySelector("button")!.click())
      expect(copy).toHaveBeenLastCalledWith(row.textContent)
      expect(row.querySelector("button")?.getAttribute("aria-label")).toBe(
        "Copied"
      )
    }
  })

  it("uses the same worker identity and permissions on a keyboard jump before adoption", async () => {
    await act(async () => root.render(<Workspace page="fleet" />))
    expect(useChatStore.getState().threads).toHaveLength(1)
    await act(async () => {
      expect(openChatListSlot(2)).toBe(true)
    })
    expect(useChatStore.getState().activeThreadId).toBe("worker")
    expect(useChatStore.getState().settingsByThread.worker).toMatchObject({
      orchestrationWorker: true,
      permissionLevel: "read-only",
    })
    expect(useChatStore.getState().draftsByThread.lead).toBe("Keep me")
  })

  it("discovers a worker on a running team while an unrelated chat is open", async () => {
    useChatStore.setState({
      activeThreadId: "other",
      threads: [
        { ...lead, session: { activeTurnId: "turn" } },
        { ...lead, id: "other", title: "Notes" },
      ],
    })
    useFleetSelection.setState({ expanded: null })
    await act(async () => root.render(<Workspace page="fleet" />))
    expect(getOrchestratorStatus).toHaveBeenCalledTimes(1)
    expect(getOrchestratorStatus).toHaveBeenCalledWith(
      "lead",
      expect.any(AbortSignal)
    )
    expect(host.querySelector(".fleet-main-row")?.textContent).toContain(
      "1 needs input"
    )
    expect(useChatStore.getState().activeThreadId).toBe("other")
    expect(host.querySelector(".fleet-child")).toBeNull()
    await click(".fleet-toggle")
    expect(host.querySelector(".fleet-child")?.textContent).toContain(
      "Check migration"
    )
  })

  it("lets a lead with no known workers retry a failed status request", async () => {
    vi.mocked(getOrchestratorStatus).mockRejectedValueOnce(
      new Error("Unavailable")
    )
    await act(async () => root.render(<Workspace page="fleet" />))
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Team status unavailable"
    )
    await clickText("Retry")
    expect(getOrchestratorStatus).toHaveBeenCalledTimes(2)
    expect(host.querySelector(".fleet-child")?.textContent).toContain(
      "Check migration"
    )
  })

  it("does not poll local team endpoints remotely", async () => {
    vi.mocked(isRemoteRuntime).mockReturnValue(true)
    await act(async () => root.render(<Workspace page="fleet" />))
    expect(host.textContent).toContain("Migration")
    expect(getOrchestratorStatus).not.toHaveBeenCalled()
  })

  it("opens a blank chat from Agents and leaves the previous draft intact", async () => {
    await act(async () => root.render(<Workspace page="agents" />))
    expect(host.querySelector(".live-roster")?.textContent).toContain(
      "Check migration"
    )
    expect(listProjectAgents).not.toHaveBeenCalled()
    expect(ipcApi.subagent.list).not.toHaveBeenCalled()
    await clickText("New chat")
    const store = useChatStore.getState()
    expect(store.activeThreadId).not.toBe(lead.id)
    expect(store.getDraft(store.activeThreadId!)).toBe("")
    expect(store.getDraft(lead.id)).toBe("Keep me")
    expect(layout.panes[0]!.tabs).toHaveLength(2)
    expect(store.threads[0]!.messages).toEqual([])
    expect(ipcApi.subagent.save).not.toHaveBeenCalled()
  })

  it("stacks a narrow workflow and keeps the selected agent when it widens", async () => {
    let resize: () => void
    let width = 270
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback
        }
        observe(element: HTMLElement) {
          Object.defineProperty(element, "clientWidth", { get: () => width })
          Object.defineProperty(element, "clientHeight", { value: 550 })
          resize()
        }
        disconnect() {}
      }
    )
    await act(async () =>
      root.render(
        <LiveWorkflow
          automation={automation}
          now={new Date(createdAt)}
          onEdit={vi.fn()}
          onOpenChat={vi.fn()}
        />
      )
    )
    const nodes = [...host.querySelectorAll<HTMLElement>(".flow-position")]
    expect(nodes).toHaveLength(3)
    expect(new Set(nodes.map((n) => n.style.left)).size).toBe(1)
    expect(new Set(nodes.map((n) => n.style.top)).size).toBe(3)
    await click('[aria-label="Scheduled review · Ready"]')
    width = 840
    await act(async () => resize())
    expect(new Set(nodes.map((n) => n.style.top)).size).toBe(1)
    expect(new Set(nodes.map((n) => n.style.left)).size).toBe(3)
    expect(host.textContent).toContain("Edit agent")
  })

  it("shows actual workflow status and routes edits and run chats to the automation controls", async () => {
    const onEdit = vi.fn(),
      onOpenChat = vi.fn()
    await act(async () =>
      root.render(
        <LiveWorkflow
          automation={automation}
          now={new Date(createdAt)}
          onEdit={onEdit}
          onOpenChat={onOpenChat}
        />
      )
    )
    expect(host.querySelectorAll(".flow-node")).toHaveLength(3)
    expect(host.textContent).toContain("Project unavailable")
    expect(host.textContent).not.toContain("Demo")
    await clickText("Edit trigger")
    expect(onEdit).toHaveBeenCalledTimes(1)
    await click('[aria-label="Review run · Failed"]')
    await clickText("Open chat")
    expect(onOpenChat).toHaveBeenCalledWith(automation.lastRun)
    const paused = workflowGraph(
      { ...automation, enabled: false, lastRun: null },
      new Date(createdAt)
    )
    expect(paused.items).toHaveLength(2)
    expect(paused.states).toEqual(["Paused", "Paused"])
  })
})
