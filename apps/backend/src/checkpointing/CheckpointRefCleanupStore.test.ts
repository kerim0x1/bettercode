import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { EventEmitter } from "node:events"
import { checkpointRefForThreadTurn } from "@betterc0de/schema"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { openDatabase, type Db } from "../persistence/db"
import { runMigrations } from "../persistence/migrations"
import { CheckpointReactor } from "./CheckpointReactor"
import { CheckpointRefCleanupStore } from "./CheckpointRefCleanupStore"

describe("CheckpointRefCleanupStore", () => {
  let dir: string
  let db: Db
  let store: CheckpointRefCleanupStore

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bc0de-ref-store-"))
    db = openDatabase(path.join(dir, "test.sqlite"))
    runMigrations(db)
    store = new CheckpointRefCleanupStore(db)
  })

  afterEach(() => {
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it("completes a batch of refs in one statement set and ignores unknown refs", () => {
    store.enqueue({
      threadId: "thread-1",
      cwd: "/repo",
      checkpointRefs: ["refs/a", "refs/b", "refs/c"],
    })
    store.enqueue({
      threadId: "thread-2",
      cwd: "/other",
      checkpointRefs: ["refs/a"],
    })

    store.complete("/repo", ["refs/a", "refs/b", "refs/missing", "refs/a"])

    expect(
      store
        .list()
        .map((entry) => `${entry.cwd} ${entry.checkpointRef}`)
        .sort()
    ).toEqual(["/other refs/a", "/repo refs/c"])
  })

  it.each(["/repo", "/worktree"])(
    "saves the files again when an undone chat starts over in %s",
    async (cwd) => {
      const threadId = "thread-1"
      const checkpointRef = checkpointRefForThreadTurn(threadId, 0)
      const now = "2026-07-23T00:00:00.000Z"
      db.prepare(
        `INSERT INTO projection_threads(thread_id, project_id, status, created_at, updated_at)
         VALUES (?, 'project-1', 'active', ?, ?)`
      ).run(threadId, now, now)
      const captureCheckpoint = vi.fn(async () => undefined)
      const reactor = new CheckpointReactor({
        eventBus: new EventEmitter(),
        threads: { getThreadProjectPath: () => null },
        logger: { warn: vi.fn(), error: vi.fn() },
        cleanupJournal: store,
        captureCheckpoint,
        diffCheckpoints: async () => ({ diff: "" }),
        isGitRepo: async () => true,
        // Undoing the first turn makes its slot free again.
        allocateTurnSlot: () => ({ slot: 0, turnCount: 1 }),
        emitEvent: vi.fn(),
      })
      const event = (event_type: string, turnId: string, cwd: string) => ({
        event_type,
        thread_id: threadId,
        payload: { dispatchTurnId: turnId, cwd },
      })
      await reactor.prepareTurn(event("turn_started", "undone", "/repo"))
      await reactor.finalizeTurn(event("turn_completed", "undone", "/repo"))
      captureCheckpoint.mockClear()

      await reactor.prepareTurn(event("turn_started", "again", cwd))

      expect(captureCheckpoint).toHaveBeenCalledExactlyOnceWith({
        cwd,
        checkpointRef,
      })
      expect(store.getBaseline(threadId)).toMatchObject({ cwd, checkpointRef })
    }
  )

  it("complete acknowledges whatever the current generation is", () => {
    const [first] = store.enqueue({
      threadId: "thread-1",
      cwd: "/repo",
      checkpointRefs: ["refs/a"],
    })
    const [replacement] = store.enqueue({
      threadId: "thread-1",
      cwd: "/repo",
      checkpointRefs: ["refs/a"],
    })
    expect(replacement.intentId).not.toBe(first.intentId)

    // A worker holding the stale intent cannot acknowledge the replacement…
    expect(store.completeIntent(first)).toBe(false)
    expect(store.get("/repo", "refs/a")?.intentId).toBe(replacement.intentId)
    // …while the generation-agnostic helper acknowledges the live one.
    store.complete("/repo", ["refs/a"])
    expect(store.get("/repo", "refs/a")).toBeNull()
  })

  it("serves both listBatch eligibility shapes from prepared statements", () => {
    store.enqueue({
      threadId: "thread-1",
      cwd: "/repo",
      checkpointRefs: ["refs/fresh"],
    })
    store.recordFailure("/repo", "refs/fresh", new Error("transient"))
    store.enqueue({
      threadId: "thread-1",
      cwd: "/repo",
      checkpointRefs: ["refs/untouched"],
    })
    const createdBefore = "2999-01-01T00:00:00.000Z"

    expect(
      store
        .listBatch({ includeFresh: true, createdBefore })
        .map((entry) => entry.checkpointRef)
        .sort()
    ).toEqual(["refs/fresh", "refs/untouched"])
    expect(
      store
        .listBatch({ includeFresh: false, createdBefore })
        .map((entry) => entry.checkpointRef)
    ).toEqual(["refs/fresh"])
  })
})
