import { buildActivityTools } from "@betterc0de/schema/activity-tools"
import type { ThreadActivity } from "@betterc0de/schema"
import { describe, expect, it } from "vitest"
import type { ThreadActivityProjection } from "../../persistence/projections"
import { threadActivityState } from "./activity-state"

let sequence = 0

function row(
  kind: string,
  payload: Record<string, unknown> = {}
): ThreadActivityProjection {
  sequence += 1
  return {
    activity_id: `activity-${sequence}`,
    thread_id: "thread-1",
    turn_id: "turn-1",
    provider_instance_id: null,
    kind,
    tone: "info",
    summary: kind,
    payload,
    sequence,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString(),
  }
}

function toActivity(activity: ThreadActivityProjection): ThreadActivity {
  return {
    id: activity.activity_id,
    threadId: activity.thread_id,
    turnId: activity.turn_id,
    providerInstanceId: null,
    kind: activity.kind,
    tone: activity.tone as ThreadActivity["tone"],
    summary: activity.summary,
    payload: activity.payload,
    sequence: activity.sequence,
    createdAt: activity.created_at,
  }
}

const long = "An invented line of output.\n".repeat(600)

describe("threadActivityState", () => {
  it("keeps requests, plans and tasks whole", () => {
    const rows = [
      row("approval.requested", { requestId: "r1", input: { command: long } }),
      row("user-input.requested", { requestId: "q1", questions: [long] }),
      row("turn.proposed.completed", { planMarkdown: long }),
      row("task.started", { taskId: "t1", description: long }),
      {
        ...row("session.model.switched", { fromModelId: "a" }),
        sequence: null,
      },
    ]

    expect(threadActivityState(rows)).toEqual(rows)
  })

  it("outlines tool calls so that the same calls can be built from them", () => {
    const rows = [
      row("tool.started", {
        toolId: "bash",
        toolName: "Bash",
        input: { command: "npm test" },
      }),
      row("tool.updated", { toolId: "bash", output_delta: long }),
      row("tool.completed", {
        toolId: "bash",
        output: long,
        item: { id: "bash", stdout: long },
      }),
      row("tool.started", {
        toolId: "edit",
        toolName: "Edit",
        parentToolId: "agent",
        input: { file_path: "src/a.ts", new_string: long },
      }),
      row("tool.failed", { toolId: "edit", error: "No match" }),
      row("tool.completed", { itemType: "web_search", detail: "docs" }),
    ]

    const state = threadActivityState(rows)
    const shape = (activities: ThreadActivityProjection[]) =>
      buildActivityTools(activities.map(toActivity)).map((tool) => ({
        id: tool.id,
        name: tool.name,
        state: tool.state,
        error: tool.error,
        parentToolId: tool.parentToolId,
        startedAt: tool.startedAt,
        completedAt: tool.completedAt,
      }))

    expect(shape(state)).toEqual(shape(rows))
    expect(JSON.stringify(rows).length).toBeGreaterThan(70_000)
    expect(JSON.stringify(state).length).toBeLessThan(5_000)
    // The row offers the whole output, like any other cut one.
    expect(state[2]?.payload).toMatchObject({ outputTruncated: true })
    expect(state[0]).toEqual(rows[0])
    expect(state[4]?.payload).not.toHaveProperty("outputTruncated")
  })

  it("keeps every row of a sub-agent call whole", () => {
    // A cut JSON string could no longer be read for the agent's name.
    const input = JSON.stringify({ prompt: long, action: "spawnAgent" })
    const rows = [
      row("tool.started", { toolId: "a", toolName: "spawn_agent", input }),
      row("tool.completed", { toolId: "a", input, output: long }),
      row("tool.started", { toolId: "b", toolName: "Task", input: { long } }),
      row("tool.started", { toolId: "c", itemType: "collab_agent_tool_call" }),
    ]

    expect(threadActivityState(rows)).toEqual(rows)
  })

  it("keeps the label of a diff and the latest context usage only", () => {
    const rows = [
      row("context-window.updated", { usedTokens: 1 }),
      row("turn.diff.updated", { summary: "2 files", diff: long }),
      row("context-window.updated", { usedTokens: 2 }),
      row("checkpoint.captured", { files: Array(500).fill({ diff: long }) }),
    ]

    const state = threadActivityState(rows)

    expect(state.map((activity) => activity.activity_id)).toEqual(
      rows.slice(1).map((activity) => activity.activity_id)
    )
    expect(state[0]?.payload).toMatchObject({ summary: "2 files" })
    expect(state[1]).toEqual(rows[2])
    expect(JSON.stringify(state).length).toBeLessThan(20_000)
  })

  it("keeps rows without a readable payload", () => {
    const rows = [{ ...row("tool.started"), payload: null }, row("tool.denied")]

    expect(threadActivityState(rows).map((item) => item.activity_id)).toEqual(
      rows.map((item) => item.activity_id)
    )
  })
})
