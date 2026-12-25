import { describe, expect, it } from "vitest"
import type { ChatThread, ThreadActivity, ToolCall } from "@betterc0de/schema"
import { extractNativeSubagents } from "./native-subagents"
import { isUserFork } from "./thread-branching"
import { isWorkerThread } from "./worker-chats"

function tool(
  overrides: Partial<ToolCall> & { id: string; name: string }
): ToolCall {
  return {
    input: {},
    state: "input-available",
    ...overrides,
  }
}

function activity(
  overrides: Partial<ThreadActivity> & {
    id: string
    kind: string
    createdAt: string
  }
): ThreadActivity {
  return {
    threadId: "lead",
    turnId: "turn-1",
    tone: "tool",
    summary: "",
    payload: {},
    ...overrides,
  }
}

describe("extractNativeSubagents", () => {
  it("projects live Claude Agent tool calls with nested steps and task lifecycle", () => {
    const subagents = extractNativeSubagents({
      threadId: "lead",
      parentTurnRunning: true,
      fallbackProviderKind: "claude",
      fallbackModelId: "claude-opus-4-6",
      streamingTools: [
        tool({
          id: "agent-1",
          name: "Agent",
          state: "input-available",
          startedAt: "2026-04-01T10:00:00.000Z",
          input: {
            subagent_type: "Explore",
            description: "Inspect auth middleware",
            prompt: "Find all JWT verification paths",
            model: "claude-sonnet-4-6",
          },
        }),
        tool({
          id: "read-1",
          name: "Read",
          parentToolId: "agent-1",
          state: "output-available",
          durationMs: 120,
          startedAt: "2026-04-01T10:00:01.000Z",
        }),
        tool({
          id: "grep-1",
          name: "Grep",
          parentToolId: "agent-1",
          state: "input-available",
          startedAt: "2026-04-01T10:00:02.000Z",
        }),
      ],
      activities: [
        activity({
          id: "act-start",
          kind: "task.started",
          createdAt: "2026-04-01T10:00:00.100Z",
          payload: {
            taskId: "task-1",
            parentToolId: "agent-1",
            taskType: "subagent",
            description: "Inspect auth middleware",
          },
        }),
        activity({
          id: "act-retry",
          kind: "task.progress",
          createdAt: "2026-04-01T10:00:01.500Z",
          payload: {
            taskType: "api_retry",
            summary: "Retrying API request",
          },
        }),
        activity({
          id: "act-prog",
          kind: "task.progress",
          createdAt: "2026-04-01T10:00:02.200Z",
          payload: {
            taskId: "task-1",
            parentToolId: "agent-1",
            lastToolName: "Grep",
            usage: { total_tokens: 4200 },
          },
        }),
      ],
    })

    expect(subagents).toHaveLength(1)
    expect(subagents[0]).toMatchObject({
      id: "lead::subagent::agent-1",
      parentThreadId: "lead",
      toolId: "agent-1",
      title: "Explore",
      role: "Explore",
      detail: "Running Grep",
      modelId: "claude-sonnet-4-6",
      providerKind: "claude",
      signal: "working",
      statusLabel: "Working",
      tokens: 4200,
    })
    expect(subagents[0].nestedTools).toEqual([
      {
        id: "read-1",
        name: "Read",
        state: "done",
        durationMs: 120,
        createdAt: "2026-04-01T10:00:01.000Z",
      },
      {
        id: "grep-1",
        name: "Grep",
        state: "running",
        durationMs: undefined,
        createdAt: "2026-04-01T10:00:02.000Z",
      },
    ])
  })

  it("correlates Codex spawnAgent tools, ignores wait/close actions, and projects orphan subAgentActivity tasks", () => {
    const subagents = extractNativeSubagents({
      threadId: "lead",
      parentTurnRunning: false,
      fallbackProviderKind: "codex",
      messages: [
        {
          id: "msg-1",
          role: "assistant",
          content: "Spawned workers",
          createdAt: "2026-04-01T10:00:00.000Z",
          toolCalls: [
            tool({
              id: "spawn-1",
              name: "spawnAgent",
              state: "output-available",
              startedAt: "2026-04-01T10:00:00.000Z",
              completedAt: "2026-04-01T10:00:05.000Z",
              durationMs: 5000,
              input: {
                name: "Backend Auditor",
                role: "reviewer",
                message: "Audit routes",
              },
              output: { agent_id: "codex-a1", summary: "No issues found" },
            }),
            tool({
              id: "wait-1",
              name: "collab_agent",
              state: "output-available",
              input: { action: "wait", agent_id: "codex-a1" },
            }),
            tool({
              id: "close-1",
              name: "collab_agent",
              state: "output-available",
              input: { action: "closeAgent", agent_id: "codex-a1" },
            }),
            tool({
              id: "child-cmd",
              name: "shell",
              agentId: "codex-a1",
              state: "output-available",
              durationMs: 300,
            }),
          ],
        },
      ],
      activities: [
        activity({
          id: "a1-done",
          kind: "task.completed",
          createdAt: "2026-04-01T10:00:05.000Z",
          payload: {
            agentId: "codex-a1",
            status: "completed",
            summary: "Routes verified",
          },
        }),
        activity({
          id: "a2-start",
          kind: "task.started",
          createdAt: "2026-04-01T10:00:01.000Z",
          payload: {
            agentId: "codex-a2",
            description: "Frontend Auditor",
            providerKind: "codex",
          },
        }),
        activity({
          id: "a2-done",
          kind: "task.completed",
          createdAt: "2026-04-01T10:00:04.000Z",
          payload: {
            agentId: "codex-a2",
            status: "completed",
            summary: "UI checks green",
          },
        }),
      ],
    })

    expect(subagents).toHaveLength(2)
    expect(subagents[0]).toMatchObject({
      toolId: "spawn-1",
      agentId: "codex-a1",
      title: "Backend Auditor",
      signal: "done",
      statusLabel: "Done",
      durationMs: 5000,
      detail: "Routes verified",
    })
    expect(subagents[0].nestedTools).toHaveLength(1)
    expect(subagents[1]).toMatchObject({
      agentId: "codex-a2",
      title: "Frontend Auditor",
      signal: "done",
      statusLabel: "Done",
      durationMs: 3000,
      detail: "UI checks green",
    })
  })

  it("excludes BetterC0de MCP orchestrator tools to avoid duplicating Orchestrator workers", () => {
    const subagents = extractNativeSubagents({
      threadId: "lead",
      parentTurnRunning: true,
      streamingTools: [
        tool({
          id: "orch-1",
          name: "betterc0de_orchestrator__spawn_agent",
          input: { name: "Builder", task: "Implement feature" },
        }),
        tool({
          id: "acp-1",
          name: "invoke_subagent",
          input: { role: "Codebase Researcher", prompt: "Map services" },
        }),
      ],
    })

    expect(subagents).toHaveLength(1)
    expect(subagents[0]).toMatchObject({
      toolId: "acp-1",
      title: "Codebase Researcher",
      signal: "working",
    })
  })

  it.each([
    ["a Codex spawn", "spawnAgent", {}, { agentId: "child" }],
    [
      "a Claude background launch",
      "Agent",
      { run_in_background: true },
      { parentToolId: "launch" },
    ],
  ])("shows %s as working until its task ends", (_, name, input, link) => {
    const row = (parentTurnRunning: boolean, ...kinds: string[]) =>
      extractNativeSubagents({
        threadId: "lead",
        parentTurnRunning,
        streamingTools: [
          tool({
            id: "launch",
            name,
            input: { description: "Audit routes", ...input },
            state: "output-available",
            startedAt: "2026-04-01T10:00:00.000Z",
            completedAt: "2026-04-01T10:00:01.000Z",
            durationMs: 1000,
            output: name === "spawnAgent" ? { agent_id: "child" } : "Launched",
          }),
        ],
        activities: kinds.map((kind, index) =>
          activity({
            id: kind,
            kind,
            createdAt: `2026-04-01T10:00:0${index + 1}.000Z`,
            payload: { taskId: "task", ...link },
          })
        ),
      })[0]
    expect(row(true, "task.started")).toMatchObject({
      signal: "working",
      durationMs: null,
    })
    expect(row(true, "task.started", "task.completed")!.signal).toBe("done")
    expect(row(false, "task.started")!.signal).toBe("done")
  })

  it("resolves stale in-progress subagents when the parent turn has finished and surfaces errors", () => {
    const subagents = extractNativeSubagents({
      threadId: "lead",
      parentTurnRunning: false,
      messages: [
        {
          id: "msg-1",
          role: "assistant",
          content: "Done",
          createdAt: "2026-04-01T10:00:00.000Z",
          toolCalls: [
            tool({
              id: "stale-1",
              name: "Task",
              state: "input-available",
              input: { description: "Finished without terminal event" },
            }),
            tool({
              id: "err-1",
              name: "Agent",
              state: "output-error",
              error: "Subagent timed out",
              input: { name: "Verifier" },
            }),
          ],
        },
      ],
    })

    expect(subagents).toHaveLength(2)
    expect(subagents[0]).toMatchObject({
      toolId: "stale-1",
      signal: "done",
      statusLabel: "Done",
    })
    expect(subagents[1]).toMatchObject({
      toolId: "err-1",
      title: "Verifier",
      signal: "error",
      statusLabel: "Failed",
      detail: "Subagent timed out",
    })
  })
})

describe("worker thread detection fallback", () => {
  it("keeps [Sub Agent] child threads nested under their parent even without persisted orchestrationWorker setting", () => {
    const workerThread: Pick<ChatThread, "parentThreadId" | "title"> = {
      parentThreadId: "lead",
      title: "[Sub Agent] Reviewer",
    }
    const userFork: Pick<ChatThread, "parentThreadId" | "title"> = {
      parentThreadId: "lead",
      title: "Experiment branch",
    }

    expect(isWorkerThread(workerThread, undefined)).toBe(true)
    expect(isUserFork(workerThread, undefined)).toBe(false)
    expect(isWorkerThread(userFork, undefined)).toBe(false)
    expect(isUserFork(userFork, undefined)).toBe(true)
    expect(isWorkerThread(userFork, { orchestrationWorker: true })).toBe(true)
    expect(isUserFork(userFork, { orchestrationWorker: true })).toBe(false)
  })
})
