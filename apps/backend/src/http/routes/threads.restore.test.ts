import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { checkpointRefForThreadTurn } from "@betterc0de/schema"
import type { ThreadFileRestoreResult } from "@betterc0de/schema/http-contracts"
import { Hono } from "hono"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AppState } from "../../appState"
import { CheckpointTurnSlotStore } from "../../checkpointing/CheckpointTurnSlotStore"
import { openDatabase } from "../../persistence/db"
import { runMigrations } from "../../persistence/migrations"
import { CheckpointDiffProjectionQuery } from "../../persistence/projections"
import { AgentPermissionPolicy } from "../../provider/agent-permission-policy"
import { ThreadTurnCoordinator } from "../../provider/threadTurnCoordinator"
import { CheckpointRevertOperationStore } from "../../services/checkpoint-revert-operations"
import {
  captureCheckpoint,
  hasCheckpointRef,
  undoCheckpointRestore,
} from "../../services/git"
import { readThreadRewindPlan } from "../../services/thread-rewind"
import { ThreadService } from "../../services/threads"
import { withInertAppState } from "../../testUtils/inert-app-state"
import { registerThreadsRoutes } from "./threads"

const threadId = "thread-1"
const point = {
  turnCount: 2,
  checkpointRef: checkpointRefForThreadTurn(threadId, 3),
}
const target = { ...point, messageId: "answer-2" }
const newerRef = checkpointRefForThreadTurn(threadId, 5)
const createdAt = "2026-01-01T00:00:00.000Z"
const base = "/threads/thread-1"

function fixture() {
  const cwd = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "bc-thread-restore-"))
  )
  execFileSync("git", ["init", "--quiet"], { cwd, windowsHide: true })
  const db = openDatabase(":memory:")
  runMigrations(db)
  const threads = new ThreadService(db)
  threads.save({
    thread_id: threadId,
    title: "Test",
    project_name: "test",
    project_path: cwd,
    codex_thread_id: null,
    created_at: createdAt,
    updated_at: createdAt,
    messages: ["user-2", "partial-2", "answer-2", "user-3", "answer-3"].map(
      (id, index) => ({
        message_id: id,
        turn_id: id.startsWith("user") ? null : "native-" + id.at(-1),
        role: id.startsWith("user") ? "user" : "assistant",
        content: id,
        created_at: new Date(Date.parse(createdAt) + index).toISOString(),
        extra: {},
      })
    ),
  })
  const checkpointDiffs = new CheckpointDiffProjectionQuery(db)
  for (const turn of [2, 3]) {
    checkpointDiffs.recordRuntimeEvent({
      event_type: "turn.diff.updated",
      thread_id: threadId,
      payload: {
        source: "checkpoint_reactor",
        turn_index: turn,
        turn_id: "native-" + turn,
        dispatchTurnId: "dispatch-" + turn,
        checkpointRef: turn === 2 ? point.checkpointRef : newerRef,
        unifiedDiff: "",
      },
    })
  }
  const state = withInertAppState({
    db,
    threads,
    checkpointDiffs,
    checkpointReverts: new CheckpointRevertOperationStore(db),
    agentPermissions: new AgentPermissionPolicy(db),
    threadTurnCoordinator: new ThreadTurnCoordinator(),
    providerSessionBindings: {
      getLatestForThread: () => ({
        cwd,
        providerKind: "codex",
        providerInstanceId: "codex",
      }),
      rotateGeneration: vi.fn(),
    },
    providerHub: {
      rollbackConversation: vi.fn(async () => true),
      stopSession: vi.fn(),
    },
    terminalPtys: { shutdownForWorkspace: vi.fn() },
    shellSessions: { closeSessionsForWorkspace: vi.fn() },
  } as unknown as AppState)
  const app = new Hono()
  registerThreadsRoutes(app, state)
  const post = (body: unknown, action = "restore-files") =>
    app.request(base + "/checkpoint/" + action, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  const saveMessage = (id: string) =>
    app.request(base + "/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, role: "user", content: id, createdAt }),
    })
  const lookup = (id: string) =>
    app.request(base + "/messages/" + id + "/restore-point")
  const changes = () => db.prepare("SELECT total_changes()").pluck().get()
  return { cwd, state, post, saveMessage, lookup, changes }
}

describe("message checkpoint restores", () => {
  let test: ReturnType<typeof fixture>
  beforeEach(() => {
    test = fixture()
  })
  afterEach(() => {
    test.state.db.close()
    fs.rmSync(test.cwd, { recursive: true, force: true })
  })

  it("restores only the files, retains newer checkpoints and leaves the database and sessions untouched", async () => {
    const { cwd, state, lookup, post, changes } = test
    const file = path.join(cwd, "main.txt")
    const added = path.join(cwd, "later.txt")
    fs.writeFileSync(file, "old")
    await captureCheckpoint({ cwd, checkpointRef: point.checkpointRef })
    fs.writeFileSync(file, "new")
    fs.writeFileSync(added, "local edits")
    await captureCheckpoint({ cwd, checkpointRef: newerRef })
    const before = changes()
    expect(await (await lookup("answer-2")).json()).toEqual(point)
    for (const id of ["partial-2", "user-2", "missing"]) {
      expect(await (await lookup(id)).json()).toBeNull()
    }
    const response = await post(target)
    expect(response.status, await response.clone().text()).toBe(200)
    const result = (await response.json()) as ThreadFileRestoreResult
    expect(result).toMatchObject({
      restored: true,
      safetyRef: expect.stringMatching(/^refs\/betterc0de\/pre-restore\//),
      preview: {
        modified: ["main.txt"],
        removed: ["later.txt"],
        truncated: false,
      },
    })
    expect(fs.readFileSync(file, "utf8")).toBe("old")
    expect(fs.existsSync(added)).toBe(false)
    expect(await hasCheckpointRef({ cwd, checkpointRef: newerRef })).toBe(true)
    expect(changes()).toBe(before)
    expect(state.providerHub.rollbackConversation).not.toHaveBeenCalled()
    expect(state.providerHub.stopSession).not.toHaveBeenCalled()
    expect(
      state.providerSessionBindings.rotateGeneration
    ).not.toHaveBeenCalled()
    expect(state.shellSessions.closeSessionsForWorkspace).not.toHaveBeenCalled()
    expect(state.terminalPtys.shutdownForWorkspace).not.toHaveBeenCalled()
    expect(state.workspaceRecoveryGate.activeLeaseCount()).toBe(0)
    expect(
      await undoCheckpointRestore({ cwd, safetyRef: result.safetyRef! })
    ).toBe(true)
    expect(fs.readFileSync(file, "utf8")).toBe("new")
    expect(fs.readFileSync(added, "utf8")).toBe("local edits")
  })

  it("refuses a stale or foreign ref, a changed boundary, and arbitrary workspace input", async () => {
    const { post, changes } = test
    const before = changes()
    expect((await post({ ...target, cwd: "/other" })).status).toBe(400)
    expect((await post({ ...target, turnCount: 0 })).status).toBe(400)
    expect((await post({ ...target, checkpointRef: newerRef })).status).toBe(
      409
    )
    expect((await post({ ...target, messageId: "partial-2" })).status).toBe(409)
    expect((await post({ ...target, turnCount: 3 })).status).toBe(409)
    expect(changes()).toBe(before)
  })

  it("leaves files and history alone when the Git ref is missing", async () => {
    const { cwd, lookup, post, changes } = test
    const before = changes()
    const file = path.join(cwd, "keep.txt")
    fs.writeFileSync(file, "keep")
    expect(await (await lookup("answer-2")).json()).toBeNull()
    expect(await (await post(target)).json()).toMatchObject({
      restored: false,
      safetyRef: null,
    })
    expect(fs.readFileSync(file, "utf8")).toBe("keep")
    expect(changes()).toBe(before)
  })

  it("does not mistake the preceding turn's paired slot for a missing legacy checkpoint", async () => {
    const { state, cwd, lookup, post } = test
    fs.writeFileSync(path.join(cwd, "main.txt"), "turn 2")
    await captureCheckpoint({ cwd, checkpointRef: point.checkpointRef })
    state.db
      .prepare("DELETE FROM checkpoint_diffs WHERE checkpoint_ref = ?")
      .run(newerRef)
    expect(await (await lookup("answer-3")).json()).toBeNull()
    const response = await post({
      ...target,
      turnCount: 3,
      messageId: "answer-3",
    })
    expect(response.status).toBe(409)
  })

  it("never restores another turn's files for a turn that has no checkpoint", async () => {
    const { state, cwd, lookup, post } = test
    const file = path.join(cwd, "main.txt")
    fs.writeFileSync(file, "turn 2")
    await captureCheckpoint({ cwd, checkpointRef: point.checkpointRef })
    fs.writeFileSync(file, "turn 3")
    // Turn 3 ended without a snapshot. In the numbering of old chats its ref
    // would be the one that holds the end of turn 2.
    state.db.exec(`
      DELETE FROM turn_diffs WHERE turn_index = 3;
      DELETE FROM checkpoint_diffs WHERE turn_id = 'dispatch-3';
    `)
    const slots = new CheckpointTurnSlotStore(state.db)
    slots.allocate(threadId, 3)
    slots.recordAdmission({
      threadId,
      turnKey: "turn:dispatch-3",
      turnId: null,
      dispatchTurnId: "dispatch-3",
      turnCount: 3,
      cwd,
      baseCheckpointRef: checkpointRefForThreadTurn(threadId, 4),
      checkpointRef: newerRef,
    })
    slots.abandonAdmission(threadId, "turn:dispatch-3", state.checkpointDiffs)
    expect(slots.listAdmissions()).toEqual([])
    expect(slots.reconcileThread(threadId)).toBe(3)

    expect(await (await lookup("answer-3")).json()).toBeNull()
    const undoNothing = await post({ turnCount: 3 }, "revert")
    expect(await undoNothing.json()).toMatchObject({ reverted: false })
    expect(fs.readFileSync(file, "utf8")).toBe("turn 3")

    // What turn 3 changed is not known, so the list of files is not complete.
    expect(await readThreadRewindPlan(state, threadId, "user-3")).toMatchObject(
      {
        changedFiles: [],
        changedFilesTruncated: true,
        fileRevert: { available: true, checkpointTurn: 2 },
      }
    )
    const undo = await post({ turnCount: 2 }, "revert")
    expect(await undo.json()).toMatchObject({
      reverted: true,
      rolledBackTurns: 1,
      boundaryMessageId: "answer-2",
    })
    expect(fs.readFileSync(file, "utf8")).toBe("turn 2")
    expect(state.checkpointDiffs.listCheckpointRefsByThread(threadId)).toEqual([
      point.checkpointRef,
    ])
  })

  it("refuses a session still pointing to the base project when a worktree is active", async () => {
    const { state, post, cwd } = test
    const worktree = path.join(cwd, "worktree")
    fs.mkdirSync(worktree)
    vi.spyOn(state.worktrees, "findForThread").mockReturnValue({
      worktree_id: "worktree",
      thread_id: threadId,
      branch: "task",
      base_branch: "main",
      base_repo_path: cwd,
      worktree_path: worktree,
      state: "ready",
      delete_branch_on_remove: 0,
      created_at: createdAt,
      updated_at: createdAt,
    })
    const response = await post(target)
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({
      code: "workspace_binding_mismatch",
    })
  })

  it("respects active turns, workspace leases, recovery and trust", async () => {
    const { state, post, cwd } = test
    const coordinator = state.threadTurnCoordinator
    const token = coordinator.reserveTurn(threadId, "provider")!
    expect(await (await post(target)).json()).toMatchObject({
      code: "turn_active",
    })
    coordinator.releaseTurn(threadId, token)
    const lease = await state.workspaceRecoveryGate.acquireShared(cwd)
    expect(await (await post(target)).json()).toMatchObject({
      code: "checkpoint_workspace_busy",
    })
    expect(state.terminalPtys.shutdownForWorkspace).not.toHaveBeenCalled()
    lease.release()
    vi.spyOn(
      state.checkpointReverts,
      "blockingThreadForCwd"
    ).mockReturnValueOnce("other")
    expect(await (await post(target)).json()).toMatchObject({
      code: "checkpoint_recovery_pending",
    })
    state.agentPermissions.setWorkspaceTrust({
      workspacePath: cwd,
      state: "untrusted",
    })
    expect((await post(target)).status).toBe(403)
    expect(state.workspaceRecoveryGate.activeLeaseCount()).toBe(0)
  })

  it("refuses a combined restore when the selected answer or latest message changed", async () => {
    const { post, state, changes } = test
    const before = changes()
    for (const [expectedMessageId, expectedLastMessageId] of [
      ["answer-3", "answer-3"],
      ["answer-2", "user-3"],
    ]) {
      const response = await post(
        { turnCount: 2, expectedMessageId, expectedLastMessageId },
        "revert"
      )
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({
        code: "checkpoint_changed",
      })
    }
    expect(changes()).toBe(before)
    expect(state.providerHub.rollbackConversation).not.toHaveBeenCalled()
    expect(state.terminalPtys.shutdownForWorkspace).not.toHaveBeenCalled()
  })

  it("uses the journaled combined restore for a matching confirmation", async () => {
    const { cwd, state, post } = test
    const file = path.join(cwd, "main.txt")
    fs.writeFileSync(file, "turn 2")
    await captureCheckpoint({ cwd, checkpointRef: point.checkpointRef })
    fs.writeFileSync(file, "turn 3")
    await captureCheckpoint({ cwd, checkpointRef: newerRef })
    const response = await post(
      {
        turnCount: 2,
        expectedMessageId: "answer-2",
        expectedLastMessageId: "answer-3",
      },
      "revert"
    )
    expect(response.status, await response.clone().text()).toBe(200)
    expect(await response.json()).toMatchObject({
      reverted: true,
      rolledBackTurns: 1,
      deletedMessages: 2,
      boundaryMessageId: "answer-2",
      safetyRef: expect.any(String),
    })
    expect(fs.readFileSync(file, "utf8")).toBe("turn 2")
    expect(await hasCheckpointRef({ cwd, checkpointRef: newerRef })).toBe(false)
    expect(state.providerHub.rollbackConversation).toHaveBeenCalledOnce()
    expect(state.checkpointReverts.list()).toEqual([])
  })

  it("keeps the chat usable after a revert was refused because of an ignored file", async () => {
    const { cwd, state, post, saveMessage } = test
    const read = (name: string) => fs.readFileSync(path.join(cwd, name), "utf8")
    fs.writeFileSync(path.join(cwd, "main.txt"), "turn 2")
    fs.writeFileSync(path.join(cwd, "Local.env"), "from the checkpoint")
    await captureCheckpoint({ cwd, checkpointRef: point.checkpointRef })
    fs.writeFileSync(path.join(cwd, "main.txt"), "turn 3")
    fs.writeFileSync(path.join(cwd, "Local.env"), "private")
    fs.writeFileSync(path.join(cwd, ".gitignore"), "Local.env\n")
    await captureCheckpoint({ cwd, checkpointRef: newerRef })

    const refused = await post({ turnCount: 2 }, "revert")
    expect(await refused.json()).toMatchObject({
      reverted: false,
      deletedMessages: 0,
      reason: expect.stringContaining("'Local.env'"),
    })
    expect(read("main.txt")).toBe("turn 3")
    expect(read("Local.env")).toBe("private")
    expect(read(".gitignore")).toBe("Local.env\n")
    expect(state.checkpointReverts.list()).toEqual([])
    expect((await saveMessage("user-4")).status).toBe(204)

    fs.rmSync(path.join(cwd, "Local.env"))
    const reverted = await post({ turnCount: 2 }, "revert")
    expect(await reverted.json()).toMatchObject({ reverted: true })
    expect(read("Local.env")).toBe("from the checkpoint")
  })

  it("keeps blocking when the refused revert continues an older one that may have stopped halfway", async () => {
    const { cwd, state, post } = test
    fs.writeFileSync(path.join(cwd, "local.env"), "from the checkpoint")
    await captureCheckpoint({ cwd, checkpointRef: point.checkpointRef })
    fs.writeFileSync(path.join(cwd, "local.env"), "private")
    fs.writeFileSync(path.join(cwd, ".gitignore"), "local.env\n")
    const older = state.checkpointReverts.begin({
      threadId,
      turnCount: 2,
      currentTurnCount: 3,
      updatedAt: createdAt,
      cwd,
      providerKind: "codex",
      providerInstanceId: "codex",
      targetCheckpointRef: point.checkpointRef,
      currentCheckpointRef: newerRef,
      staleCheckpointRefs: [],
      preserveFuture: false,
    })

    const refused = await post({ turnCount: 2 }, "revert")
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({
      code: "checkpoint_restore_unprotected_path",
    })
    expect(state.checkpointReverts.list()).toEqual([older])
    expect(state.checkpointReverts.hasBlockingRecovery(threadId)).toBe(true)
    expect(fs.readFileSync(path.join(cwd, "local.env"), "utf8")).toBe("private")
  })
})
