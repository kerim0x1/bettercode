import { providerRuntimeEventSchema } from "@betterc0de/schema"
import { describe, expect, it } from "vitest"
import { canonicalToLegacy } from "../legacyBridge"
import type { ProviderRuntimeEvent, ThreadId } from "../contracts"
import { GrokAcpAdapter } from "../grok-cli/GrokAcpAdapter"
import { createAcpRuntime } from "./AcpRuntimeBase"

const text = (value: string) => ({ type: "text", text: value })
const output = (value: string) => ({ type: "content", content: text(value) })
const tool = { sessionUpdate: "tool_call_update", toolCallId: "t" }
const chunk = { ...tool, sessionUpdate: "tool_call_content_chunk" }
const assistant = { sessionUpdate: "agent_message_chunk", messageId: "a" }

interface Turn {
  updates: unknown[]
  stopReason?: string
  fail?: boolean
}

/** Drive the real stdio client and adapter with a local, scripted JSON-RPC peer. */
async function play(...turns: Turn[]) {
  return (await playSession(...turns)).events
}

async function playSession(...turns: Turn[]) {
  const peer = `
    const turns = ${JSON.stringify(turns)}
    const send = frame => console.log(JSON.stringify({ jsonrpc: "2.0", ...frame }))
    const update = (update, params = {}) => send({
      method: "session/update", params: { sessionId: "s", update, ...params }
    })
    require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
      const { id, method } = JSON.parse(line)
      if (method === "session/load") {
        update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "old" } })
        update({ sessionUpdate: "tool_call", toolCallId: "t", title: "old" })
      }
      if (method !== "session/prompt") return send({ id, result: {} })
      const turn = turns.shift()
      const replay = { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "old" } }
      update(replay, { _meta: { isReplay: true } })
      update(replay, { sessionId: "elsewhere" })
      for (const event of turn.updates) update(event)
      if (turn.fail) return send({ id, error: { code: -32000, message: "test failure" } })
      send({ id, result: { stopReason: turn.stopReason ?? "end_turn" } })
    })
  `
  const native: unknown[] = []
  const adapter = new GrokAcpAdapter({
    nativeEventLogger: {
      filePath: "memory",
      write: (event) => native.push(event),
      flush: async () => {},
      removeThread: async () => {},
      close: () => {},
    },
    runtimeFactory: (options) =>
      createAcpRuntime(
        {
          label: "Test peer",
          buildSpawnInput: (_, cwd) => ({
            command: process.execPath,
            args: ["-e", peer],
            cwd,
          }),
          clientCapabilities: {},
          auth: { strategy: "eager", methodId: "test" },
        },
        options
      ),
  })
  const threadId = "test-thread" as ThreadId
  const events: ProviderRuntimeEvent[] = []
  adapter.subscribe((event) => events.push(event))
  try {
    await adapter.startSession({
      threadId,
      cwd: process.cwd(),
      resumeCursor: { schemaVersion: 1, sessionId: "s" },
    })
    events.length = 0
    for (const turn of turns) {
      const sent = adapter.sendTurn({
        threadId,
        message: "test",
        modelId: "default",
        history: [],
      })
      if (turn.fail) await expect(sent).rejects.toThrow()
      else await sent
    }
    return { events: events.slice(), native }
  } finally {
    await adapter.stopAll()
  }
}

describe("ACP chat and tool notifications", () => {
  it("keeps public thought messages distinct in deltas and corrected snapshots", async () => {
    const thought = { sessionUpdate: "agent_thought_chunk", messageId: "first" }
    const next = { ...thought, messageId: "second" }
    const snapshot = {
      ...next,
      sessionUpdate: "agent_thought",
      content: [text("Checked 3 files.")],
    }
    const events = await play({
      updates: [
        { ...thought, content: text("Reading") },
        { ...thought, content: text(" files.\n") },
        { ...next, content: text("Checked 2") },
        snapshot,
        snapshot,
        { ...next, content: text(" Done.") },
        { ...snapshot, content: null },
        { ...next, content: text("Checked again.") },
      ],
    })
    const reasoning = events.filter((event) =>
      event.type.startsWith("reasoning.")
    )
    expect(
      reasoning.map((event) =>
        canonicalToLegacy(providerRuntimeEventSchema.parse(event))
      )
    ).toMatchObject([
      { event_type: "reasoning_delta", payload: { delta: "Reading" } },
      { event_type: "reasoning_delta", payload: { delta: " files.\n" } },
      { event_type: "reasoning_delta", payload: { delta: "\nChecked 2" } },
      {
        event_type: "reasoning_replace",
        payload: { text: "Reading files.\n\nChecked 3 files." },
      },
      { event_type: "reasoning_delta", payload: { delta: " Done." } },
      {
        event_type: "reasoning_replace",
        payload: { text: "Reading files.\n" },
      },
      {
        event_type: "reasoning_replace",
        payload: { text: "Reading files.\n\nChecked again." },
      },
    ])
    expect(reasoning[0]?.itemId).not.toBe(reasoning[2]?.itemId)
    expect(reasoning[2]?.itemId).toBe(reasoning[3]?.itemId)
  })

  it("keeps assistant-only blocks and opaque thought metadata out of the transcript and trace", async () => {
    const thought = {
      sessionUpdate: "agent_thought_chunk",
      messageId: "summary",
    }
    const hidden = {
      ...text("private-marker"),
      annotations: { audience: ["assistant"] },
    }
    const { events, native } = await playSession({
      updates: [
        { ...thought, content: hidden },
        {
          ...thought,
          content: text("Checking"),
          _meta: { extra: "private-marker" },
        },
        {
          ...thought,
          sessionUpdate: "agent_thought",
          content: [
            hidden,
            { ...text("Checked"), annotations: { audience: ["user"] } },
          ],
        },
        { ...assistant, content: hidden },
        { ...assistant, content: text("Done") },
        {
          ...tool,
          content: [{ type: "content", content: hidden }, output("Public")],
        },
        { ...chunk, content: { type: "content", content: hidden } },
        { ...chunk, content: output(" report") },
        { ...tool, status: "completed", rawOutput: "" },
      ],
    })
    expect(JSON.stringify({ events, native })).not.toContain("private-marker")
    expect(
      events.filter((event) => event.type.startsWith("reasoning."))
    ).toMatchObject([
      { type: "reasoning.delta", payload: { delta: "Checking" } },
      { type: "reasoning.replace", payload: { text: "Checked" } },
    ])
    expect(
      events.filter((event) => event.type === "content.delta")
    ).toMatchObject([{ payload: { delta: "Done" } }])
    expect(
      events.find(
        (event) => event.type === "item.completed" && event.itemId === "t"
      )
    ).toMatchObject({
      payload: { data: { rawOutput: "Public report" } },
    })
  })

  it("keeps streamed error output through empty completion placeholders without emitting a second result", async () => {
    const events = await play({
      updates: [
        { ...tool, kind: "execute", rawOutput: { text: "Build" } },
        { ...chunk, content: output(" failed") },
        { ...tool, status: "failed", rawOutput: {} },
        { ...tool, status: "failed", rawOutput: "" },
      ],
    })
    const results = events.filter((event) => event.type === "item.completed")
    expect(results).toHaveLength(1)
    expect(
      canonicalToLegacy(providerRuntimeEventSchema.parse(results[0]))
    ).toMatchObject({
      event_type: "tool_result",
      payload: {
        tool_id: "t",
        status: "failed",
        output: { text: "Build failed" },
      },
    })
  })

  it("reports incomplete turns and settles their unfinished tools as failed", async () => {
    const reasons = ["refusal", "max_tokens", "max_turn_requests"]
    const events = await play(
      ...reasons.map((stopReason) => ({ stopReason, updates: [tool] }))
    )
    expect(
      events.filter((event) => event.type === "item.completed")
    ).toMatchObject(reasons.map(() => ({ payload: { status: "failed" } })))
    expect(
      events.filter((event) => event.type === "turn.completed")
    ).toMatchObject(
      reasons.map((stopReason) => ({
        payload: {
          state: "failed",
          stopReason,
          errorMessage: expect.any(String),
        },
      }))
    )
  })

  it("keeps whitespace and repeated tokens, applies named snapshots once and preserves earlier messages", async () => {
    const snapshot = {
      ...assistant,
      sessionUpdate: "agent_message",
      content: [text("Go go again")],
    }
    const events = await play({
      updates: [
        { ...assistant, content: text(" ") },
        { ...assistant, content: text("Go") },
        { ...assistant, content: text(" ") },
        { ...assistant, content: text("go") },
        snapshot,
        snapshot,
        {
          sessionUpdate: "agent_thought_chunk",
          messageId: "b",
          content: text("Wait"),
        },
        {
          sessionUpdate: "agent_thought",
          messageId: "b",
          content: [text("Ready")],
        },
        {
          ...snapshot,
          messageId: "c",
          content: [text("Answer"), text("line 2")],
        },
        { ...snapshot, messageId: "c", content: [text("Correction")] },
        { ...assistant, messageId: "d", content: text("Next") },
      ],
    })
    expect(
      events.flatMap((e) =>
        e.type === "content.delta" ? [e.payload?.delta] : []
      )
    ).toEqual(["Go", " ", "go", " again", "Answer\nline 2", "Next"])
    expect(
      events.filter(
        (e) => e.type === "content.replace" || e.type === "reasoning.replace"
      )
    ).toMatchObject([
      { type: "reasoning.replace", payload: { text: "Ready" } },
      {
        type: "content.replace",
        payload: { text: "Go go again\n\nCorrection" },
      },
    ])
    const started = events.flatMap((e) =>
      e.type === "item.started" ? [e.itemId] : []
    )
    expect(new Set(started).size).toBe(3)
    expect(
      events.flatMap((e) => (e.type === "item.completed" ? [e.itemId] : []))
    ).toEqual(started)
  })

  it("emits one lifecycle, keeps real arguments and replaces cumulative content without losing output", async () => {
    const rawInput = { command: ["npm", "test"] }
    const start = {
      ...tool,
      sessionUpdate: "tool_call",
      title: "Terminal",
      name: "Run",
      kind: "execute",
      rawInput,
    }
    const end = { ...tool, status: "failed", rawInput: {} }
    const events = await play({
      updates: [
        start,
        start,
        { ...tool, status: "in_progress" },
        { ...chunk, content: output("Testing") },
        { ...chunk, content: output(" 1\n") },
        { ...tool, content: [output("Testing 1\nFailed\n")] },
        end,
        end,
      ],
    })
    expect(events.map((e) => e.type)).toEqual([
      "turn.started",
      "item.started",
      "item.updated",
      "item.updated",
      "item.updated",
      "item.updated",
      "item.completed",
      "turn.completed",
    ])
    expect(events[1]).toMatchObject({
      itemId: "t",
      payload: {
        itemType: "command_execution",
        detail: "npm test",
        data: { toolName: "Run", rawInput },
      },
    })
    expect(events[4]).toMatchObject({
      itemId: "t",
      payload: { output: "Testing 1\n" },
    })
    expect(events[6]).toMatchObject({
      itemId: "t",
      payload: {
        status: "failed",
        data: { toolName: "Run", rawInput, rawOutput: "Testing 1\nFailed\n" },
      },
    })
    const legacy = events.map((event) =>
      canonicalToLegacy(providerRuntimeEventSchema.parse(event))
    )
    expect(legacy[1]).toMatchObject({
      event_type: "tool_call",
      payload: { tool_id: "t", tool_name: "Run", input: rawInput },
    })
    expect(legacy[4]).toMatchObject({
      event_type: "tool_call_delta",
      payload: { tool_id: "t", cumulative: true, output_delta: "Testing 1\n" },
    })
    expect(legacy[6]).toMatchObject({
      event_type: "tool_result",
      payload: {
        tool_id: "t",
        tool_name: "Run",
        input: rawInput,
        output: "Testing 1\nFailed\n",
        error: expect.any(String),
      },
    })
  })

  it("appends to an initial raw result and reports an error stop without exposing a native error body", async () => {
    const events = await play({
      updates: [
        { ...tool, rawOutput: { text: "initial" } },
        { ...chunk, content: output(" error") },
      ],
      stopReason: "error",
    })
    expect(events.at(-2)).toMatchObject({
      type: "item.completed",
      payload: {
        status: "failed",
        data: { rawOutput: { text: "initial error" } },
      },
    })
    expect(events.at(-1)).toMatchObject({
      type: "turn.completed",
      payload: { state: "failed" },
    })
  })

  it("retains diff chunks alongside raw output and honours explicit patch clears", async () => {
    const diff = { type: "diff", path: "a.txt", oldText: "a", newText: "b" }
    const events = await play({
      updates: [
        { ...tool, name: "edit", kind: "edit", rawInput: { path: "old" } },
        {
          ...tool,
          rawInput: { path: "a.txt" },
          locations: [{ path: "a.txt" }],
        },
        { ...chunk, content: diff },
        {
          ...tool,
          rawOutput: { ok: true },
          status: "completed",
          locations: null,
        },
      ],
    })
    const result = events.find((e) => e.type === "item.completed")
    expect(result).toMatchObject({
      itemId: "t",
      payload: {
        itemType: "file_change",
        data: {
          rawInput: { path: "a.txt" },
          rawOutput: { ok: true },
          content: [diff],
          diffs: [{ path: "a.txt" }],
        },
      },
    })
    expect(result).not.toHaveProperty("payload.data.locations")
  })

  it("finishes open items before turn settlement and scopes reused ids to a single turn", async () => {
    const events = await play(
      { updates: [{ ...tool, kind: "read" }], stopReason: "cancelled" },
      {
        updates: [
          { ...tool, kind: "execute" },
          { ...assistant, content: text("partial") },
        ],
        fail: true,
      },
      {
        updates: [
          { ...tool, kind: "fetch" },
          { ...assistant, content: text("fresh") },
        ],
      }
    )
    expect(
      events.filter((e) => e.type === "item.completed" && e.itemId === "t")
    ).toMatchObject([
      { payload: { status: "cancelled", data: { kind: "read" } } },
      { payload: { status: "failed", data: { kind: "execute" } } },
      { payload: { status: "completed", data: { kind: "fetch" } } },
    ])
    expect(
      events.filter((e) => e.type === "item.started" && e.itemId !== "t")
    ).toHaveLength(2)
    expect(
      events.filter((e) => e.type === "item.completed" && e.itemId !== "t")
    ).toHaveLength(2)
  })

  it("binds output only to explicitly referenced terminals, across split UTF-8 frames and partial failures", async () => {
    const terminal = (terminalId: string) => ({
      sessionUpdate: "terminal_update",
      terminalId,
    })
    const link = (toolCallId: string, terminalId: string) => ({
      ...tool,
      toolCallId,
      kind: "execute",
      content: [{ type: "terminal", terminalId }],
    })
    const bytes = (terminalId: string, value: Buffer) => ({
      sessionUpdate: "terminal_output_chunk",
      terminalId,
      data: value.toString("base64"),
    })
    const message = Buffer.from("Ångström failed\n", "utf8")
    const events = await play(
      {
        updates: [
          { ...terminal("left"), command: "npm test", cwd: "/repo" },
          link("one", "left"),
          link("two", "right"),
          bytes("left", message.subarray(0, 1)),
          bytes("other", Buffer.from("unrelated")),
          bytes("right", Buffer.from("old")),
          {
            ...terminal("right"),
            command: "pwd",
            output: { data: Buffer.from("/repo\n").toString("base64") },
          },
          { ...terminal("right"), exitStatus: { exitCode: 0 } },
          bytes("left", message.subarray(1)),
          {
            sessionUpdate: "terminal_output_chunk",
            terminalId: "left",
            data: "%invalid",
          },
          { ...terminal("left"), exitStatus: { exitCode: 2 } },
          { ...tool, toolCallId: "two", status: "completed" },
        ],
      },
      {
        updates: [
          link("one", "left"),
          { ...tool, toolCallId: "one", status: "completed" },
        ],
      }
    )
    expect(events.filter((e) => e.type === "item.completed")).toMatchObject([
      {
        itemId: "two",
        payload: {
          status: "completed",
          data: {
            rawInput: { command: "pwd" },
            rawOutput: { text: "/repo\n", exitCode: 0 },
          },
        },
      },
      {
        itemId: "one",
        payload: {
          status: "failed",
          data: {
            rawInput: { command: "npm test", cwd: "/repo" },
            rawOutput: { text: message.toString(), exitCode: 2 },
          },
        },
      },
      { itemId: "one", payload: { status: "completed" } },
    ])
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "item.updated",
        itemId: "one",
        payload: expect.objectContaining({ output: message.toString() }),
      })
    )
    const fresh = events.at(-2)
    expect(fresh).not.toHaveProperty("payload.data.rawOutput")
    expect(fresh).not.toHaveProperty("payload.data.rawInput")
    expect(JSON.stringify(events)).not.toContain("unrelated")
    const failed = events.find(
      (e) => e.type === "item.completed" && e.itemId === "one"
    )
    expect(
      canonicalToLegacy(providerRuntimeEventSchema.parse(failed))
    ).toMatchObject({
      event_type: "tool_result",
      payload: {
        tool_id: "one",
        status: "failed",
        error: expect.any(String),
        output: { text: message.toString(), exitCode: 2 },
      },
    })
  })
})
