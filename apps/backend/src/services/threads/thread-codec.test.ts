import { threadSaveMessageSchema } from "@betterc0de/schema"
import { chatMessageResponseSchema } from "@betterc0de/schema/http-contracts"
import { describe, expect, it } from "vitest"
import { parseThreadSaveMessage } from "./parsers"
import { hydrateMessageRow, serializeMessage } from "./thread-codec"

describe("thread message codec", () => {
  it.each([
    ["completed", "completed"],
    ["interrupted", "interrupted"],
    ["cancelled", "cancelled"],
    ["failed", "failed"],
    ["timed_out", "failed"],
    ["canceled", "cancelled"],
  ])(
    "keeps a %s assistant outcome on read and when saving a fork",
    (status, turnStatus) => {
      const row = {
        message_id: "assistant-1",
        turn_id: "turn-1",
        role: "assistant",
        created_at: "2026-07-11T05:00:00.000Z",
      }
      const reply = chatMessageResponseSchema.parse(
        hydrateMessageRow({
          ...row,
          content_json: serializeMessage({
            ...row,
            content: "",
            extra: {
              status,
              reasoning: "Checked project",
              reasoningDurationMs: 3700,
            },
          }),
        })
      )
      expect(reply).toMatchObject({
        turnStatus,
        content: "",
        reasoning: "Checked project",
        reasoningDurationMs: 3700,
      })
      expect(reply).not.toHaveProperty("dispatchFailed")
      const fork = parseThreadSaveMessage(
        threadSaveMessageSchema.parse({ ...reply, id: "fork-1", turnId: null })
      )
      expect(fork.extra).not.toHaveProperty("status")
      expect(
        hydrateMessageRow({ ...fork, content_json: serializeMessage(fork) })
      ).toMatchObject({ turnStatus, id: "fork-1" })
    }
  )

  it("keeps who wrote a reply when saving a fork", () => {
    const noted = {
      providerKind: "codex",
      systemInstructionCharacters: 1200,
      transcriptTruncated: true,
      automatic: "restart",
    }
    const row = {
      message_id: "reply",
      turn_id: "turn-1",
      role: "assistant",
      created_at: "2026-07-11T05:00:00.000Z",
    }
    const reply = chatMessageResponseSchema.parse(
      hydrateMessageRow({
        ...row,
        content_json: serializeMessage({ ...row, content: "", extra: noted }),
      })
    )
    const fork = parseThreadSaveMessage(
      threadSaveMessageSchema.parse({ ...reply, id: "fork-1", turnId: null })
    )
    expect(
      hydrateMessageRow({ ...fork, content_json: serializeMessage(fork) })
    ).toMatchObject(noted)
  })

  it.each([
    { role: "assistant", status: "streaming" },
    { role: "assistant", status: undefined },
    { role: "user", status: "failed" },
  ])("omits an unrelated $role status $status", ({ role, status }) => {
    const reply = hydrateMessageRow({
      message_id: "message-1",
      role,
      content_json: JSON.stringify({ text: "example", extra: { status } }),
      created_at: "2026-07-11T05:00:00.000Z",
    })
    expect(reply).not.toHaveProperty("turnStatus")
    expect(
      parseThreadSaveMessage({ ...reply, turnStatus: status }).extra
    ).not.toHaveProperty("turnStatus")
  })

  it.each([
    "null",
    "false",
    "42",
    '"legacy text"',
    "[]",
    '{"text":42,"extra":null}',
    '{"text":false,"extra":[]}',
  ])(
    "keeps malformed persisted message envelopes readable: %s",
    (contentJson) => {
      expect(
        hydrateMessageRow({
          message_id: "malformed-1",
          role: "assistant",
          content_json: contentJson,
          created_at: "2026-07-11T05:00:00.000Z",
        })
      ).toEqual({
        id: "malformed-1",
        role: "assistant",
        content: "",
        createdAt: "2026-07-11T05:00:00.000Z",
      })
    }
  )

  it("preserves valid text when persisted extras are not an object", () => {
    expect(
      hydrateMessageRow({
        message_id: "text-1",
        role: "assistant",
        content_json: '{"text":"preserved","extra":"invalid"}',
        created_at: "2026-07-11T05:00:00.000Z",
      })
    ).toMatchObject({ content: "preserved" })
  })

  it("round-trips the assistant transcript truncation marker", () => {
    const contentJson = serializeMessage({
      message_id: "assistant-1",
      turn_id: "turn-1",
      role: "assistant",
      content: "bounded output",
      created_at: "2026-07-11T05:00:00.000Z",
      extra: { transcriptTruncated: true },
    })

    expect(
      hydrateMessageRow({
        message_id: "assistant-1",
        turn_id: "turn-1",
        role: "assistant",
        content_json: contentJson,
        created_at: "2026-07-11T05:00:00.000Z",
      })
    ).toEqual(
      expect.objectContaining({
        id: "assistant-1",
        content: "bounded output",
        transcriptTruncated: true,
      })
    )
  })

  it("hydrates durable dispatch lifecycle metadata for the renderer", () => {
    const contentJson = serializeMessage({
      message_id: "user-1",
      turn_id: null,
      role: "user",
      content: "possibly delivered",
      created_at: "2026-07-11T05:00:00.000Z",
      extra: {
        dispatchStatus: "uncertain",
        dispatchFailed: true,
        systemInstructionCharacters: 12_345,
      },
    })

    expect(
      hydrateMessageRow({
        message_id: "user-1",
        role: "user",
        content_json: contentJson,
        created_at: "2026-07-11T05:00:00.000Z",
      })
    ).toMatchObject({
      id: "user-1",
      dispatchStatus: "uncertain",
      dispatchFailed: true,
      systemInstructionCharacters: 12_345,
    })
  })
})
