import { EventEmitter } from "node:events"
import { afterEach, describe, expect, it, vi } from "vitest"
import type {
  ThreadMessageUpsertRequest,
  ThreadSaveMessage,
} from "../../services/threads/types"
import {
  ProviderRuntimeIngestion,
  providerAssistantMessageId,
  type ProviderRuntimeIngestionOptions,
} from "./ProviderRuntimeIngestion"

const ingestions: ProviderRuntimeIngestion[] = []
afterEach(() => {
  for (const ingestion of ingestions.splice(0)) ingestion.stop()
  vi.useRealTimers()
})

/** Rows as ThreadService keeps them: JSON, and never an older snapshot. */
function transcriptStore() {
  const rows = new Map<string, string>()
  const read = (messageId: string): ThreadSaveMessage | null => {
    const row = rows.get(messageId)
    return row ? (JSON.parse(row) as ThreadSaveMessage) : null
  }
  const write = ({ message }: ThreadMessageUpsertRequest) => {
    const stored = Number(
      read(message.message_id)?.extra.providerRuntimeSequence ?? -1
    )
    if (stored >= Number(message.extra.providerRuntimeSequence)) return
    rows.set(message.message_id, JSON.stringify(message))
  }
  return {
    rows,
    write,
    getMessage: vi.fn((_threadId: string, messageId: string) =>
      read(messageId)
    ),
    upsertMessage: vi.fn(write),
    reply: (thread: string) =>
      read(providerAssistantMessageId(thread, `turn-${thread}`)),
  }
}

function fixture(options: Partial<ProviderRuntimeIngestionOptions> = {}) {
  const store = transcriptStore()
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  let journalSequence = 0
  const ingestion = new ProviderRuntimeIngestion({
    eventBus: new EventEmitter(),
    sequenceStart: 0,
    activityStore: { upsert: vi.fn() },
    transcriptStore: store,
    broadcaster: { broadcast: vi.fn(), clientCount: () => 1 },
    logger,
    eventJournal: {
      persist: (entry) =>
        // Streamed text is not journaled when transcripts are stored.
        ({ sequence: ++journalSequence, entry }),
    },
    ...options,
  })
  ingestions.push(ingestion)
  let at = 1_000_000
  const emit = (
    thread: string,
    type: string,
    payload: Record<string, unknown> = {}
  ) =>
    ingestion.ingest({
      event_type: type,
      thread_id: thread,
      payload: { turn_id: `turn-${thread}`, at: (at += 100), ...payload },
    })
  const memory = () =>
    ingestion as unknown as {
      bufferedAssistantTranscriptBytes: number
      bufferedAssistantTranscripts: Map<string, unknown>
    }
  return { ingestion, store, logger, emit, memory }
}

describe("assistant replies under memory pressure", () => {
  it("keeps the whole reply of a turn that the memory limit moved out", () => {
    const f = fixture({ bufferedAssistantTranscriptsMaxBytes: 30 })
    f.emit("a", "turn_started")
    f.emit("b", "turn_started")
    f.emit("a", "content_delta", { delta: "The first half of A, " })
    f.emit("b", "content_delta", { delta: "The first half of B, " })
    f.emit("a", "content_delta", { delta: "the second half of A." })
    f.emit("b", "content_delta", { delta: "the second half of B." })
    f.emit("a", "turn_completed")
    f.emit("b", "turn_completed")

    expect(f.store.reply("a")).toMatchObject({
      content: "The first half of A, the second half of A.",
      extra: { status: "completed" },
    })
    expect(f.store.reply("b")).toMatchObject({
      content: "The first half of B, the second half of B.",
      extra: { status: "completed" },
    })
  })

  it("releases a finished reply again after a late tool result", () => {
    const f = fixture()
    f.emit("a", "turn_started")
    f.emit("a", "tool_call", {
      tool_id: "tool",
      tool_name: "Bash",
      input: { command: "npm test" },
    })
    f.emit("a", "content_delta", { delta: "Tests run in the background." })
    f.emit("a", "turn_completed")
    f.emit("a", "tool_result", { tool_id: "tool", output: "all passed" })

    expect(f.store.reply("a")).toMatchObject({
      content: "Tests run in the background.",
      extra: {
        status: "completed",
        toolCalls: [{ state: "output-available", output: "all passed" }],
      },
    })
    expect(f.memory().bufferedAssistantTranscripts.size).toBe(0)
    expect(f.memory().bufferedAssistantTranscriptBytes).toBe(0)
  })

  it("stores the same replies with a tiny memory limit as without one", () => {
    const run = (bufferedAssistantTranscriptsMaxBytes: number) => {
      vi.useFakeTimers({ now: 1_700_000_000_000 })
      const f = fixture({ bufferedAssistantTranscriptsMaxBytes })
      const threads = ["a", "b", "c"]
      const all = (type: string, payload: Record<string, unknown> = {}) => {
        for (const thread of threads) {
          f.emit(thread, type, payload)
          vi.advanceTimersByTime(40)
          expect(
            f.memory().bufferedAssistantTranscriptBytes
          ).toBeLessThanOrEqual(bufferedAssistantTranscriptsMaxBytes)
        }
      }
      all("turn_started", { model: "model-a" })
      all("reasoning_delta", { delta: "Read the con" })
      all("reasoning_delta", { delta: "fig first." })
      all("content_delta", { delta: "Looking \ud83d", itemId: "one" })
      all("content_delta", { delta: "\ude00 at it.", itemId: "one" })
      all("item.completed", { itemType: "agent_message", itemId: "one" })
      all("tool_call", {
        tool_id: "tool",
        tool_name: "Bash",
        input: { command: "cat big.json" },
      })
      all("reasoning_delta", { delta: "  " })
      all("reasoning_delta", { delta: "Now the output." })
      all("tool_result", {
        tool_id: "tool",
        output: '{"a":"\\"}\n'.repeat(9000),
      })
      all("content_delta", { delta: "Two ", itemId: "two" })
      all("content_delta", { delta: "parts.", itemId: "two" })
      all("turn_completed", { usage: { output_tokens: 7 } })
      const replies = threads.map((thread) => f.store.reply(thread))
      f.ingestion.stop()
      vi.useRealTimers()
      return { replies, reads: f.store.getMessage.mock.calls.length }
    }

    const roomy = run(32 * 1024 * 1024)
    const tight = run(60)
    expect(tight.reads).toBeGreaterThan(roomy.reads)
    expect(tight.replies).toEqual(roomy.replies)
    expect(roomy.replies[0]).toMatchObject({
      content: "Looking \ud83d\ude00 at it.\n\nTwo parts.",
      extra: {
        reasoning: "Read the config first.\n\n  Now the output.",
        status: "completed",
        toolCalls: [{ assistantTextOffset: 17 }],
      },
    })
  })

  it("counts exactly the serialized size of the tool calls it holds", () => {
    // Small enough that the oldest calls are dropped along the way.
    const assistantTranscriptMaxBytes = 24_000
    const f = fixture({ assistantTranscriptMaxBytes })
    const sizes: number[] = []
    const emit = (type: string, payload: Record<string, unknown> = {}) => {
      f.emit("a", type, payload)
      const [transcript] = f.memory().bufferedAssistantTranscripts.values()
      const { toolCalls, toolCallsBytes } = transcript as {
        toolCalls: unknown[]
        toolCallsBytes: number
      }
      expect(toolCallsBytes).toBe(
        toolCalls.length === 0
          ? 0
          : Buffer.byteLength(JSON.stringify(toolCalls), "utf8")
      )
      sizes.push(toolCalls.length)
    }
    f.emit("a", "turn_started")
    for (let index = 0; index < 140; index += 1) {
      const tool = { tool_id: `tool-${index}`, tool_name: "Bash" }
      emit("tool_call", { ...tool, input: { command: `echo "${index}"` } })
      emit("tool_call_delta", { ...tool, output_delta: "one\n" })
      emit("tool_call_delta", { ...tool, output_delta: "zwei \u00fc\n" })
      // Every seventh call stays open, some finish twice.
      if (index % 7 === 0) continue
      emit("tool_result", {
        ...tool,
        output: '{"a":"\ud83d\ude00\\"}\n'.repeat(index % 40),
      })
      if (index % 5 === 0) emit("tool_result", { ...tool, output: "again" })
    }
    // Calls were added, and old ones were dropped by the size limit.
    expect(Math.max(...sizes)).toBeGreaterThan(20)
    expect(sizes.at(-1)).toBeLessThan(140)
    f.emit("a", "turn_interrupted")
    expect(f.store.reply("a")?.extra.toolCalls).toContainEqual(
      expect.objectContaining({ outcomeUnknown: true })
    )
    expect(f.memory().bufferedAssistantTranscriptBytes).toBe(0)
  })

  it("reads a moved-out reply back once for a burst of text", () => {
    vi.useFakeTimers()
    const f = fixture({ bufferedAssistantTranscriptsMaxBytes: 30 })
    f.emit("a", "turn_started")
    f.emit("a", "content_delta", { delta: "x".repeat(40) })
    f.store.getMessage.mockClear()
    f.store.upsertMessage.mockClear()
    for (let index = 0; index < 20; index += 1)
      f.emit("a", "content_delta", { delta: "y" })
    expect(f.store.getMessage).not.toHaveBeenCalled()

    vi.advanceTimersByTime(250)
    expect(f.store.getMessage).toHaveBeenCalledTimes(1)
    expect(f.store.reply("a")?.content).toBe("x".repeat(40) + "y".repeat(20))
  })

  it.each(["stop", "session.exited"])(
    "saves text that waits for a moved-out reply on %s",
    (end) => {
      vi.useFakeTimers()
      const f = fixture({ bufferedAssistantTranscriptsMaxBytes: 10 })
      f.emit("a", "turn_started")
      f.emit("a", "content_delta", { delta: "The beginning" })
      f.emit("a", "content_delta", { delta: " and the end" })
      if (end === "stop") f.ingestion.stop()
      else f.emit("a", end)
      expect(f.store.reply("a")?.content).toBe("The beginning and the end")
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it("keeps waiting text until the stored reply can be read again", () => {
    vi.useFakeTimers()
    const fatal = vi.fn()
    const f = fixture({
      bufferedAssistantTranscriptsMaxBytes: 10,
      onFatalDurabilityFailure: fatal,
    })
    f.emit("a", "turn_started")
    f.emit("a", "content_delta", { delta: "The beginning" })
    f.store.getMessage.mockImplementationOnce(() => {
      throw new Error("database busy")
    })
    f.emit("a", "content_delta", { delta: " and" })
    vi.advanceTimersByTime(250)
    f.emit("a", "content_delta", { delta: " the end" })
    vi.advanceTimersByTime(250)
    f.emit("a", "turn_completed")

    expect(f.store.reply("a")).toMatchObject({
      content: "The beginning and the end",
      extra: { status: "completed" },
    })
    expect(fatal).not.toHaveBeenCalled()
  })

  it("continues a reply whose beginning is still in the recovery spool", () => {
    vi.useFakeTimers()
    const spool: ThreadMessageUpsertRequest[] = []
    const f = fixture({
      bufferedAssistantTranscriptsMaxBytes: 10,
      transcriptRecoveryStore: {
        enqueue: (request) => {
          spool.push(structuredClone(request))
          return true
        },
        replay: () => {
          for (const request of spool.splice(0)) f.store.write(request)
        },
      },
    })
    f.emit("a", "turn_started")
    f.store.upsertMessage.mockImplementationOnce(() => {
      throw new Error("database busy")
    })
    f.emit("a", "content_delta", { delta: "The beginning" })
    expect(spool).toHaveLength(1)
    f.emit("a", "content_delta", { delta: " and the end" })
    f.emit("a", "turn_completed")

    expect(f.store.reply("a")).toMatchObject({
      content: "The beginning and the end",
      extra: { status: "completed" },
    })
  })

  it("reports text it had to drop and never shows the reply as complete", () => {
    vi.useFakeTimers()
    const fatal = vi.fn()
    const f = fixture({
      bufferedAssistantTranscriptsMaxBytes: 10,
      onFatalDurabilityFailure: fatal,
    })
    f.emit("a", "turn_started")
    f.emit("a", "content_delta", { delta: "The beginning" })
    const readable = f.store.getMessage.getMockImplementation()!
    f.store.getMessage.mockImplementation(() => {
      throw new Error("database unavailable")
    })
    f.emit("a", "content_delta", { delta: " and the end" })
    vi.advanceTimersByTime(60_000)
    expect(fatal).toHaveBeenCalledTimes(1)

    f.store.getMessage.mockImplementation(readable)
    f.emit("a", "turn_completed")
    expect(f.store.reply("a")).toMatchObject({
      content: "The beginning",
      extra: { status: "completed", transcriptTruncated: true },
    })
  })

  it("does not store the rest of a reply whose chat was deleted", () => {
    vi.useFakeTimers()
    const fatal = vi.fn()
    const f = fixture({
      bufferedAssistantTranscriptsMaxBytes: 10,
      onFatalDurabilityFailure: fatal,
    })
    f.emit("a", "turn_started")
    f.emit("a", "content_delta", { delta: "The beginning" })
    f.store.rows.clear()
    f.emit("a", "content_delta", { delta: " and the end" })
    vi.advanceTimersByTime(60_000)

    expect(f.store.rows.size).toBe(0)
    expect(fatal).not.toHaveBeenCalled()
    expect(f.memory().bufferedAssistantTranscriptBytes).toBe(0)
  })
})
