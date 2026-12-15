// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  orchestratorSessionSchema,
  type ChatThread,
  type ThreadActivity,
  type ToolCall,
} from "@betterc0de/schema"
import { useChatStore } from "@/lib/chat-store"
import { usePendingDeletesStore } from "@/lib/pending-thread-deletes"
import { useSettingsStore } from "@/lib/settings-store"
import { getOrchestratorStatus } from "@/services/backend/orchestratorApi"
import { useLiveTeams } from "./live-orchestration"
import { useRepoMapActivity } from "./repo-map-activity"

vi.mock("@/services/backend/orchestratorApi", () => ({
  getOrchestratorStatus: vi.fn(),
}))

const createdAt = "2026-03-20T01:00:00Z"
const lead: ChatThread = {
  id: "lead",
  title: "Refactor",
  projectName: "Project",
  projectPath: "C:\\repo",
  worktreePath: "C:\\tree",
  createdAt,
  updatedAt: createdAt,
  session: { providerKind: "codex" },
  messages: [],
}
function call(
  id: string,
  name: string,
  input: unknown,
  fields: Partial<ToolCall> = {}
): ToolCall {
  return { id, name, input, state: "output-available", ...fields }
}
function event(
  kind: string,
  payload: unknown,
  second: number,
  turnId = "turn"
): ThreadActivity {
  return {
    id: kind + second,
    threadId: lead.id,
    turnId,
    tone: "tool",
    kind,
    summary: kind,
    payload,
    createdAt: new Date(Date.parse(createdAt) + 1000 * second).toISOString(),
  }
}

describe("Repo Map activity", () => {
  let root: Root
  let snapshot: ReturnType<typeof useRepoMapActivity>
  function Probe({
    path = "c:/tree/",
    id = lead.id,
  }: {
    path?: string
    id?: string | null
  }) {
    snapshot = useRepoMapActivity(path, id)
    return null
  }
  function editors(path: string) {
    return snapshot.editors
      .get(path)
      ?.map((id) => snapshot.agents.find((a) => a.id === id)?.name)
  }
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    useSettingsStore.setState({ archivedThreadIds: [] })
    usePendingDeletesStore.setState({ hidden: {} })
    useLiveTeams.setState({ teams: new Map() })
    useChatStore.setState({
      ...useChatStore.getInitialState(),
      threads: [lead],
    })
    root = createRoot(document.createElement("div"))
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it("merges recorded calls per turn and orders distinct editors by their latest successful edit", async () => {
    const calls = [
      call(
        "write",
        "Write",
        { file_path: "C:\\tree\\src\\a.ts" },
        { providerKind: "claude" }
      ),
      call("parent", "Agent", { name: "Builder", description: "Fix types" }),
      call("patch", "file_edit", {
        changes: [{ path: "./src/a.ts" }, { path: "src/b.ts" }],
      }),
      call(
        "rejected",
        "Edit",
        { filePath: "no.ts" },
        { state: "output-error" }
      ),
      call("read", "Read", { file_path: "read.ts" }),
      call("shell", "shell", { command: "touch bad.ts", path: "bad.ts" }),
      call("old", "Edit", { path: "old.ts" }, { state: "input-available" }),
    ]
    useChatStore.setState({
      threads: [
        {
          ...lead,
          messages: [
            {
              id: "reply",
              role: "assistant",
              content: "",
              createdAt,
              toolCalls: calls,
              turnId: "turn",
            },
          ],
        },
      ],
    })
    useChatStore.getState().setThreadActivities(lead.id, [
      event(
        "tool.started",
        {
          toolId: "patch",
          toolName: "file_edit",
          parent_tool_id: "parent",
          agent_id: "worker",
        },
        1
      ),
      event(
        "tool.completed",
        { toolId: "patch", output: { changes: [{ path: "src/a.ts" }] } },
        2
      ),
      event(
        "tool.completed",
        {
          toolId: "write",
          toolName: "MultiEdit",
          providerKind: "claude",
          providerInstanceId: "cli-instance",
          input: { file_path: "SRC/A.ts" },
        },
        3,
        "next"
      ),
      event(
        "tool.completed",
        {
          toolId: "acp",
          kind: "edit",
          output: { diffs: [{ path: "src/d.ts" }] },
        },
        4,
        "next"
      ),
    ])
    await act(async () => root.render(<Probe />))
    expect(editors("src/a.ts")).toEqual(["Builder", "Claude CLI"])
    expect(editors("src/b.ts")).toEqual(["Builder"])
    expect(editors("src/d.ts")).toEqual(["Codex CLI"])
    expect(snapshot.editors.size).toBe(3)
    expect(snapshot.agents).toHaveLength(3)
    expect(snapshot.agents.every((agent) => !agent.file)).toBe(true)
    expect(
      snapshot.agents.find((agent) => agent.name === "Builder")?.task
    ).toBe("Fix types")
  })

  it("tracks a real stream without following token deltas and retires failed, denied and finished calls", async () => {
    const store = useChatStore.getState()
    store.setActiveTurnId(lead.id, "turn")
    store.addToolCall(
      lead.id,
      call(
        "read",
        "file_read",
        { path: "src/a.ts" },
        { state: "input-available" }
      )
    )
    await act(async () => root.render(<Probe />))
    expect(snapshot.agents).toMatchObject([
      { name: "Codex CLI", action: "read", file: "src/a.ts" },
    ])
    const before = snapshot
    await act(async () => store.appendStreamDelta(lead.id, "token"))
    await act(async () => {
      store.appendToolOutputDelta(lead.id, "shell", "stdout", "shell")
      store.upsertThreadActivity(
        lead.id,
        event(
          "tool.updated",
          {
            toolId: "shell",
            toolName: "shell",
            output_delta: "stdout",
          },
          1
        )
      )
    })
    await act(async () =>
      store.upsertThreadActivity("other", {
        ...event("tool.started", { toolId: "other", toolName: "shell" }, 2),
        threadId: "other",
      })
    )
    expect(snapshot).toBe(before)
    await act(async () => {
      store.updateToolResult(lead.id, "read", "text")
      store.addToolCall(
        lead.id,
        call(
          "write",
          "Edit",
          { path: "src/b.ts" },
          { state: "input-available" }
        )
      )
      store.upsertThreadActivity(
        lead.id,
        event(
          "tool.started",
          { toolId: "stale", toolName: "Read", input: { path: "old.ts" } },
          1,
          "old"
        )
      )
    })
    expect(snapshot.agents).toMatchObject([
      { action: "edit", file: "src/b.ts" },
    ])
    expect(snapshot.editors.size).toBe(0)
    await act(async () =>
      store.upsertThreadActivity(
        lead.id,
        event("tool.denied", { toolId: "write" }, 2)
      )
    )
    expect(snapshot.agents).toHaveLength(0)
    await act(async () =>
      store.upsertThreadActivity(
        lead.id,
        event(
          "tool.started",
          {
            toolId: "change",
            toolName: "fileChange",
            input: { changes: [{ path: "valid.ts" }] },
          },
          3
        )
      )
    )
    expect(snapshot.agents[0]?.file).toBe("valid.ts")
    await act(async () =>
      store.upsertThreadActivity(
        lead.id,
        event("tool.completed", { toolId: "change" }, 4)
      )
    )
    expect(snapshot.agents[0]?.file).toBeUndefined()
    expect(editors("valid.ts")).toEqual(["Codex CLI"])
    await act(async () =>
      store.upsertThreadActivity(
        lead.id,
        event(
          "tool.completed",
          {
            toolId: "another",
            toolName: "Write",
            input: { file_path: "another.ts" },
          },
          5
        )
      )
    )
    expect(editors("another.ts")).toEqual(["Codex CLI"])
  })

  it("only shows unresolved tools from a worker's active turn and drops them on interruption", async () => {
    const worker = {
      ...lead,
      id: "worker",
      title: "[Agent] Builder",
      parentThreadId: lead.id,
      session: { activeTurnId: "turn", providerKind: "claude" },
    }
    useChatStore.setState({ threads: [lead, worker] })
    const store = useChatStore.getState()
    const report = (kind: string, payload: unknown, time: number) =>
      store.upsertThreadActivity(worker.id, {
        ...event(kind, payload, time),
        threadId: worker.id,
      })
    report("turn.started", {}, 1)
    report(
      "tool.started",
      { toolId: "first", toolName: "Write", input: { path: "one.ts" } },
      2
    )
    report("tool.completed", { toolId: "first" }, 3)
    report(
      "tool.started",
      { toolId: "second", toolName: "Edit", input: { path: "two.ts" } },
      4
    )
    report("tool.failed", { toolId: "second" }, 5)
    report(
      "tool.started",
      { toolId: "third", toolName: "Edit", input: { path: "three.ts" } },
      6
    )
    await act(async () => root.render(<Probe />))
    expect(snapshot.agents).toMatchObject([
      { name: "Builder", action: "edit", file: "three.ts" },
    ])
    await act(async () => report("turn.aborted", {}, 7))
    expect(snapshot.agents[0]?.file).toBeUndefined()
    expect([...snapshot.editors.keys()]).toEqual(["one.ts"])
  })

  it("honors checkout boundaries, hidden chats, and copied fork history", async () => {
    const threads = [
      {
        ...lead,
        parentThreadId: "fork-source",
        messages: [
          {
            id: "copy",
            role: "assistant" as const,
            content: "",
            createdAt: "2020-03-20T01:00:00Z",
            toolCalls: [call("copy", "Edit", { path: "copied.ts" })],
          },
        ],
      },
      { ...lead, id: "elsewhere", worktreePath: null },
      { ...lead, id: "archived" },
      { ...lead, id: "deleted" },
      { ...lead, id: "concurrent", session: { providerKind: "claude" } },
    ]
    useChatStore.setState({ threads })
    useSettingsStore.setState({ archivedThreadIds: ["archived"] })
    usePendingDeletesStore.setState({ hidden: { deleted: true } })
    const store = useChatStore.getState()
    for (const t of threads) {
      store.setActiveTurnId(t.id, "turn")
      store.addToolCall(
        t.id,
        call(
          t.id,
          "Read",
          { file_path: t.id + ".ts" },
          { state: "input-available" }
        )
      )
    }
    store.addToolCall(
      lead.id,
      call("bad", "file_edit", {
        changes: [
          null,
          { path: 3 },
          { path: "C:/tree-other/file.ts" },
          { path: "../outside" },
          { path: "/tmp/x" },
          { path: "C:\\tree\\foo\\..\\..\\other" },
          { path: "file:///x" },
        ],
      })
    )
    await act(async () => root.render(<Probe />))
    expect(snapshot.editors.size).toBe(0)
    expect(snapshot.agents.map((a) => a.file)).toEqual([
      "lead.ts",
      "concurrent.ts",
    ])
    await act(async () => root.render(<Probe path="C:/repo" id={null} />))
    expect(snapshot.agents.map((a) => a.file)).toEqual(["elsewhere.ts"])
    await act(async () => root.render(<Probe path="C:/unrelated" />))
    expect(snapshot.agents).toHaveLength(0)
  })

  it("relates an orchestrator's worker events before that chat appears in the list", async () => {
    vi.mocked(getOrchestratorStatus).mockResolvedValue(
      orchestratorSessionSchema.parse({
        threadId: lead.id,
        projectPath: lead.worktreePath,
        createdAt,
        status: "ready",
        permissionLevel: "read-only",
        team: {
          main: {
            providerKind: "codex",
            providerInstanceId: "main",
            modelId: "gpt-6",
          },
          members: [
            {
              id: "worker",
              name: "Builder",
              role: "Implement",
              providerKind: "claude",
              providerInstanceId: "worker",
              modelId: "fable",
            },
          ],
        },
        jobs: [
          {
            id: "job",
            memberId: "worker",
            threadId: "worker-chat",
            name: "Reviewer",
            task: "Check changes",
            status: "running",
            createdAt,
            finishedAt: null,
            error: null,
            output: "",
            truncated: false,
          },
        ],
      })
    )
    useChatStore.setState({
      settingsByThread: {
        lead: { orchestration: { enabled: true, providers: ["claude"] } },
      },
    })
    const store = useChatStore.getState()
    store.setActiveTurnId("worker-chat", "job-turn")
    store.addToolCall(
      "worker-chat",
      call("read", "Read", { path: "README" }, { state: "input-available" })
    )
    await act(async () => root.render(<Probe />))
    expect(snapshot.agents).toMatchObject([
      {
        name: "Reviewer",
        file: "README",
        action: "read",
        task: "Check changes",
      },
    ])
    expect(useChatStore.getState().threads).toEqual([lead])
  })
})
