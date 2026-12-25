import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Hono } from "hono"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AppState } from "../appState"
import { HttpError } from "../errors"
import { registerThreadRewindRoutes } from "../http/routes/thread-rewind"
import type { Db } from "../persistence/db"
import { withInertAppState } from "../testUtils/inert-app-state"
import type { revertThreadCheckpoint } from "./checkpoint-revert-saga"
import { ThreadService } from "./threads"
import type { ThreadSaveMessage } from "./threads/types"
import {
  changedFilesFromDiffs,
  checkpointTurnBeforeMessage,
  providerRewindAction,
  readRewindTurns,
  readThreadRewindAnchor,
} from "./thread-rewind"
import { openMigratedDatabase } from "../testUtils/migrated-db"

// The saga's own tests cover the files; here it only cuts the chat.
vi.mock("./checkpoint-revert-saga", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./checkpoint-revert-saga")>()),
  revertThreadCheckpoint: async (
    input: Parameters<typeof revertThreadCheckpoint>[0]
  ) => ({
    reverted: true,
    rolledBackTurns: 1,
    ...input.state.threads.truncateAfterTurnCount({
      thread_id: input.threadId,
      turn_count: input.turnCount,
      updated_at: input.updatedAt,
      stale_checkpoint_refs: [],
    }),
  }),
}))

function diffFor(...files: string[]): string {
  return files
    .map((file) =>
      [
        `diff --git a/${file} b/${file}`,
        `--- a/${file}`,
        `+++ b/${file}`,
        "@@ -1 +1 @@",
        "-old",
        "+new",
      ].join("\n")
    )
    .join("\n")
}

describe("checkpointTurnBeforeMessage", () => {
  const turns = [
    { turnIndex: 1, boundarySequence: 1 },
    { turnIndex: 2, boundarySequence: 3 },
    { turnIndex: 3, boundarySequence: 5 },
  ]

  it("returns the last turn that ended before the message", () => {
    // user 0, answer 1 (turn 1), user 2, answer 3 (turn 2), user 4, answer 5
    expect(checkpointTurnBeforeMessage(4, turns)).toBe(2)
    expect(checkpointTurnBeforeMessage(2, turns)).toBe(1)
  })

  it("goes back to the folder before the first turn for the first message", () => {
    expect(checkpointTurnBeforeMessage(0, turns)).toBe(0)
    expect(checkpointTurnBeforeMessage(0, [])).toBe(0)
  })

  it("ignores the order the rows arrive in", () => {
    expect(checkpointTurnBeforeMessage(4, [...turns].reverse())).toBe(2)
  })

  it("does not know the point when an earlier turn's end is unknown", () => {
    expect(
      checkpointTurnBeforeMessage(4, [
        { turnIndex: 1, boundarySequence: -1 },
        { turnIndex: 2, boundarySequence: 3 },
      ])
    ).toBeNull()
  })

  it("is not confused by an unknown turn after the message", () => {
    expect(
      checkpointTurnBeforeMessage(2, [
        { turnIndex: 1, boundarySequence: 1 },
        { turnIndex: 2, boundarySequence: 3 },
        { turnIndex: 3, boundarySequence: -1 },
      ])
    ).toBe(1)
  })
})

describe("changedFilesFromDiffs", () => {
  it("lists each file once across turns", () => {
    expect(
      changedFilesFromDiffs([diffFor("b.ts", "a.ts"), diffFor("a.ts", "c.ts")])
    ).toEqual({ files: ["a.ts", "b.ts", "c.ts"], truncated: false })
  })

  it("caps the list and says so", () => {
    expect(changedFilesFromDiffs([diffFor("a.ts", "b.ts", "c.ts")], 2)).toEqual(
      { files: ["a.ts", "b.ts"], truncated: true }
    )
  })

  it("reads nothing from an empty or missing diff", () => {
    expect(changedFilesFromDiffs(["", "   "])).toEqual({
      files: [],
      truncated: false,
    })
  })
})

describe("providerRewindAction", () => {
  it("leaves the session alone when no turn reached the agent", () => {
    expect(
      providerRewindAction({
        assistantTurns: 0,
        dispatchedTurns: 0,
        crossesSessionBoundary: false,
      })
    ).toEqual({ kind: "none" })
  })

  it("rolls back the answered turns", () => {
    expect(
      providerRewindAction({
        assistantTurns: 2,
        dispatchedTurns: 2,
        crossesSessionBoundary: false,
      })
    ).toEqual({ kind: "rollback", turns: 2 })
    // Providers without dispatch records still roll back what answered.
    expect(
      providerRewindAction({
        assistantTurns: 1,
        dispatchedTurns: 0,
        crossesSessionBoundary: false,
      })
    ).toEqual({ kind: "rollback", turns: 1 })
  })

  it("resets the session when the turn count is in doubt", () => {
    // A dispatched turn that never answered may still be in the session.
    expect(
      providerRewindAction({
        assistantTurns: 0,
        dispatchedTurns: 1,
        crossesSessionBoundary: false,
      })
    ).toEqual({ kind: "reset" })
    // A compaction or handoff started a new session inside the range.
    expect(
      providerRewindAction({
        assistantTurns: 3,
        dispatchedTurns: 3,
        crossesSessionBoundary: true,
      })
    ).toEqual({ kind: "reset" })
  })
})

describe("rewind reads and truncation", () => {
  let db: Db
  let threads: ThreadService
  let directory: string
  const createdAt = (second: number) =>
    `2026-10-20T10:00:${String(second).padStart(2, "0")}.000Z`

  function message(
    id: string,
    role: "user" | "assistant",
    second: number,
    overrides: Partial<ThreadSaveMessage> = {}
  ): ThreadSaveMessage {
    return {
      message_id: id,
      turn_id: null,
      role,
      content: id,
      created_at: createdAt(second),
      extra: {},
      ...overrides,
    }
  }

  function sequenceOf(messageId: string): number {
    return (
      db
        .prepare(
          "SELECT sequence FROM projection_messages WHERE message_id = ?"
        )
        .get(messageId) as { sequence: number }
    ).sequence
  }

  function messageIds(): string[] {
    return (
      db
        .prepare(
          `SELECT message_id FROM projection_messages
           WHERE thread_id = 'thread-1' ORDER BY sequence`
        )
        .all() as Array<{ message_id: string }>
    ).map((row) => row.message_id)
  }

  function insertTurn(turnIndex: number, boundaryMessageId: string): void {
    db.prepare(
      `INSERT INTO turn_diffs(
         thread_id, turn_index, diff_text, files_changed, created_at,
         boundary_message_id, boundary_sequence
       ) VALUES ('thread-1', ?, ?, 1, ?, ?, ?)`
    ).run(
      turnIndex,
      diffFor(`file-${turnIndex}.ts`),
      createdAt(turnIndex),
      boundaryMessageId,
      sequenceOf(boundaryMessageId)
    )
  }

  function rewindApi(autoSave = true) {
    const rollbackConversation = vi.fn(async () => true)
    const stopSession = vi.fn(async () => {})
    const rotateGeneration = vi.fn()
    const reconcileThread = vi.fn()
    const state = withInertAppState({
      db,
      threads,
      checkpointDiffs: {
        listCheckpointRefsByThread: () => [],
        latestTurnIndex: () => 4,
      },
      settings: { get: () => ({ auto_save_conversations: autoSave }) },
      providerHub: { rollbackConversation, stopSession },
      providerSessionBindings: {
        getLatestForThread: (threadId: string) => ({
          threadId,
          providerKind: "codex",
          providerInstanceId: "work",
        }),
        rotateGeneration,
      },
      checkpointTurnSlots: { reconcileThread },
    } as unknown as AppState)
    const api = new Hono()
    registerThreadRewindRoutes(api, state)
    const post = (messageId: string, overrides: Record<string, unknown> = {}) =>
      api.request(`/threads/thread-1/messages/${messageId}/rewind`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          anchor: "after-assistant",
          revertFiles: false,
          ...overrides,
        }),
      })
    return {
      state,
      post,
      rollbackConversation,
      stopSession,
      rotateGeneration,
      reconcileThread,
    }
  }

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "bc0de-rewind-"))
    db = openMigratedDatabase(path.join(directory, "test.sqlite"))
    threads = new ThreadService(db)
    threads.save({
      thread_id: "thread-1",
      title: "Thread",
      project_name: "project",
      project_path: "/repo",
      created_at: createdAt(0),
      updated_at: createdAt(10),
      codex_thread_id: null,
      messages: [
        message("user-1", "user", 1),
        message("answer-1", "assistant", 2, { turn_id: "turn-1" }),
        message("user-2", "user", 3),
        message("answer-2", "assistant", 4, { turn_id: "turn-2" }),
        message("compact-2", "assistant", 5, {
          extra: { compactedContext: true },
        }),
        message("user-3", "user", 6),
        message("answer-3", "assistant", 7, { turn_id: "turn-3" }),
      ],
    })
    insertTurn(1, "answer-1")
    insertTurn(2, "answer-2")
    insertTurn(3, "answer-3")
  })

  afterEach(() => {
    db.close()
    fs.rmSync(directory, { recursive: true, force: true })
  })

  it("keeps the selected answer and rolls back only later provider turns", async () => {
    const { post, rollbackConversation, reconcileThread } = rewindApi()
    for (const row of [
      message("command", "user", 8),
      message("command-output", "assistant", 9),
      message("user-4", "user", 10),
      message("answer-4", "assistant", 11, { turn_id: "turn-4" }),
      message("answer-4-part-2", "assistant", 12, { turn_id: "turn-4" }),
    ]) {
      threads.upsertMessage({ thread_id: "thread-1", message: row })
    }
    insertTurn(4, "answer-4-part-2")
    const response = await post("answer-3", {
      expectedLastMessageId: "answer-4-part-2",
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      rewound: true,
      revertedFiles: false,
      deletedMessages: 5,
      rolledBackTurns: 1,
      providerSession: "rolled_back",
    })
    expect(rollbackConversation).toHaveBeenCalledWith(
      "codex",
      "thread-1",
      1,
      "work",
      expect.anything()
    )
    expect(reconcileThread).toHaveBeenCalledWith("thread-1")
    expect(readThreadRewindAnchor(db, "thread-1", "answer-3")).toMatchObject({
      removedMessages: 1,
    })
    expect(readRewindTurns(db, "thread-1").map((row) => row.turnIndex)).toEqual(
      [1, 2, 3]
    )
  })

  it("resets the provider when the cut splits a turn", async () => {
    const { post, rollbackConversation, rotateGeneration } = rewindApi()
    threads.upsertMessage({
      thread_id: "thread-1",
      message: message("part-2", "assistant", 8, { turn_id: "turn-3" }),
    })
    const response = await post("answer-3")
    expect(await response.json()).toMatchObject({
      rewound: true,
      deletedMessages: 1,
      providerSession: "reset",
    })
    expect(rollbackConversation).not.toHaveBeenCalled()
    expect(rotateGeneration).toHaveBeenCalledWith("thread-1", "work")
  })

  it("preserves messages saved while a provider rollback was pending", async () => {
    const { post, rollbackConversation, rotateGeneration } = rewindApi()
    rollbackConversation.mockImplementationOnce(async () => {
      threads.upsertMessage({
        thread_id: "thread-1",
        message: message("command-output", "assistant", 8),
      })
      return true
    })
    const response = await post("compact-2", {
      expectedLastMessageId: "answer-3",
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: "rewind_chat_changed" })
    expect(rotateGeneration).toHaveBeenCalledWith("thread-1", "work")
    expect(readThreadRewindAnchor(db, "thread-1", "answer-3")).toMatchObject({
      removedMessages: 2,
    })
  })

  it("leaves the provider alone if only local command results follow", async () => {
    const { post, rollbackConversation, stopSession } = rewindApi()
    expect(await (await post("answer-3")).json()).toMatchObject({
      rewound: false,
      deletedMessages: 0,
    })
    for (const second of [8, 9]) {
      threads.upsertMessage({
        thread_id: "thread-1",
        message: message(`output-${second}`, "assistant", second),
      })
    }
    const response = await post("answer-3")
    expect(await response.json()).toMatchObject({
      rewound: true,
      deletedMessages: 2,
      providerSession: "unchanged",
    })
    expect(rollbackConversation).not.toHaveBeenCalled()
    expect(stopSession).not.toHaveBeenCalled()
  })

  it("leaves all messages in place if the session cannot forget them", async () => {
    const { post, stopSession } = rewindApi()
    stopSession.mockRejectedValueOnce(new HttpError(409, "Session is busy."))
    const response = await post("answer-1")
    expect(response.status).toBe(409)
    expect(readThreadRewindAnchor(db, "thread-1", "answer-1")).toMatchObject({
      removedMessages: 6,
    })
  })

  it("refuses stale, missing, active and invalid requests before changing the session", async () => {
    const { post, state, rollbackConversation, stopSession } = rewindApi()
    expect((await post("missing")).status).toBe(404)
    expect((await post("user-1")).status).toBe(400)
    expect((await post("answer-1", { revertFiles: true })).status).toBe(400)
    expect((await post("answer-1", { anchor: "unknown" })).status).toBe(400)
    expect((await post("answer-1", { anchor: undefined })).status).toBe(400)
    const stale = await post("answer-1", { expectedLastMessageId: "answer-2" })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ code: "rewind_chat_changed" })
    vi.spyOn(
      state.threadTurnCoordinator,
      "withMaintenance"
    ).mockRejectedValueOnce(new HttpError(409, "Turn active.", "turn_active"))
    expect((await post("answer-1")).status).toBe(409)
    expect(rollbackConversation).not.toHaveBeenCalled()
    expect(stopSession).not.toHaveBeenCalled()
    expect(readRewindTurns(db, "thread-1")).toHaveLength(3)
  })

  it("retains the inclusive user boundary for edit and resend", async () => {
    const { post } = rewindApi()
    const response = await post("user-3", { anchor: undefined })
    expect(await response.json()).toMatchObject({
      rewound: true,
      deletedMessages: 2,
      rolledBackTurns: 1,
    })
    expect(readThreadRewindAnchor(db, "thread-1", "user-3")).toBeNull()
  })

  it("resets an unsaved session without requiring a stored answer", async () => {
    const { post, rotateGeneration } = rewindApi(false)
    const response = await post("unsaved")
    expect(await response.json()).toMatchObject({
      rewound: true,
      revertedFiles: false,
      deletedMessages: 0,
      providerSession: "reset",
    })
    expect(rotateGeneration).toHaveBeenCalledWith("thread-1", "work")
  })

  it("describes the range from the edited message on", () => {
    const anchor = readThreadRewindAnchor(db, "thread-1", "user-2")
    expect(anchor).toMatchObject({
      role: "user",
      sequence: sequenceOf("user-2"),
      removedMessages: 5,
      assistantTurns: 2,
      dispatchedTurns: 0,
      crossesSessionBoundary: true,
    })
    expect(readThreadRewindAnchor(db, "thread-1", "user-3")).toMatchObject({
      removedMessages: 2,
      assistantTurns: 1,
      crossesSessionBoundary: false,
    })
    expect(readThreadRewindAnchor(db, "thread-1", "missing")).toBeNull()
  })

  it("finds the checkpoint before the edited message", () => {
    const turns = readRewindTurns(db, "thread-1")
    expect(turns.map((turn) => turn.turnIndex)).toEqual([1, 2, 3])
    expect(checkpointTurnBeforeMessage(sequenceOf("user-2"), turns)).toBe(1)
    expect(checkpointTurnBeforeMessage(sequenceOf("user-1"), turns)).toBe(0)
  })

  it("removes the edited message and everything after it", () => {
    const result = threads.truncateFromMessage({
      thread_id: "thread-1",
      message_id: "user-2",
      updated_at: createdAt(20),
    })
    expect(result.deletedMessages).toBe(5)
    expect(messageIds()).toEqual(["user-1", "answer-1"])
    // Only the checkpoint of the kept turn is left.
    expect(
      readRewindTurns(db, "thread-1").map((turn) => turn.turnIndex)
    ).toEqual([1])
  })

  it.each([
    {
      name: "a message sent into a running turn",
      added: [
        message("request-4", "user", 8),
        message("steer-4", "user", 9),
        message("answer-4", "assistant", 10, { turn_id: "turn-4" }),
      ],
      checkpoint: "answer-4",
      edited: "steer-4",
    },
    {
      name: "a message after a turn without a checkpoint",
      added: [
        message("request-4", "user", 8),
        message("answer-4", "assistant", 9, { turn_id: "turn-4" }),
        message("request-5", "user", 10),
        message("answer-5", "assistant", 11, { turn_id: "turn-5" }),
      ],
      checkpoint: "answer-5",
      edited: "request-5",
    },
  ])(
    "does not delete earlier messages with the files of $name",
    async ({ added, checkpoint, edited }) => {
      for (const row of added) {
        threads.upsertMessage({ thread_id: "thread-1", message: row })
      }
      insertTurn(4, checkpoint)
      const before = messageIds()
      const { post, rollbackConversation, stopSession } = rewindApi()

      const response = await post(edited, {
        anchor: undefined,
        revertFiles: true,
      })

      expect(messageIds()).toEqual(before)
      expect(await response.json()).toMatchObject({
        rewound: false,
        revertedFiles: false,
        deletedMessages: 0,
        reason: "There is no checkpoint for this point in the chat.",
      })
      expect(rollbackConversation).not.toHaveBeenCalled()
      expect(stopSession).not.toHaveBeenCalled()

      // Without the files only the edited message and what follows goes.
      await post(edited, { anchor: undefined })
      expect(messageIds()).toEqual(before.slice(0, before.indexOf(edited)))
    }
  )

  it("still reverts the files of the turn that a message started", async () => {
    const { post } = rewindApi()
    const response = await post("user-2", {
      anchor: undefined,
      revertFiles: true,
    })
    expect(await response.json()).toMatchObject({
      rewound: true,
      revertedFiles: true,
      deletedMessages: 5,
    })
    expect(messageIds()).toEqual(["user-1", "answer-1"])
  })

  it("can remove the whole chat from its first message", () => {
    expect(
      threads.truncateFromMessage({
        thread_id: "thread-1",
        message_id: "user-1",
        updated_at: createdAt(20),
      }).deletedMessages
    ).toBe(7)
    expect(readRewindTurns(db, "thread-1")).toEqual([])
  })
})
