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
import { usePanes, type PaneLayout } from "@/hooks/use-panes"
import { useChatStore } from "@/lib/chat-store"
import { openChatListSlot, useChatListNavStore } from "@/lib/chat-list-nav"
import { usePreferencesStore } from "@/lib/preferences-store"
import { useSettingsStore } from "@/lib/settings-store"
import { usePendingDeletesStore } from "@/lib/pending-thread-deletes"
import * as clipboard from "@/lib/clipboard"
import * as workspaceGit from "@/lib/workspace-git-store"
import { getOrchestratorStatus } from "@/services/backend/orchestratorApi"
import { loadMessages } from "@/services/backend/coreApi"
import { isRemoteRuntime } from "@/services/backend/runtime"
import { ipcApi } from "@/services/ipc-facade"
import { listProjectAgents } from "@/services/backend/workspaceApi"
import {
  useFleetSelection,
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

  it("adds a saved agent to a fresh draft, preserving the existing chat", async () => {
    vi.mocked(ipcApi.subagent.list).mockResolvedValue([
      {
        id: "reviewer",
        name: "Reviewer",
        description: "Checks changes",
        enabled: true,
        prompt: "Review with care",
        createdAt,
        updatedAt: createdAt,
        source: "local",
      },
    ])
    await act(async () => root.render(<Workspace page="agents" />))
    expect(listProjectAgents).toHaveBeenCalledWith("/work")
    await clickText("Saved 1")
    await click(".roster-list button")
    const field = document.querySelector<HTMLTextAreaElement>('[name="task"]')!
    field.value = "Check changes"
    await clickText("Draft in new chat")
    const store = useChatStore.getState()
    expect(store.activeThreadId).not.toBe(lead.id)
    expect(store.getDraft(store.activeThreadId!)).toBe(
      "@reviewer Check changes"
    )
    expect(store.getDraft(lead.id)).toBe("Keep me")
    expect(layout.panes[0]!.tabs).toHaveLength(2)
    expect(store.threads[0]!.messages).toEqual([])
  })

  it("saves instructions to the desktop runtime after checking the ID", async () => {
    await act(async () => root.render(<Workspace page="agents" />))
    await clickText("New agent")
    document.querySelector<HTMLInputElement>('[name="name"]')!.value =
      "Reviewer"
    document.querySelector<HTMLTextAreaElement>('[name="prompt"]')!.value =
      "Check changes"
    await clickText("Create agent")
    expect(ipcApi.subagent.save).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Reviewer",
        id: "reviewer",
        prompt: "Check changes",
        enabled: true,
      })
    )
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
