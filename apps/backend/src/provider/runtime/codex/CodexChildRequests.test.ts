import { describe, expect, it, vi } from "vitest"
import {
  providerRuntimeEventSchema,
  type ProviderRuntimeEvent,
} from "../contracts"
import {
  CodexSessionRuntime,
  type CodexNativeEvent,
} from "./CodexSessionRuntime"
import { CodexEventStream } from "./translator/event-stream"

const command = "item/commandExecution/requestApproval"
const question = "item/tool/requestUserInput"

function session(withOrchestrator = false) {
  const stream = new CodexEventStream("chat")
  const runtime = new CodexSessionRuntime({ binaryPath: "unused" }, stream)
  const state = runtime as unknown as {
    providerThreadId: string
    startOptions: Partial<
      import("./CodexSessionRuntime").CodexSessionStartOptions
    >
    rpc: {
      handleLine(line: string): void
      writeServerResponse(message: unknown, method: string): void
    }
    wireRpcListeners(): void
  }
  state.providerThreadId = "root"
  if (withOrchestrator)
    state.startOptions = {
      orchestratorServer: {
        type: "http",
        url: "http://127.0.0.1:1234/mcp",
        headers: {},
      },
    }
  state.wireRpcListeners()
  const write = vi
    .spyOn(state.rpc, "writeServerResponse")
    .mockImplementation(() => {})
  const events: ProviderRuntimeEvent[] = []
  runtime.on("event", (native: CodexNativeEvent) => {
    for (const event of stream.translate(
      native,
      runtime.getProviderThreadId()
    )) {
      if (event.type === "request.opened" || event.type === "request.resolved")
        events.push(providerRuntimeEventSchema.parse(event))
    }
  })
  const send = (method: string, params: object, id?: string | number) =>
    state.rpc.handleLine(JSON.stringify({ jsonrpc: "2.0", method, params, id }))
  const start = (threadId: string, id: string) =>
    send("turn/started", { threadId, turn: { id } })
  const spawn = (...receiverThreadIds: string[]) =>
    send("item/completed", {
      threadId: "root",
      turnId: "lead",
      item: {
        type: "collabAgentToolCall",
        id: "spawn",
        tool: "spawnAgent",
        receiverThreadIds,
      },
    })
  start("root", "lead")
  return { runtime, send, start, spawn, events, write }
}

describe("Codex child requests on a shared transport", () => {
  it("does not turn a denied call into a second approval on transport acknowledgement", () => {
    const { send, runtime, events } = session()
    const turn = { threadId: "root", turnId: "lead" }
    send(command, { ...turn, itemId: "call_1", command: "npm test" }, 0)
    runtime.respondToRequest("call_1", {
      kind: "tool_approval",
      decision: "deny",
    })
    // Transport ID 0 is unrelated to the next request's tool ID "0".
    send(command, { ...turn, itemId: "0", command: "npm test" }, 1)
    send("serverRequest/resolved", { ...turn, requestId: 0 })
    expect(events).toMatchObject([
      { type: "request.opened", requestId: "call_1" },
      { type: "request.resolved", requestId: "call_1", decision: "deny" },
      { type: "request.opened", requestId: "0" },
    ])
    runtime.respondToRequest("0", {
      kind: "tool_approval",
      decision: "approve",
    })
    expect(events).toHaveLength(4)
  })

  it("correlates an external resolution to the correct outstanding child request", () => {
    const { send, runtime, events, spawn, start, write } = session()
    spawn("worker")
    start("worker", "child-turn")
    const turn = { threadId: "worker", turnId: "child-turn" }
    send(question, { ...turn, itemId: "input", questions: [] }, 42)
    send("serverRequest/resolved", { ...turn, threadId: "root", requestId: 42 })
    expect(events).toHaveLength(1)
    send("serverRequest/resolved", { ...turn, requestId: 42 })
    expect(events[1]).toMatchObject({
      type: "request.resolved",
      agentId: "worker",
      turnId: "lead",
      requestId: events[0]!.requestId,
      decision: "answer",
    })
    expect(() =>
      runtime.respondToRequest(events[0]!.requestId!, {
        kind: "user_input_reject",
      })
    ).toThrow(/stale pending/i)
    expect(write).not.toHaveBeenCalled()
  })

  it("uses only the live file paths for each native agent even with identical item IDs", () => {
    const { send, spawn, start, events } = session()
    spawn("worker")
    start("worker", "worker-turn")
    const parent = { threadId: "root", turnId: "lead" }
    const child = { threadId: "worker", turnId: "worker-turn" }
    const item = { type: "fileChange", id: "patch" }
    send("item/started", {
      ...parent,
      item: { ...item, changes: [{ path: "parent.ts" }] },
    })
    send("item/started", {
      ...child,
      item: { ...item, changes: [{ path: "one.ts" }, { path: "two.ts" }] },
    })
    const request = "item/fileChange/requestApproval"
    send(request, { ...child, itemId: "patch" }, "child-rpc")
    send(request, { ...parent, itemId: "patch" }, "root-rpc")
    send("item/completed", { ...child, item: { ...item, status: "completed" } })
    send(request, { ...child, itemId: "patch" }, "late-rpc")
    expect(events).toMatchObject([
      {
        kind: "tool_approval",
        tool: "file_edit",
        agentId: "worker",
        input: { changes: [{ path: "one.ts" }, { path: "two.ts" }] },
      },
      {
        kind: "tool_approval",
        tool: "file_edit",
        input: { changes: [{ path: "parent.ts" }] },
      },
      {
        kind: "tool_approval",
        tool: "file_edit",
        agentId: "worker",
        input: {},
      },
    ])
    expect(events[2]).not.toHaveProperty("input.changes", expect.any(Array))
  })

  it("exposes legacy patch map keys as policy paths", () => {
    const { send, events } = session()
    send(
      "applyPatchApproval",
      { changes: { "a.ts": { type: "add" }, "b.ts": { type: "delete" } } },
      "legacy"
    )
    expect(events[0]).toMatchObject({
      type: "request.opened",
      kind: "tool_approval",
      tool: "apply_patch",
      input: { paths: ["a.ts", "b.ts"] },
    })
  })

  const consent = "mcpServer/elicitation/request"
  const scope = { threadId: "root", turnId: "lead" }
  const input = { name: "Reviewer", task: "Review this diff" }
  const item = {
    type: "mcpToolCall",
    id: "agent-call",
    server: "betterc0de_orchestrator",
    tool: "spawn_agent",
    arguments: input,
  }
  const approval = {
    ...scope,
    serverName: item.server,
    mode: "form",
    message: "Allow this tool?",
    requestedSchema: { type: "object", properties: {} },
    _meta: {
      codex_approval_kind: "mcp_tool_call",
      tool_name: item.tool,
      tool_params: input,
    },
  }

  it.each(["approve", "deny"] as const)(
    "replies to verified Codex MCP consent with a single-use %s",
    (decision) => {
      const { send, runtime, events, write } = session(true)
      send("item/started", { ...scope, item })
      send(consent, approval, "rpc")
      expect(events[0]).toMatchObject({
        type: "request.opened",
        kind: "tool_approval",
        tool: "mcp__betterc0de_orchestrator__spawn_agent",
        input,
        turnId: "lead",
      })
      const id = events[0]!.requestId!
      expect(() =>
        runtime.respondToRequest(id, { kind: "user_input", answers: {} })
      ).toThrow()
      runtime.respondToRequest(id, { kind: "tool_approval", decision })
      expect(write.mock.calls[0]?.[0]).toMatchObject({
        id: "rpc",
        result:
          decision === "approve"
            ? { action: "accept", content: {} }
            : { action: "decline" },
      })
      expect(events[1]).toMatchObject({
        type: "request.resolved",
        requestId: id,
        decision,
      })
      send(consent, approval, "replay")
      expect(events[2]).toMatchObject({ kind: "user_input" })
    }
  )

  it.each([
    ["no binding", {}],
    ["no live call", {}],
    ["finished call", {}],
    ["external server", { serverName: "custom" }],
    ["login", { mode: "url", url: "https://example.test" }],
    [
      "form",
      {
        requestedSchema: {
          type: "object",
          properties: { response: { type: "string" } },
        },
      },
    ],
    ["plain request", { _meta: undefined }],
    [
      "mismatched tool",
      { _meta: { ...approval._meta, tool_name: "share_context" } },
    ],
    [
      "changed arguments",
      {
        _meta: { ...approval._meta, tool_params: { ...input, task: "Other" } },
      },
    ],
  ] as const)(
    "keeps %s as user input even if it looks like tool consent",
    (kind, change) => {
      const { send, events, runtime, write } = session(kind !== "no binding")
      const call = {
        ...scope,
        item: {
          ...item,
          server: kind === "external server" ? "custom" : item.server,
        },
      }
      if (kind !== "no live call") send("item/started", call)
      if (kind === "finished call") send("item/completed", call)
      send(consent, { ...approval, ...change }, "rpc")
      expect(events[0]).toMatchObject({
        type: "request.opened",
        kind: "user_input",
      })
      const id = events[0]!.requestId!
      expect(() =>
        runtime.respondToRequest(id, {
          kind: "tool_approval",
          decision: "approve",
        })
      ).toThrow()
      expect(write).not.toHaveBeenCalled()
      runtime.respondToRequest(id, { kind: "user_input_reject" })
      expect(write.mock.calls[0]?.[0]).toMatchObject({
        id: "rpc",
        result: { action: "decline" },
      })
    }
  )

  it("binds concurrent native approvals and questions to the parent turn and their own RPC", () => {
    const { runtime, send, start, spawn, events, write } = session()
    // Either order is possible when a child starts while spawnAgent is returning.
    start("one", "first")
    spawn("one", "two")
    start("two", "second")
    const common = { itemId: "0", command: "npm test" }
    send(command, { ...common, threadId: "root", turnId: "lead" }, "root-rpc")
    send(command, { ...common, threadId: "one", turnId: "first" }, "one-rpc")
    send(
      question,
      {
        itemId: "0",
        threadId: "two",
        turnId: "second",
        questions: [
          { id: "scope", question: "Which scope?", options: ["Backend"] },
        ],
      },
      "two-rpc"
    )
    expect(events).toMatchObject([
      { type: "request.opened", requestId: "0", turnId: "lead" },
      {
        type: "request.opened",
        kind: "tool_approval",
        tool: "shell",
        threadId: "chat",
        turnId: "lead",
        agentId: "one",
        parentToolId: "spawn",
        providerRefs: { providerTurnId: "first", providerRequestId: "0" },
      },
      {
        type: "request.opened",
        kind: "user_input",
        agentId: "two",
        turnId: "lead",
      },
    ])
    expect(new Set(events.map((e) => e.requestId)).size).toBe(3)
    expect(write).not.toHaveBeenCalled()
    const approve = { kind: "tool_approval", decision: "approve" } as const
    expect(() =>
      runtime.respondToRequest(events[2]!.requestId!, approve)
    ).toThrow(/stale pending/i)
    runtime.respondToRequest(events[1]!.requestId!, approve)
    runtime.respondToRequest(events[2]!.requestId!, {
      kind: "user_input",
      answers: { scope: "Backend" },
    })
    runtime.respondToRequest("0", { kind: "tool_approval", decision: "deny" })
    expect(write.mock.calls.map(([message]) => message)).toMatchObject([
      { id: "one-rpc", result: { decision: "accept" } },
      {
        id: "two-rpc",
        result: { answers: { scope: { answers: ["Backend"] } } },
      },
      { id: "root-rpc", result: { decision: "decline" } },
    ])
    expect(events.slice(3)).toMatchObject([
      {
        type: "request.resolved",
        requestId: events[1]!.requestId,
        agentId: "one",
        turnId: "lead",
      },
      {
        type: "request.resolved",
        requestId: events[2]!.requestId,
        agentId: "two",
        turnId: "lead",
      },
      { type: "request.resolved", requestId: "0" },
    ])
    expect(runtime.getActiveTurnId()).toBe("lead")
  })

  it("rejects foreign, mismatched and expired native child requests before dispatch", () => {
    const { send, start, spawn, events, write } = session()
    const ask = (threadId: string, turnId?: string) =>
      send(command, { threadId, turnId, itemId: "0" }, "stray")
    start("foreign", "lead")
    ask("foreign", "lead")
    spawn("worker")
    ask("worker", "first")
    start("worker", "first")
    ask("worker")
    ask("worker", "lead")
    ask("worker", "previous")
    send("turn/completed", { threadId: "worker", turn: { id: "first" } })
    ask("worker", "first")
    start("worker", "second")
    send("turn/completed", { threadId: "root", turn: { id: "lead" } })
    ask("worker", "second")
    start("root", "next")
    ask("worker", "second")
    expect(events).toEqual([])
    expect(write).toHaveBeenCalledTimes(8)
    for (const [message] of write.mock.calls)
      expect(message).toMatchObject({ id: "stray", error: { code: -32000 } })
  })

  it.each(["child", "parent"])(
    "retires pending replies when the %s ends",
    (owner) => {
      const { runtime, send, start, spawn, events, write } = session()
      spawn("worker")
      start("worker", "first")
      send(
        command,
        { threadId: "worker", turnId: "first", itemId: "0" },
        "worker-rpc"
      )
      send("turn/completed", { threadId: "worker", turn: { id: "old" } })
      expect(write).not.toHaveBeenCalled()
      send(
        "turn/aborted",
        owner === "child"
          ? { threadId: "worker", turnId: "first" }
          : { threadId: "root", turnId: "lead" }
      )
      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "worker-rpc",
          result: { decision: "decline" },
        }),
        command
      )
      expect(events[1]).toMatchObject({
        type: "request.resolved",
        decision: "deny",
        turnId: "lead",
      })
      expect(() =>
        runtime.respondToRequest(events[0]!.requestId!, {
          kind: "tool_approval",
          decision: "approve",
        })
      ).toThrow(/stale pending/i)
      expect(write).toHaveBeenCalledTimes(1)
    }
  )
})
