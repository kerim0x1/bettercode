// @vitest-environment jsdom
import type { OrchestratorJob, OrchestratorSession } from "@betterc0de/schema"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { compactModel } from "./compact-info"
import type { LiveChat } from "./live-fleet-data"
import LiveWorkspaceOverview from "./live-workspace-overview"
import { workspaceWorkers } from "./live-workspace-workers"

const state = vi.hoisted(() => ({
  thread: {
    id: "lead",
    title: "Check layout",
    projectName: "app",
    projectPath: "/work/app",
    worktreePath: "/work/tree",
    messages: [],
  },
  team: null as OrchestratorSession | null,
  open: vi.fn(),
}))
vi.mock("@/lib/chat-store", () => ({
  useChatStore: Object.assign(
    (select: (value: unknown) => unknown) =>
      select({ settingsByThread: {}, messageHydrationErrorsByThread: {} }),
    { getState: () => ({ threads: [state.thread] }) }
  ),
  useThreadById: () => state.thread,
  useThreadActivities: () => [],
  getThreadStream: () => ({ pendingQuestions: [], streamingTools: [] }),
}))
vi.mock("@/lib/chat-list-nav", () => ({ openChatFromList: state.open }))
vi.mock("@/lib/orchestrator", () => ({ adoptOrchestratorChat: vi.fn() }))
vi.mock("@/hooks/use-providers", () => ({ useProviders: () => [] }))
vi.mock("@/lib/workspace-git-store", () => ({
  useWorkspaceGit: () => ({ isRepo: true, status: { branch: "preview" } }),
}))
vi.mock("@/lib/settings-store", () => ({
  useSettingsStore: (select: (s: unknown) => unknown) =>
    select({ archivedThreadIds: ["archived"] }),
}))
vi.mock("@/lib/pending-thread-deletes", () => ({
  usePendingDeletesStore: (select: (s: unknown) => unknown) =>
    select({ hidden: { deleted: true } }),
}))
vi.mock("@/components/layout/workspace-overview-card", () => ({
  WorkspaceSources: () => null,
}))
vi.mock("./live-fleet-data", () => ({ useLiveChatBranches: () => [] }))
vi.mock("./live-orchestration", () => ({
  useLiveOrchestration: () => ({ session: state.team }),
}))
vi.mock("./live-navigation", () => ({ closeLivePage: vi.fn() }))

const now = Date.parse("2026-03-16T08:00:00Z")
function job(
  threadId: string,
  id: string,
  status: OrchestratorJob["status"] = "completed"
): OrchestratorJob {
  return {
    id,
    threadId,
    memberId: "review",
    task: id,
    name: "Reviewer",
    role: "",
    status,
    output: "",
    truncated: false,
    error: null,
    createdAt: new Date(now - 10_000).toISOString(),
    finishedAt:
      status === "completed" ? new Date(now - 5_000).toISOString() : null,
  }
}

function team(jobs: OrchestratorJob[]): OrchestratorSession {
  return {
    threadId: "lead",
    projectPath: "/work/app",
    mode: "team",
    status: "ready",
    permissionLevel: "read-only",
    context: [],
    availableMemberIds: [],
    allowedProviders: ["claude"],
    currentTaskCount: jobs.length,
    createdAt: new Date(now - 60_000).toISOString(),
    team: {
      main: {
        providerKind: "codex",
        providerInstanceId: "codex",
        modelId: "gpt-5.3",
      },
      members: [
        {
          providerKind: "claude",
          providerInstanceId: "claude",
          id: "review",
          name: "Reviewer",
          modelId: "claude-opus-4-6",
          role: "Review",
        },
      ],
      maxConcurrent: 2,
      maxTasks: 12,
    },
    jobs,
  }
}

it("keeps running workers and failures visible, with finite elapsed times only", () => {
  const rows = workspaceWorkers(
    team([
      job("active", "First task", "running"),
      job("other", "Parallel review", "running"),
      job("queued", "More work", "queued"),
      job("failed", "Blocked", "failed"),
      job("old", "Earlier chat"),
    ]),
    new Map(),
    now
  )
  expect(rows.primary.map((row) => [row.id, row.status, row.time])).toEqual([
    ["active", "Running", 10_000],
    ["other", "Running", 10_000],
    ["queued", "Queued", null],
    ["failed", "Failed", null],
  ])
  expect(rows.earlier[0]).toMatchObject({
    id: "old",
    status: "Done",
    time: 5_000,
  })
})

it("shows a directly resumed chat and keeps interleaved assignments in their own history", () => {
  const session = team([
    job("first", "One"),
    job("second", "Two"),
    job("first", "Three"),
    job("second", "Four"),
    job("first", "Five"),
  ])
  const chat: LiveChat = {
    id: "second",
    name: "Reviewer",
    project: "app",
    role: "Sub Agent",
    model: "Opus 4.6",
    icon: compactModel("claude-opus-4-6", "claude").icon,
    signal: "working",
    status: "In progress",
    work: "Review the latest patch",
    createdAt: session.createdAt,
    updatedAt: new Date(now).toISOString(),
    startedAt: now - 2_000,
  }
  const chats = new Map([[chat.id, chat]])
  const { primary, earlier } = workspaceWorkers(session, chats, now)
  expect(earlier).toHaveLength(0)
  expect(primary[0].prior.map((item) => item.task)).toEqual(["Three", "One"])
  expect(primary[1].prior.map((item) => item.task)).toEqual(["Four", "Two"])
  expect(primary[1]).toMatchObject({
    id: "second",
    status: "In progress",
    detail: "Review the latest patch",
    time: 2_000,
  })
  expect(workspaceWorkers(session, chats, now + 1_000).primary[1].time).toBe(
    3_000
  )
  expect(session.jobs.map((item) => item.task)).toEqual([
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
  ])
})

it("places folder and workers above the chart, expands earlier tasks and opens each original chat", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.createElement("div")
  const root = createRoot(host)
  state.team = team([
    job("current", "Earlier task"),
    job("current", "Latest task"),
    job("older", "Earlier chat"),
    job("archived", "Archived"),
    job("deleted", "Deleted"),
  ])
  try {
    await act(async () =>
      root.render(
        <LiveWorkspaceOverview
          tab="agents"
          threadId="lead"
          projectPath="/work/tree"
          review={vi.fn()}
          openFile={vi.fn()}
          setWorkspaceTab={vi.fn()}
          emptyFolder={null}
        />
      )
    )
    expect(
      [...host.querySelectorAll("h3")].map((node) => node.textContent)
    ).toEqual(["Working folder", "Sub Agents 1", "Agent overview"])
    expect(host.textContent).toContain("Current branch")
    expect(host.textContent).toContain("/work/tree")
    expect(host.querySelectorAll(".worker-chat")).toHaveLength(1)
    expect(host.querySelector(".worker-chat img")?.getAttribute("alt")).toBe(
      "Claude"
    )
    expect(host.querySelector(".worker-chat")?.textContent).toContain(
      "Latest task"
    )
    expect(host.querySelector(".worker-history")?.textContent).toContain(
      "Earlier task"
    )
    expect(host.querySelector(".worker-chat")?.textContent).toContain("5.0s")
    const agents = host.querySelector(".run-metrics strong")!
    expect(agents.firstChild?.textContent).toBe("3")
    expect(agents.querySelector("small")?.textContent).toBe("1 earlier")
    const click = async (selector: string) =>
      act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
    await click(".worker-chat")
    expect(state.open).toHaveBeenLastCalledWith("current", undefined)
    await click(".worker-earlier")
    expect(agents.firstChild?.textContent).toBe("3")
    expect(host.querySelectorAll(".worker-chat")).toHaveLength(2)
    expect(host.querySelectorAll(".run-lanes > button")).toHaveLength(3)
    await click(".worker-list ul:last-child .worker-chat")
    expect(state.open).toHaveBeenLastCalledWith("older", undefined)
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
