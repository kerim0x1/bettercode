import { describe, expect, it } from "vitest"
import { providerRuntimeEventSchema } from "../contracts"
import { canonicalToLegacy } from "../legacyBridge"
import { CodexEventStream } from "./translator/event-stream"

function events() {
  const stream = new CodexEventStream("chat")
  return (method: string, params: Record<string, unknown>, root = "root") =>
    stream
      .translate({ kind: "notification", method, params }, root)
      .map((event) => providerRuntimeEventSchema.parse(event))
}

describe("Codex app-server chat events", () => {
  it("keeps live public summary parts separate and recovers a missing terminal summary once", () => {
    const emit = events()
    const turnId = "turn"
    const itemId = "first"
    emit("turn/started", { turn: { id: turnId } })
    const stream = (summaryIndex: number, delta: string) =>
      emit("item/reasoning/summaryTextDelta", {
        turnId,
        itemId,
        summaryIndex,
        delta,
      })[0]
    expect(stream(0, "One")).toMatchObject({
      type: "reasoning.delta",
      delta: "One",
    })
    expect(stream(0, ".")).toMatchObject({ delta: "." })
    expect(stream(1, "Tw")).toMatchObject({ delta: "\n\nTw" })
    const item = { id: itemId, type: "reasoning", summary: [] }
    emit("item/completed", { turnId, item })
    const completed = { ...item, summary: ["One.", "Two."] }
    const terminal = emit("turn/completed", {
      turn: { id: turnId, status: "completed", items: [completed, completed] },
    })
    expect(terminal).toMatchObject([
      {
        type: "reasoning.replace",
        streamKind: "reasoning_summary_text",
        itemId,
        text: "One.\n\nTwo.",
      },
      { type: "turn.completed" },
    ])
    expect(emit("item/completed", { turnId, item: completed })).toEqual([])
  })

  it("keeps the original position of an earlier public summary recovered at turn completion", () => {
    const emit = events()
    const turnId = "turn"
    const first = { id: "first", type: "reasoning", summary: [] }
    const second = { id: "second", type: "reasoning", summary: ["Second."] }
    emit("turn/started", { turn: { id: turnId } })
    emit("item/completed", { turnId, item: first })
    emit("item/completed", { turnId, item: second })
    const terminal = emit("turn/completed", {
      turn: {
        id: turnId,
        status: "completed",
        items: [{ ...first, summary: ["First."] }, second],
      },
    })
    expect(terminal).toMatchObject([
      {
        type: "reasoning.replace",
        itemId: first.id,
        text: "First.\n\nSecond.",
      },
      { type: "turn.completed" },
    ])
  })

  it("counts a resumed turn's requests once and keeps them separate from context usage", () => {
    const emit = events()
    const begin = (id: string) => emit("turn/started", { turn: { id } })
    const end = (id: string) =>
      emit("turn/completed", {
        turn: { id, status: "completed", durationMs: 52 },
      })[0]
    const usage = (turnId: string, totalTokens: number, last: number) =>
      emit("thread/tokenUsage/updated", {
        turnId,
        tokenUsage: { total: { totalTokens }, last: { totalTokens: last } },
      })
    begin("one")
    usage("one", 2500, 100)
    usage("one", 2550, 50)
    usage("one", 2500, 100)
    usage("one", 2550, 50)
    expect(end("one")).toMatchObject({
      payload: { usage: { totalTokens: 150, durationMs: 52 } },
    })
    begin("two")
    usage("two", 2550, 50)
    usage("one", 2560, 10)
    usage("two", 2570, 20)
    expect(end("two")).toMatchObject({
      payload: { usage: { totalTokens: 20 } },
    })
    begin("three")
    emit("thread/tokenUsage/updated", {
      turnId: "three",
      tokenUsage: { total: { totalTokens: 3000 } },
    })
    const terminal = end("three")
    expect(
      terminal?.type === "turn.completed" && terminal.payload?.usage
    ).toEqual({ durationMs: 52 })
  })

  it("preserves item identity across commentary, reasoning and the final answer", () => {
    const emit = events()
    const turnId = "turn"
    const commentary = {
      id: "comment",
      type: "agentMessage",
      phase: "commentary",
      text: "Looking.",
    }
    expect(
      emit("item/started", { turnId, item: { ...commentary, text: "" } })[0]
    ).toMatchObject({
      type: "item.started",
      itemId: "comment",
      turnId,
    })
    expect(
      emit("item/agentMessage/delta", {
        turnId,
        itemId: "comment",
        delta: "Looking.",
      })[0]
    ).toMatchObject({
      type: "content.delta",
      itemId: "comment",
      turnId,
      delta: "Looking.",
    })
    expect(emit("item/completed", { turnId, item: commentary })).toMatchObject([
      { type: "content.replace", itemId: "comment", turnId, text: "Looking." },
      { type: "item.completed", itemId: "comment", turnId },
    ])
    expect(
      emit("item/reasoning/summaryTextDelta", {
        turnId,
        itemId: "thinking",
        delta: "One",
      })[0]
    ).toMatchObject({
      type: "reasoning.delta",
      itemId: "thinking",
      turnId,
      delta: "One",
    })
    expect(
      emit("item/completed", {
        turnId,
        item: { type: "reasoning", id: "thinking", summary: ["One", "Two"] },
      })[0]
    ).toMatchObject({
      type: "reasoning.replace",
      itemId: "thinking",
      turnId,
      text: "One\n\nTwo",
    })
    expect(
      emit("item/output/textDelta", {
        turnId,
        itemId: "answer",
        delta: "Done",
      })[0]
    ).toMatchObject({
      type: "content.delta",
      itemId: "answer",
      turnId,
      delta: "Done",
    })
    expect(
      emit("item/completed", {
        turnId,
        item: {
          id: "answer",
          type: "agentMessage",
          phase: "final_answer",
          content: [{ type: "output_text", text: "Done." }],
        },
      })[0]
    ).toMatchObject({
      type: "content.replace",
      itemId: "answer",
      turnId,
      text: "Looking.\n\nDone.",
    })
  })

  it("keeps committed sections and supersedes only the abandoned answer on retry", () => {
    const emit = events()
    const turnId = "turn"
    const end = (id: string, phase: string, text: string) =>
      emit("item/completed", {
        turnId,
        item: { type: "agentMessage", id, phase, text },
      })
    const partial = {
      type: "agentMessage",
      id: "abandoned",
      phase: "final_answer",
    }
    end("intro", "commentary", "Quick update\n")
    end("first", "partial_answer", "A result")
    emit("item/started", { turnId, item: partial })
    emit("item/agentMessage/delta", {
      turnId,
      itemId: partial.id,
      delta: "Lost conn",
    })
    expect(
      emit("error", {
        turnId,
        willRetry: true,
        error: { message: "Reconnecting" },
      })
    ).toMatchObject([{ type: "runtime.warning", turnId, willRetry: true }])
    expect(
      emit("item/agentMessage/delta", {
        turnId,
        itemId: "retry",
        delta: "Rec",
      })[0]
    ).toMatchObject({
      type: "content.replace",
      text: "Quick update\n\nA result\n\nRec",
    })
    expect(end("retry", "final_answer", "Recovered.")[0]).toMatchObject({
      type: "content.replace",
      text: "Quick update\n\nA result\n\nRecovered.",
    })
    expect(
      end(partial.id, partial.phase, "Stale").some(
        (e) => e.type === "content.replace"
      )
    ).toBe(false)
    emit("turn/completed", {
      turn: { id: turnId, status: "completed", items: [] },
    })
    emit("turn/started", { turn: { id: "next" } })
    expect(
      emit("item/completed", {
        turnId: "next",
        item: { type: "agentMessage", id: "first", text: "New turn" },
      })[0]
    ).toMatchObject({ type: "content.replace", text: "New turn" })
  })

  it("does not mistake user or tool text for assistant text, including realtime completion snapshots", () => {
    const emit = events()
    const prompt = {
      id: "prompt",
      type: "userMessage",
      content: [{ type: "text", text: "Question" }],
    }
    expect(
      emit("item/completed", { turnId: "turn", item: prompt })
    ).toMatchObject([
      { type: "item.completed", kind: "userMessage", itemId: "prompt" },
    ])
    expect(
      emit("item/output/textDelta", { item: prompt, delta: "Question" })
    ).toEqual([])
    expect(
      emit("item/output/textDelta", {
        item: { type: "commandExecution" },
        delta: "Output",
      })
    ).toEqual([])
    expect(
      emit("thread/realtime/transcript/delta", { role: "user", delta: "My" })
    ).toEqual([])
    expect(
      emit("thread/realtime/transcript/done", {
        role: "user",
        text: "My question",
      })
    ).toMatchObject([
      {
        type: "thread.realtime.item-added",
        payload: { item: { role: "user", text: "My question" } },
      },
    ])
    emit("thread/realtime/transcript/delta", {
      role: "assistant",
      delta: "Part",
    })
    expect(
      emit("thread/realtime/transcript/done", {
        role: "assistant",
        text: "Part one.",
      })
    ).toMatchObject([{ type: "content.replace", text: "Part one." }])
    expect(
      emit("thread/realtime/transcript/done", {
        role: "assistant",
        text: "Part two.",
      })
    ).toMatchObject([
      { type: "content.replace", text: "Part one.\n\nPart two." },
    ])
  })

  it("preserves native model metadata without forwarding unrelated settings", () => {
    const emit = events()
    const change = emit("thread/settings/updated", {
      threadSettings: {
        model: "gpt-test",
        effort: "high",
        unrelated: "private input",
      },
    })
    expect(change).toMatchObject([
      {
        type: "thread.metadata.updated",
        payload: { metadata: { model: "gpt-test", effort: "high" } },
      },
    ])
    expect(JSON.stringify(change)).not.toContain("private input")
  })

  it("matches the process by handle, keeps blank chunks, and leaves streamed output intact on an empty completion", () => {
    const emit = events()
    const process = { processId: "id", processHandle: "handle" }
    expect(
      emit("process/outputDelta", { ...process, delta: "  \n" })
    ).toMatchObject([{ type: "tool.delta", toolId: "handle", delta: "  \n" }])
    expect(emit("process/exited", { ...process, exitCode: 0 })).toMatchObject([
      { type: "tool.completed", toolId: "handle", output: undefined },
    ])
    const item = {
      id: "cmd",
      type: "commandExecution",
      command: "npm test",
      aggregatedOutput: null,
    }
    expect(emit("item/started", { startedAtMs: 1000, item })[0]).toMatchObject({
      type: "tool.started",
      at: 1000,
    })
    expect(
      emit("item/completed", { completedAtMs: 1200, item })[0]
    ).toMatchObject({ type: "tool.completed", at: 1200, output: undefined })
  })

  it("reconciles id-less output deltas, duplicate final answers, and late text", () => {
    const emit = events()
    const turnId = "active"
    const item = {
      id: "final-a",
      type: "agentMessage",
      phase: "final_answer",
      text: "Answer",
    }
    emit("turn/started", { turn: { id: turnId } })
    emit("item/output/textDelta", { turnId, delta: "Ans" })
    expect(emit("item/completed", { turnId, item })[0]).toMatchObject({
      type: "content.replace",
      text: "Answer",
    })
    expect(
      emit("item/agentMessage/delta", { turnId, itemId: item.id, delta: "wer" })
    ).toEqual([])
    // Neither content.replace nor the item.completed fallback may append
    // this identical final answer under a fresh id.
    expect(
      emit("item/completed", { turnId, item: { ...item, id: "final-b" } })
    ).toEqual([])
    emit("item/agentMessage/delta", { turnId, itemId: "final-c", delta: "Ans" })
    expect(
      emit("item/completed", { turnId, item: { ...item, id: "final-c" } })
    ).toMatchObject([{ type: "content.replace", text: "Answer" }])
    emit("turn/started", { turn: { id: "next" } })
    expect(
      emit("item/agentMessage/delta", {
        turnId,
        itemId: "late",
        delta: "stale",
      })
    ).toEqual([])
    expect(
      emit("item/completed", {
        turnId: "next",
        item: { ...item, text: "Later" },
      })[0]
    ).toMatchObject({ type: "content.replace", text: "Later" })
  })

  it("binds a native spawn to its commands and keeps a result-only function output", () => {
    const emit = events()
    const spawn = {
      type: "collabAgentToolCall",
      id: "spawn",
      tool: "spawnAgent",
      receiverThreadIds: ["worker"],
      status: "completed",
    }
    emit("item/completed", { threadId: "root", turnId: "parent", item: spawn })
    const updates = emit("turn/completed", {
      threadId: "worker",
      turn: {
        id: "child",
        items: [
          {
            type: "functionCallOutput",
            id: "result",
            namespace: "docs",
            name: "search",
            output: [{ type: "input_text", text: "Found" }],
          },
        ],
      },
    })
    expect(updates).toMatchObject([
      {
        type: "tool.completed",
        toolId: "child:worker:child:result",
        providerRefs: { providerItemId: "result", providerTurnId: "child" },
        toolName: "docs.search",
        turnId: "parent",
        agentId: "worker",
        parentToolId: "spawn",
        output: [{ type: "input_text", text: "Found" }],
      },
    ])
  })

  it("separates the same native tool ID across a root and two concurrent children", () => {
    const emit = events()
    const root = { threadId: "root", turnId: "main" }
    emit("turn/started", { ...root, turn: { id: root.turnId } })
    emit("item/completed", {
      ...root,
      item: {
        id: "spawn",
        type: "collabAgentToolCall",
        tool: "spawnAgent",
        receiverThreadIds: ["one", "two"],
        status: "completed",
      },
    })
    const item = {
      id: "0",
      type: "mcpToolCall",
      tool: "find",
      server: "docs",
      arguments: {},
    }
    const ids = new Set<string>()
    for (const threadId of ["root", "one", "two"]) {
      const sender = { threadId, turnId: threadId === "root" ? "main" : "t" }
      const start = emit("item/started", { ...sender, item })[0]!
      const progress = emit("item/mcpToolCall/progress", {
        ...sender,
        itemId: item.id,
        message: "Reading",
      })[0]!
      const result = emit("item/completed", {
        ...sender,
        item: { ...item, result: { found: threadId } },
      })[0]!
      const toolId = canonicalToLegacy(start)?.payload.tool_id
      expect(typeof toolId).toBe("string")
      expect(canonicalToLegacy(progress)?.payload.tool_id).toBe(toolId)
      expect(canonicalToLegacy(result)?.payload.tool_id).toBe(toolId)
      ids.add(String(toolId))
    }
    expect(ids.size).toBe(3)
  })

  it("keeps an MCP progress update with the real call and carries structured errors", () => {
    const emit = events()
    const turnId = "turn"
    const item = {
      id: "call",
      type: "mcpToolCall",
      server: "docs",
      tool: "find",
      arguments: { query: "guide" },
    }
    const started = emit("item/started", { turnId, item })[0]!
    const progress = emit("item/mcpToolCall/progress", {
      turnId,
      itemId: "call",
      message: "Reading",
    })[0]!
    const result = {
      isError: true,
      content: [{ type: "text", text: "No match" }],
    }
    const ended = emit("item/completed", {
      turnId,
      item: { ...item, result },
    })[0]!
    expect(started).toMatchObject({
      type: "tool.started",
      toolId: item.id,
      toolName: "mcp__docs__find",
      input: item.arguments,
    })
    expect(progress).toMatchObject({
      type: "tool.progress",
      turnId,
      payload: { toolUseId: item.id, summary: "Reading" },
    })
    expect(ended).toMatchObject({
      type: "tool.failed",
      toolId: item.id,
      turnId,
      input: item.arguments,
      output: result,
    })
    for (const event of [started, progress, ended]) {
      expect(canonicalToLegacy(event)?.payload).toMatchObject({
        tool_id: "call",
        turn_id: "turn",
      })
    }
  })

  it("fills missing completions once from the terminal turn without repeating tool or text rows", () => {
    const emit = events()
    const turnId = "one"
    const command = {
      id: "cmd",
      type: "commandExecution",
      command: "npm test",
      cwd: "/repo",
    }
    const shell = { ...command, aggregatedOutput: "ok\n", exitCode: 0 }
    const search = {
      id: "search",
      type: "webSearch",
      action: {
        type: "findInPage",
        url: "https://example.test",
        pattern: "topic",
      },
    }
    const answer = { id: "answer", type: "agentMessage", text: "Found." }
    expect(emit("item/started", { turnId, item: command })).toHaveLength(1)
    expect(emit("item/started", { turnId, item: command })).toEqual([])
    expect(
      emit("item/commandExecution/outputDelta", {
        turnId,
        itemId: "cmd",
        delta: "ok\n",
      })[0]
    ).toMatchObject({ type: "tool.delta", toolId: "cmd", delta: "ok\n" })
    expect(emit("item/completed", { turnId, item: shell })[0]).toMatchObject({
      type: "tool.completed",
      toolId: "cmd",
      output: "ok\n",
    })
    expect(emit("item/completed", { turnId, item: shell })).toEqual([])
    const last = emit("turn/completed", {
      threadId: "root",
      turn: {
        id: turnId,
        status: "completed",
        items: [
          { id: "prompt", type: "userMessage", text: "already submitted" },
          shell,
          search,
          answer,
          answer,
          { ...command, id: "background", status: "inProgress" },
        ],
      },
    })
    expect(last).toMatchObject([
      {
        type: "tool.completed",
        turnId,
        toolId: "search",
        toolName: "web_search",
        input: { action: search.action },
      },
      { type: "content.replace", turnId, itemId: "answer", text: "Found." },
      { type: "item.completed", turnId, itemId: "answer" },
      { type: "turn.completed", turnId },
    ])
    expect(emit("item/completed", { turnId, item: answer })).toEqual([])
    emit("turn/started", { turn: { id: "two" } })
    expect(emit("item/completed", { turnId: "two", item: shell })).toHaveLength(
      1
    )
  })

  it("preserves command failures, declined edits, namespaced calls and their actual arguments", () => {
    const emit = events()
    const command = {
      type: "commandExecution",
      id: "cmd",
      command: "test -f file",
      cwd: "/repo",
      aggregatedOutput: "missing",
      exitCode: 1,
    }
    const changes = [
      { path: "a.ts", kind: { type: "update" }, diff: "@@ -1 +1 @@\n-a\n+b\n" },
    ]
    const edit = { id: "edit", type: "fileChange", status: "declined", changes }
    const call = {
      id: "call",
      type: "dynamicToolCall",
      namespace: "browser",
      tool: "open",
      arguments: ["page"],
      success: false,
      contentItems: [{ type: "inputText", text: "Unavailable" }],
    }
    const results = [command, edit, call].flatMap((item) =>
      emit("item/completed", { turnId: "t", item })
    )
    expect(results).toMatchObject([
      {
        type: "tool.failed",
        toolName: "shell",
        input: { command: command.command, cwd: command.cwd },
        output: "missing",
        error: "Command exited with code 1",
      },
      {
        type: "tool.failed",
        toolName: "file_edit",
        input: { changes },
        error: "Tool request declined",
      },
      {
        type: "tool.failed",
        toolName: "browser.open",
        input: ["page"],
        output: call.contentItems,
      },
    ])
  })

  it("keeps terminal input out of the transcript and preserves diff whitespace", () => {
    const emit = events()
    const terminal = emit("item/commandExecution/terminalInteraction", {
      turnId: "turn",
      itemId: "cmd",
      stdin: "private input",
    })
    expect(JSON.stringify(terminal)).not.toContain("private input")
    const diff =
      "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+new  \n"
    const patch = emit("item/fileChange/patchUpdated", {
      turnId: "turn",
      itemId: "edit",
      changes: [{ path: "a", diff }],
    })
    expect(patch).toMatchObject([
      {
        type: "turn.diff.updated",
        itemId: "edit",
        payload: { unifiedDiff: diff },
      },
      { type: "item.updated", itemId: "edit", payload: { output: diff } },
    ])
  })

  it("routes registered child calls to the root task without replacing the lead answer or ending its turn", () => {
    const emit = events()
    const parent = { threadId: "root", turnId: "root-turn" }
    const worker = { threadId: "worker", turnId: "child-turn" }
    const activity = {
      type: "subAgentActivity",
      id: "spawn",
      kind: "started",
      agentThreadId: "worker",
      agentPath: "Reviewer",
    }
    const command = {
      id: "child-call",
      type: "commandExecution",
      command: "npm test",
    }
    emit("turn/started", { threadId: "root", turn: { id: parent.turnId } })
    expect(emit("item/started", { ...parent, item: activity })).toEqual([])
    expect(emit("item/completed", { ...parent, item: activity })).toMatchObject(
      [
        {
          type: "task.started",
          payload: { taskId: "worker", description: "Reviewer" },
        },
      ]
    )
    expect(
      emit("turn/started", { ...worker, turn: { id: worker.turnId } })
    ).toEqual([])
    expect(
      emit("thread/tokenUsage/updated", {
        ...worker,
        usage: { usedTokens: 14 },
      })
    ).toEqual([])
    expect(
      emit("item/agentMessage/delta", {
        ...worker,
        itemId: "answer",
        delta: "Progress",
      })
    ).toEqual([])
    expect(
      emit("item/completed", {
        ...worker,
        item: {
          ...activity,
          id: "ping",
          kind: "interacted",
          agentThreadId: "root",
        },
      })
    ).toEqual([])
    const tool = emit("item/started", { ...worker, item: command })[0]!
    expect(tool).toMatchObject({
      type: "tool.started",
      turnId: "root-turn",
      agentId: "worker",
      parentAgentId: "root",
      parentToolId: "spawn",
      toolId: "child:worker:child-turn:child-call",
    })
    expect(
      emit("turn/completed", {
        ...worker,
        turn: {
          id: worker.turnId,
          items: [
            { ...command, aggregatedOutput: "checked" },
            { id: "answer", type: "agentMessage", text: "Reviewed." },
          ],
        },
      })
    ).toMatchObject([
      {
        type: "tool.completed",
        toolId: "child:worker:child-turn:child-call",
        agentId: "worker",
        turnId: "root-turn",
        output: "checked",
      },
      {
        type: "task.progress",
        taskId: "worker",
        turnId: "root-turn",
        payload: { summary: "Reviewed." },
      },
    ])
    expect(
      emit("item/completed", {
        ...parent,
        item: { ...activity, id: "done", kind: "completed" },
      })[0]
    ).toMatchObject({
      type: "task.completed",
      taskId: "worker",
      payload: { status: "completed" },
    })
    expect(
      emit("item/completed", {
        ...parent,
        item: { type: "agentMessage", id: "answer", text: "Parent" },
      })[0]
    ).toMatchObject({
      type: "content.replace",
      text: "Parent",
    })
    expect(
      emit("item/completed", { threadId: "unrelated", item: command })
    ).toEqual([])
    emit("turn/started", { threadId: "root", turn: { id: "new" } })
    expect(
      emit("item/started", { ...worker, item: { ...command, id: "stale" } })
    ).toEqual([])
  })

  it("reports each context compaction once, from either form Codex sends", () => {
    const compacted = {
      type: "thread.state.changed",
      turnId: "turn",
      payload: { state: "compacted" },
    }
    const legacy = { threadId: "root", turnId: "turn" }

    const old = events()
    old("turn/started", { turn: { id: "turn" } })
    expect(old("thread/compacted", legacy)).toMatchObject([compacted])

    // Versions in between send the item and the deprecated notification.
    const emit = events()
    emit("turn/started", { turn: { id: "turn" } })
    for (const id of ["first", "second"]) {
      const params = { ...legacy, item: { id, type: "contextCompaction" } }
      expect(emit("item/started", params)).toEqual([])
      expect(emit("item/completed", params)).toMatchObject([compacted])
      expect(emit("thread/compacted", legacy)).toEqual([])
    }
  })
})
