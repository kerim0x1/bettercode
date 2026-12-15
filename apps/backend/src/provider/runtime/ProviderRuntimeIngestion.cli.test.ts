import { EventEmitter } from "node:events"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { asRecord, providerRuntimeEventSchema } from "@betterc0de/schema"
import { buildActivityTools } from "@betterc0de/schema/activity-tools"
import { openDatabase } from "../../persistence/db"
import { EventStore } from "../../persistence/eventStore"
import { runMigrations } from "../../persistence/migrations"
import { ThreadActivityProjectionQuery } from "../../persistence/projections"
import { ThreadService } from "../../services/threads"
import { CodexEventStream } from "./codex/translator/event-stream"
import { ProviderRuntimeEventJournal } from "./ProviderRuntimeEventJournal"
import {
  ProviderRuntimeIngestion,
  providerAssistantMessageId,
  threadActivityToWire,
} from "./ProviderRuntimeIngestion"

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function cli() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bc0de-cli-turn-"))
  const file = path.join(dir, "test.sqlite")
  let db = openDatabase(file)
  runMigrations(db)
  const threads = new ThreadService(db)
  const started = Date.parse("2026-10-12T10:00:00Z")
  const iso = new Date(started).toISOString()
  threads.upsertThreadMeta({
    thread_id: "chat",
    title: "Test",
    project_name: "test",
    project_path: dir,
    created_at: iso,
    updated_at: iso,
    codex_thread_id: null,
  })
  const broadcast = vi.fn()
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const ingestion = new ProviderRuntimeIngestion({
    eventBus: new EventEmitter(),
    eventJournal: new ProviderRuntimeEventJournal(new EventStore(db)),
    activityStore: new ThreadActivityProjectionQuery(db),
    transcriptStore: threads,
    broadcaster: { broadcast, clientCount: () => 1 },
    logger,
  })
  let stopped = false
  cleanup.push(() => {
    if (!stopped) ingestion.stop()
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  let sequence = 0
  function send(type: string, fields: Record<string, unknown> = {}) {
    sequence++
    ingestion.ingestCanonical(
      providerRuntimeEventSchema.parse({
        type,
        providerKind: "codex",
        threadId: "chat",
        turnId: "turn",
        eventId: `event-${sequence}`,
        at: started + sequence * 100,
        ...fields,
      })
    )
  }
  function reopen() {
    ingestion.stop()
    stopped = true
    expect(logger.error).not.toHaveBeenCalled()
    db.close()
    db = openDatabase(file)
    const messages = new ThreadService(db)
    const activities = new ThreadActivityProjectionQuery(db).listByThread(
      "chat"
    )
    const tools = buildActivityTools(activities.map(threadActivityToWire))
    return {
      page: () => messages.listMessages("chat", { light: true, limit: 100 }),
      message: (turn = "turn") =>
        messages.getMessage("chat", providerAssistantMessageId("chat", turn)),
      usage: (turn = "turn") =>
        db
          .prepare(
            "SELECT * FROM projection_message_usage WHERE message_id = ?"
          )
          .get(providerAssistantMessageId("chat", turn)),
      tools,
      activities,
    }
  }
  return { send, reopen, broadcast }
}

describe("CLI turns in the saved transcript and activity replay", () => {
  it("reports the saved duration for an interrupted reply without a summary", () => {
    const { send, reopen, broadcast } = cli()
    send("turn.started")
    send("content.delta", { delta: "Checking the workspace." })
    send("turn.aborted", { payload: { reason: "Stop", status: "interrupted" } })
    const frame = broadcast.mock.calls
      .map(([frame]) => frame)
      .filter((frame) => frame.channel === "provider.runtimeEvent")
      .at(-1)
    expect(frame.data.payload).toMatchObject({ durationMs: 200 })
    expect(reopen().page()).toMatchObject([
      { usage: { durationMs: 200 }, turnStatus: "interrupted" },
    ])
  })

  it("reopens only the visible public summary segments of a stopped turn", () => {
    const { send, reopen } = cli()
    send("turn.started")
    send("reasoning.delta", { delta: "  " })
    send("content.delta", { delta: "Checking." })
    send("reasoning.delta", { delta: "Read files." })
    send("tool.started", { toolId: "first", toolName: "Read" })
    send("reasoning.delta", { delta: "  " })
    send("tool.started", { toolId: "second", toolName: "Read" })
    send("reasoning.delta", { delta: "Found" })
    send("reasoning.delta", { delta: " " })
    send("reasoning.delta", { delta: "tests." })
    send("content.delta", { delta: "Test suite located." })
    send("reasoning.delta", { delta: "  " })
    send("turn.aborted", { payload: { reason: "Stop", status: "interrupted" } })
    expect(reopen().page()).toMatchObject([
      {
        reasoning: "Read files.\n\nFound tests.",
        reasoningDurationMs: 400,
        turnStatus: "interrupted",
      },
    ])
  })

  it("replays native subagent calls and a retried final answer as one parent reply", () => {
    const { send, reopen, broadcast } = cli()
    const stream = new CodexEventStream("chat")
    const root = { threadId: "root", turnId: "turn" }
    const child = { threadId: "worker", turnId: "review" }
    function notify(method: string, params: Record<string, unknown>) {
      for (const event of stream.translate(
        { kind: "notification", method, params },
        root.threadId
      )) {
        send(event.type, { ...event })
      }
    }
    notify("turn/started", {
      ...root,
      turn: { id: root.turnId, model: "native-codex-model" },
    })
    const request = {
      inputTokens: 70,
      cachedInputTokens: 10,
      outputTokens: 30,
      reasoningOutputTokens: 5,
      totalTokens: 100,
    }
    const first = {
      total: {
        inputTokens: 770,
        cachedInputTokens: 110,
        outputTokens: 330,
        reasoningOutputTokens: 55,
        totalTokens: 1100,
      },
      last: request,
    }
    notify("thread/tokenUsage/updated", { ...root, tokenUsage: first })
    notify("thread/tokenUsage/updated", { ...root, tokenUsage: first })
    notify("item/completed", {
      ...root,
      item: {
        type: "agentMessage",
        id: "intro",
        phase: "commentary",
        text: "Checking.",
      },
    })
    notify("item/completed", {
      ...root,
      item: {
        type: "subAgentActivity",
        id: "spawn",
        kind: "started",
        agentThreadId: child.threadId,
      },
    })
    const command = { type: "commandExecution", id: "0", command: "npm test" }
    notify("thread/tokenUsage/updated", {
      ...child,
      tokenUsage: { total: request, last: request },
    })
    notify("item/started", { ...child, item: command })
    notify("item/commandExecution/outputDelta", {
      ...child,
      itemId: command.id,
      delta: "passed",
    })
    notify("turn/completed", {
      ...child,
      turn: {
        id: child.turnId,
        status: "completed",
        items: [
          { ...command, exitCode: 0, aggregatedOutput: "passed" },
          { id: "answer", type: "agentMessage", text: "Worker response." },
        ],
      },
    })
    const answer = {
      type: "agentMessage",
      id: "answer",
      phase: "final_answer",
      text: "Ready.",
    }
    notify("item/completed", { ...root, item: answer })
    notify("item/completed", { ...root, item: { ...answer, id: "retry" } })
    notify("thread/tokenUsage/updated", {
      ...root,
      tokenUsage: {
        total: {
          inputTokens: 840,
          cachedInputTokens: 120,
          outputTokens: 360,
          reasoningOutputTokens: 60,
          totalTokens: 1200,
        },
        last: request,
      },
    })
    notify("turn/completed", {
      ...root,
      turn: {
        id: root.turnId,
        status: "completed",
        items: [answer],
        durationMs: 1357,
      },
    })

    const { message, tools, usage } = reopen()
    const call = {
      id: "child:worker:review:0",
      agentId: "worker",
      parentToolId: "spawn",
      turnId: "turn",
      state: "output-available",
      output: "passed",
    }
    expect(tools).toMatchObject([call])
    expect(message()).toMatchObject({
      content: "Checking.\n\nReady.",
      extra: {
        status: "completed",
        usage: {
          durationMs: 1357,
          totalTokens: 200,
          inputTokens: 120,
          cachedInputTokens: 20,
          outputTokens: 50,
          reasoningOutputTokens: 10,
        },
        toolCalls: [{ ...call, assistantTextOffset: "Checking.".length }],
      },
    })
    expect(usage()).toMatchObject({
      model_id: "native-codex-model",
      input_tokens: 120,
      cache_read_tokens: 20,
      output_tokens: 50,
      reasoning_tokens: 10,
    })
    const terminal = broadcast.mock.calls.filter(
      ([frame]) =>
        frame.channel === "provider.runtimeEvent" &&
        frame.data.event_type === "turn_completed"
    )
    expect(terminal).toHaveLength(1)
  })

  it("projects a CLI's reported USD cost once per completed answer", () => {
    const { send, reopen } = cli()
    const usage = {
      inputTokens: 12,
      outputTokens: 15,
      totalTokens: 27,
      totalCostUsd: 0.023,
      durationMs: 420,
    }
    send("turn.started", {
      providerKind: "claude",
      payload: { model: "claude-sonnet-4-6" },
    })
    send("content.delta", {
      providerKind: "claude",
      streamKind: "assistant_text",
      delta: "Done.",
    })
    send("token.usage", { providerKind: "claude", usage })
    send("turn.completed", {
      providerKind: "claude",
      status: "completed",
      payload: { state: "completed", usage },
    })
    const saved = reopen()
    expect(saved.message()).toMatchObject({ extra: { usage } })
    expect(saved.page()).toMatchObject([
      {
        providerKind: "claude",
        modelId: "claude-sonnet-4-6",
        content: "Done.",
        usage,
      },
    ])
    expect(saved.usage()).toMatchObject({
      input_tokens: 12,
      output_tokens: 15,
      cost: 0.023,
    })
  })

  it("preserves separate replies and concurrent calls across a database reopen", () => {
    const { send, reopen, broadcast } = cli()
    send("turn.started")
    send("message.delta", { itemId: "intro", delta: "Checking." })
    send("item.completed", {
      itemId: "intro",
      payload: { itemType: "assistant_message", text: "Checking." },
    })
    send("tool.started", {
      toolId: "first",
      toolName: "shell",
      input: { command: "test" },
      parentToolId: "spawn",
      agentId: "child",
    })
    send("content.delta", {
      streamKind: "command_output",
      itemId: "first",
      delta: "part",
    })
    send("content.delta", {
      streamKind: "command_output",
      itemId: "first",
      delta: " one\n",
    })
    // An update for a second invocation can precede its start.
    send("content.delta", {
      streamKind: "file_change_output",
      itemId: "second",
      delta: "editing",
    })
    send("tool.completed", {
      toolId: "second",
      toolName: "shell",
      input: { command: "test" },
      output: "edited",
    })
    send("tool.delta", { toolId: "first", delta: "part two" })
    send("tool.completed", { toolId: "first", toolName: "shell" })
    send("tool.delta", { toolId: "first", delta: "stale" })
    send("content.delta", {
      streamKind: "command_output",
      delta: "orphan terminal text",
    })
    send("item.completed", {
      itemId: "final",
      payload: { itemType: "assistant_message", text: "Ready." },
    })
    send("turn.completed")

    const { message, tools } = reopen()
    const expected = [
      {
        id: "first",
        name: "shell",
        input: { command: "test" },
        output: "part one\npart two",
        parentToolId: "spawn",
        agentId: "child",
        state: "output-available",
      },
      {
        id: "second",
        name: "shell",
        input: { command: "test" },
        output: "edited",
        state: "output-available",
      },
    ]
    expect(message()).toMatchObject({
      content: "Checking.\n\nReady.",
      extra: {
        status: "completed",
        toolCalls: expected.map((tool) => ({
          ...tool,
          assistantTextOffset: "Checking.".length,
        })),
      },
    })
    expect(tools).toMatchObject(expected)
    expect(broadcast).toHaveBeenCalled()
  })

  it("keeps stdout when a call fails and settles interrupted tools without dropping partial text", () => {
    const { send, reopen } = cli()
    send("turn.started")
    send("content.delta", { delta: "Testing." })
    send("tool.started", { toolId: "a", toolName: "shell" })
    send("tool.delta", { toolId: "a", delta: "stdout before error" })
    send("tool.progress", {
      payload: { toolUseId: "a", toolName: "shell", summary: "Checking logs" },
    })
    send("tool.failed", { toolId: "a", toolName: "shell", error: "exit 1" })
    send("tool.started", { toolId: "b", toolName: "Read" })
    send("tool.delta", { toolId: "b", delta: "partial" })
    send("turn.completed", { status: "interrupted" })
    const { message, tools } = reopen()
    const failed = {
      id: "a",
      state: "output-error",
      error: "exit 1",
      output: "stdout before error",
    }
    expect(message()).toMatchObject({
      content: "Testing.",
      extra: {
        status: "interrupted",
        toolCalls: [
          failed,
          {
            id: "b",
            state: "output-error",
            output: "partial",
            error: "Tool interrupted",
            outcomeUnknown: true,
          },
        ],
      },
    })
    expect(tools[0]).toMatchObject(failed)
  })

  it("attributes a delayed result to the original reply and keeps the original duration", () => {
    const { send, reopen } = cli()
    send("turn.started")
    send("content.delta", { delta: "First answer." })
    send("tool.started", { toolId: "0", toolName: "shell" })
    send("turn.completed", {
      payload: { state: "completed", usage: { durationMs: 42 } },
    })
    send("turn.started", { turnId: "next" })
    send("content.delta", { turnId: "next", delta: "Second answer." })
    send("content.delta", { delta: "stale suffix" })
    send("reasoning.delta", { delta: "old reasoning" })
    send("tool.completed", { toolId: "0", toolName: "shell", output: "done" })
    send("item.completed", {
      itemId: "delayed",
      payload: { itemType: "assistant_message", text: "Stale replay" },
    })
    send("turn.completed")
    send("turn.completed", { turnId: "next" })
    const { message, tools } = reopen()
    expect(message()).toMatchObject({
      content: "First answer.",
      extra: {
        toolCalls: [{ id: "0", state: "output-available", output: "done" }],
        usage: { durationMs: 42 },
      },
    })
    expect(message()?.extra?.reasoning).toBeUndefined()
    expect(message("next")?.content).toBe("Second answer.")
    expect(message("next")?.extra?.toolCalls).toBeUndefined()
    expect(tools).toMatchObject([{ id: "0", turnId: "turn", output: "done" }])
  })

  it("keeps reused CLI call IDs independent across turns", () => {
    const { send, reopen } = cli()
    for (const turnId of ["one", "two"]) {
      send("turn.started", { turnId })
      send("tool.started", { toolId: "0", toolName: "Read", turnId })
      send("tool.completed", {
        toolId: "0",
        toolName: "Read",
        turnId,
        output: turnId,
      })
      send("turn.completed", { turnId })
    }
    const { message, tools } = reopen()
    expect(tools).toHaveLength(2)
    for (const turnId of ["one", "two"]) {
      const expected = { id: "0", turnId, output: turnId }
      expect(tools).toContainEqual(expect.objectContaining(expected))
      expect(asRecord(message(turnId)?.extra).toolCalls).toMatchObject([
        expected,
      ])
    }
  })
})
