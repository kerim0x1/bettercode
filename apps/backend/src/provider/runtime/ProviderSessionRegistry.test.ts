import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { openDatabase, type Db } from "../../persistence/db"
import { runMigrations } from "../../persistence/migrations"
import { ProviderHub } from "./ProviderHub"
import { ProviderSessionBindingStore } from "./ProviderSessionBindingStore"

describe("ProviderSessionRegistry shutdown", () => {
  let directory: string
  let db: Db

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "bc0de-registry-"))
    db = openDatabase(path.join(directory, "test.sqlite"))
    runMigrations(db)
  })

  afterEach(() => {
    db.close()
    fs.rmSync(directory, { recursive: true, force: true })
  })

  it("leaves sessions that had already stopped as they were, so the last used one stays the latest", async () => {
    const bindings = new ProviderSessionBindingStore(db)
    const store = (
      providerKind: "codex" | "claude",
      status: "stopped" | "ready",
      createdAt: string,
      updatedAt: string
    ) => {
      bindings.upsert({
        threadId: "thread-1",
        providerKind,
        providerInstanceId: providerKind,
        providerThreadId: `${providerKind}-session`,
        status,
      })
      db.prepare(
        `UPDATE provider_session_bindings SET created_at = ?, updated_at = ?
         WHERE provider_instance_id = ?`
      ).run(createdAt, updatedAt, providerKind)
    }
    // The chat started on Codex, tried Claude and went back to Codex.
    const claudeStoppedAt = "2026-10-20T11:30:00.000Z"
    store(
      "codex",
      "ready",
      "2026-10-20T10:00:00.000Z",
      "2026-10-20T12:00:00.000Z"
    )
    store("claude", "stopped", "2026-10-20T11:00:00.000Z", claudeStoppedAt)

    await new ProviderHub({ instances: [] }).stopAll(bindings)

    expect(bindings.get("thread-1", "claude")?.updatedAt).toBe(claudeStoppedAt)
    expect(bindings.getLatestForThread("thread-1")).toMatchObject({
      providerKind: "codex",
      status: "stopped",
    })
  })
})
