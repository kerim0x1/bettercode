import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { openDatabase, type Db } from "../../persistence/db"
import { EventStore } from "../../persistence/eventStore"
import { runMigrations } from "../../persistence/migrations"
import { ThreadActivityProjectionQuery } from "../../persistence/projections"
import { ThreadService } from "../../services/threads"
import { legacyJournalEntry } from "../runtime/journalEntry"
import { ProviderRuntimeEventJournal } from "../runtime/ProviderRuntimeEventJournal"
import type { LegacyProviderEvent } from "../types"
import { readThreadActivityFullOutput } from "./full-output"
import { projectProviderEventToThreadActivity } from "./index"
import { boundThreadActivity } from "./output-bounds"

const databases: Array<{ db: Db; dir: string }> = []
afterEach(() => {
  for (const { db, dir } of databases.splice(0)) {
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bc0de-full-output-"))
  const db = openDatabase(path.join(dir, "test.sqlite"))
  runMigrations(db)
  databases.push({ db, dir })
  const events = new EventStore(db)
  const journal = new ProviderRuntimeEventJournal(events)
  const activities = new ThreadActivityProjectionQuery(db)
  /** Journal first, then project what was journaled, as ingestion does. */
  const ingest = (event: LegacyProviderEvent, sequence: number) => {
    const persisted = journal.persist(legacyJournalEntry(event), sequence)
    if (persisted.entry.shape !== "legacy") throw new Error("expected legacy")
    const activity = projectProviderEventToThreadActivity(
      persisted.entry.event,
      sequence
    )
    if (!activity) throw new Error("expected an activity")
    activities.upsert(activity)
    return activity
  }
  const messages = new ThreadService(db)
  const deps = { activities, events, messages }
  /** The turn's assistant message, with the tool calls it keeps. */
  const saveMessage = (turnId: string, toolCalls: unknown) => {
    const at = "2026-10-07T00:00:00.000Z"
    messages.save({
      thread_id: "thread-1",
      title: "Thread",
      project_name: "project",
      project_path: "/repo",
      created_at: at,
      updated_at: at,
      codex_thread_id: null,
      messages: [
        {
          message_id: `message-${turnId}`,
          turn_id: turnId,
          role: "assistant",
          content: "Done",
          created_at: at,
          extra: { toolCalls },
        },
      ],
    })
  }
  const forgetJournal = () =>
    db.prepare("DELETE FROM orchestration_events").run()
  return { db, deps, activities, ingest, saveMessage, forgetJournal }
}

function toolResult(output: unknown): LegacyProviderEvent {
  return {
    event_type: "tool_result",
    thread_id: "thread-1",
    payload: {
      turn_id: "turn-1",
      tool_id: "tool-1",
      tool_name: "exec_command",
      output,
    },
  }
}

describe("readThreadActivityFullOutput", () => {
  it("returns the whole output of a bounded tool activity from the journal", () => {
    const { deps, ingest } = setup()
    const output = `start\n${"0123456789abcdef\n".repeat(20_000)}end`
    const activity = ingest(toolResult(output), 5)
    expect(
      (activity.payload as { outputTruncated?: boolean }).outputTruncated
    ).toBe(true)

    expect(
      readThreadActivityFullOutput(deps, "thread-1", activity.activity_id)
    ).toEqual({
      status: "found",
      activityId: activity.activity_id,
      output,
      bytes: Buffer.byteLength(output, "utf8"),
      truncated: false,
    })
  })

  it("reads each retained output when a CLI reuses an id, including pre-upgrade rows", () => {
    const { deps, activities, ingest } = setup()
    const first = ingest(toolResult("first"), 1)
    const next = toolResult("second")
    const second = ingest(
      {
        ...next,
        payload: { ...next.payload, turn_id: "turn-2" },
      },
      2
    )
    expect(first.activity_id).not.toEqual(second.activity_id)
    const oldId = first.activity_id.replace(/::turn:turn-1$/, "")
    expect(oldId).not.toBe(first.activity_id)
    activities.upsert({ ...first, activity_id: oldId })

    const read = (id: string) =>
      readThreadActivityFullOutput(deps, "thread-1", id)
    expect(read(first.activity_id)).toMatchObject({
      status: "found",
      output: "first",
    })
    expect(read(second.activity_id)).toMatchObject({
      status: "found",
      output: "second",
    })
    expect(read(oldId)).toMatchObject({ status: "found", output: "first" })

    // A matching old id alone cannot authorize a different turn's output:
    // the row answers with its own, not with what the journal holds there.
    activities.upsert({
      ...first,
      activity_id: oldId,
      sequence: second.sequence,
    })
    expect(read(oldId)).toMatchObject({ status: "found", output: "first" })
  })

  it("says when the journal copy itself was bounded", () => {
    const { deps, ingest } = setup()
    // Over the journal's 1 MiB row limit: the journal keeps a cut copy.
    const output = "x".repeat(2 * 1024 * 1024)
    const activity = ingest(toolResult(output), 6)

    const result = readThreadActivityFullOutput(
      deps,
      "thread-1",
      activity.activity_id
    )

    expect(result.status).toBe("found")
    if (result.status !== "found") return
    expect(result.truncated).toBe(true)
    expect(typeof result.output).toBe("string")
    expect((result.output as string).length).toBeLessThan(output.length)
    expect(result.bytes).toBe((result.output as string).length)
  })

  it("does not reveal an activity through another thread's path", () => {
    const { deps, ingest } = setup()
    const activity = ingest(toolResult("x".repeat(200_000)), 7)

    expect(
      readThreadActivityFullOutput(deps, "thread-2", activity.activity_id)
    ).toEqual({ status: "not_found" })
  })

  it("reports output the journal no longer retains", () => {
    const { deps, ingest, forgetJournal } = setup()
    const activity = ingest(toolResult("x".repeat(200_000)), 8)
    forgetJournal()

    expect(
      readThreadActivityFullOutput(deps, "thread-1", activity.activity_id)
    ).toEqual({ status: "not_retained" })
  })

  describe("when the journal no longer has the event", () => {
    const read = (
      deps: Parameters<typeof readThreadActivityFullOutput>[0],
      id: string
    ) => readThreadActivityFullOutput(deps, "thread-1", id)

    /** A result whose long request leaves its output no room in the row. */
    function resultWithLongInput(
      output: string,
      turnId = "turn-1"
    ): LegacyProviderEvent {
      const event = toolResult(output)
      return {
        ...event,
        payload: {
          ...event.payload,
          turn_id: turnId,
          input: { patch: "p".repeat(40_000) },
        },
      }
    }

    it.each([12, null])(
      "returns a stored output that was never cut (sequence %s)",
      (sequence) => {
        const { deps, activities, forgetJournal } = setup()
        const output = `first line\n${"x".repeat(200_000)}\nlast line`
        // As rows were stored before they had a size limit. Clients get them
        // cut, with the offer to load the full output.
        const row = {
          ...projectProviderEventToThreadActivity(toolResult(output), 12, {
            boundToolOutput: false,
          })!,
          sequence,
        }
        activities.upsert(row)
        forgetJournal()
        expect(boundThreadActivity(row).payload).toMatchObject({
          outputTruncated: true,
        })

        expect(read(deps, row.activity_id)).toEqual({
          status: "found",
          activityId: row.activity_id,
          output,
          bytes: output.length,
          truncated: false,
        })
      }
    )

    it("says when the stored output was already cut by the journal", () => {
      const { deps, activities, ingest, forgetJournal } = setup()
      const activity = ingest(toolResult("kept"), 13)
      activities.upsert({
        ...activity,
        payload: { ...(activity.payload as object), payloadTruncated: true },
      })
      forgetJournal()

      expect(read(deps, activity.activity_id)).toMatchObject({
        status: "found",
        output: "kept",
        truncated: true,
      })
    })

    it("returns the whole copy the turn's message kept", () => {
      const { deps, ingest, saveMessage, forgetJournal } = setup()
      const output = `first line\n${"\u00e4".repeat(25_000)}\nlast line`
      const activity = ingest(resultWithLongInput(output), 14)
      expect(activity.payload).toMatchObject({ outputTruncated: true })
      saveMessage("turn-1", [
        { id: "tool-0", output: "other" },
        { id: "tool-1", output },
      ])
      forgetJournal()

      expect(read(deps, activity.activity_id)).toEqual({
        status: "found",
        activityId: activity.activity_id,
        output,
        bytes: Buffer.byteLength(output, "utf8"),
        truncated: false,
      })
    })

    it("does not pass a cut copy off as the full output", () => {
      const { deps, ingest, saveMessage, forgetJournal } = setup()
      // 64 KiB is also where a message cuts: its copy has the same size.
      const output = "x".repeat(64 * 1024)
      const notice = "\n[tool value truncated]"
      const activity = ingest(resultWithLongInput(output), 15)
      saveMessage("turn-1", [
        { id: "tool-1", output: output.slice(notice.length) + notice },
      ])
      forgetJournal()

      expect(read(deps, activity.activity_id)).toEqual({
        status: "not_retained",
      })
    })

    it("does not take the output of another turn that reused the tool id", () => {
      const { deps, ingest, saveMessage, forgetJournal } = setup()
      const output = `${"x".repeat(50_000)}\nlast line`
      const activity = ingest(resultWithLongInput(output), 16)
      saveMessage("turn-2", [{ id: "tool-1", output }])
      forgetJournal()

      expect(read(deps, activity.activity_id)).toEqual({
        status: "not_retained",
      })
    })
  })

  it("has no output for activities that are not tool calls", () => {
    const { deps, ingest } = setup()
    const activity = ingest(
      {
        event_type: "turn_completed",
        thread_id: "thread-1",
        payload: { turn_id: "turn-1", status: "completed" },
      },
      9
    )

    expect(
      readThreadActivityFullOutput(deps, "thread-1", activity.activity_id)
    ).toEqual({ status: "no_output" })
  })
})
