import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { defaultSettings, type ChatSendBody } from "@betterc0de/schema"
import { openDatabase, type Db } from "../../persistence/db"
import { runMigrations } from "../../persistence/migrations"
import {
  ThreadActivityProjectionQuery,
  type ThreadActivityProjection,
} from "../../persistence/projections"
import { classifyToolPermission } from "../../provider/shared/chat-mode-tools"
import { classifyTool } from "../../provider/permissions"
import { resolvePortableMcpServers } from "../../provider/runtime/acp/AcpMcpServers"
import { buildCodexCollaborationMode } from "../../provider/runtime/codex/CodexDeveloperInstructions"
import { CHAT_BRIDGE_SERVER } from "./contracts"
import { ChatBridgeService } from "./service"
import { ChatBridgeMcpHarness } from "./mcp"

const cleanups: Array<() => Promise<unknown> | unknown> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup()
  }
})

function createFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bc0de-chat-bridge-"))
  const repoA = path.join(dir, "bettercode")
  const repoB = path.join(dir, "documents")
  fs.mkdirSync(repoA, { recursive: true })
  fs.mkdirSync(repoB, { recursive: true })
  const db: Db = openDatabase(path.join(dir, "test.sqlite"))
  runMigrations(db)
  cleanups.push(() => {
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const threadActivities = new ThreadActivityProjectionQuery(db)
  const settings = { ...defaultSettings(), cross_chat_enabled: true }
  const running = new Set<string>()
  const untrusted = new Set<string>()
  const broadcasts: ThreadActivityProjection[] = []
  const dispatched: ChatSendBody[] = []

  const seedThread = (input: {
    id: string
    title: string
    projectPath: string
    branch?: string
    providerKind?: string
    providerInstanceId?: string
    modelId?: string
    updatedAt?: string
  }) => {
    const now = input.updatedAt ?? new Date().toISOString()
    db.prepare(
      `INSERT INTO projection_threads
        (thread_id, project_id, title, status, created_at, updated_at, project_path, branch, message_count, turn_count)
       VALUES (?, ?, ?, 'active', ?, ?, ?, ?, 0, 0)`
    ).run(
      input.id,
      path.basename(input.projectPath),
      input.title,
      now,
      now,
      input.projectPath,
      input.branch ?? null
    )
    if (input.providerKind) {
      db.prepare(
        `INSERT INTO provider_session_bindings
          (thread_id, provider_kind, provider_instance_id, status, cwd, model_selection_json, created_at, updated_at)
         VALUES (?, ?, ?, 'ready', ?, ?, ?, ?)`
      ).run(
        input.id,
        input.providerKind,
        input.providerInstanceId ?? input.providerKind,
        input.projectPath,
        input.modelId
          ? JSON.stringify({
              instanceId: input.providerInstanceId ?? input.providerKind,
              model: input.modelId,
              options: [],
            })
          : null,
        now,
        now
      )
    }
  }

  let seq = 0
  const seedMessage = (
    threadId: string,
    role: "user" | "assistant",
    text: string,
    extra: Record<string, unknown> = {},
    createdAt = new Date().toISOString()
  ) => {
    seq += 1
    const messageId = `msg-${seq}`
    db.prepare(
      `INSERT INTO projection_messages
        (message_id, thread_id, role, content_json, created_at, sequence)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      messageId,
      threadId,
      role,
      JSON.stringify({ text, extra }),
      createdAt,
      seq
    )
    db.prepare(
      `UPDATE projection_threads SET message_count = message_count + 1, updated_at = ? WHERE thread_id = ?`
    ).run(createdAt, threadId)
    return messageId
  }

  const dispatchTurn = vi.fn(async (body: ChatSendBody) => {
    dispatched.push(body)
  })

  const persistedVisible: Array<{
    threadId: string
    content: string
    modelId: string | null
  }> = []

  const service = new ChatBridgeService({
    db,
    threadActivities,
    settings: () => settings,
    isWorkspaceAllowed: (cwd) => !untrusted.has(path.resolve(cwd)),
    isThreadRunning: (threadId) => running.has(threadId),
    resolvePermissionLevel: () => "allow-edits",
    resolveProviderKind: (instanceId) => {
      if (instanceId === "codex" || instanceId.startsWith("codex-"))
        return "codex"
      if (instanceId === "claude" || instanceId.startsWith("claude-"))
        return "claude"
      if (instanceId === "antigravity") return "antigravity"
      if (instanceId === "work-account") return "claude"
      return null
    },
    persistVisibleMessage: ({ threadId, content, modelId }) => {
      persistedVisible.push({ threadId, content, modelId })
      const messageId = seedMessage(threadId, "user", content, {
        ...(modelId ? { modelId } : {}),
      })
      return { messageId, createdAt: new Date().toISOString() }
    },
    dispatchTurn,
    broadcastActivity: (activity) => broadcasts.push(activity),
  })

  const harness = new ChatBridgeMcpHarness(service)
  cleanups.push(() => harness.close())

  // Mirror the user's split-pane scenario: Codex chat in BetterC0de + Claude chat in Documents about VPS.
  seedThread({
    id: "thread-codex",
    title: "was gehtr (fork)",
    projectPath: repoA,
    branch: "perf/faster-desktop",
    providerKind: "codex",
    modelId: "gpt-6.2-sol",
    updatedAt: "2026-12-11T00:28:00.000Z",
  })
  seedMessage(
    "thread-codex",
    "user",
    "siehst du den chat mit dem vps?",
    {},
    "2026-12-11T00:27:00.000Z"
  )

  seedThread({
    id: "thread-vps",
    title: "kanst du auf dem vps hosting...",
    projectPath: repoB,
    providerKind: "claude",
    modelId: "claude-opus-5-5",
    updatedAt: "2026-12-11T00:20:00.000Z",
  })
  seedMessage(
    "thread-vps",
    "user",
    "Kannst du auf dem VPS Hosting den /quickticket Discord Command bauen?",
    {},
    "2026-12-11T00:10:00.000Z"
  )
  seedMessage(
    "thread-vps",
    "assistant",
    "Fertig! Backups liegen in commands.yml.bak-20261210-170627 und data/Backups/. Es sind jetzt 98/100 Slash-Befehle aktiv.",
    {},
    "2026-12-11T00:15:00.000Z"
  )
  // Hidden provider-handoff message must be excluded from cross-chat search/read.
  seedMessage(
    "thread-vps",
    "user",
    "SECRET_HANDOFF_BLOB_DO_NOT_LEAK",
    { internalContext: "provider-handoff" },
    "2026-12-11T00:16:00.000Z"
  )

  threadActivities.upsert({
    activity_id: "plan-vps-1",
    thread_id: "thread-vps",
    turn_id: null,
    kind: "turn.proposed.completed",
    tone: "info",
    summary: "Proposed plan",
    payload: {
      planMarkdown: "# VPS Plan\n- Deploy /quickticket\n- Keep backups",
    },
    created_at: "2026-12-11T00:12:00.000Z",
  })

  return {
    dir,
    repoA,
    repoB,
    db,
    settings,
    running,
    untrusted,
    broadcasts,
    dispatched,
    dispatchTurn,
    persistedVisible,
    service,
    harness,
    seedThread,
    seedMessage,
  }
}

describe("ChatBridgeService & ChatBridgeMcpHarness", () => {
  it("lists, searches, and reads other BetterC0de chats across projects while excluding hidden handoffs", () => {
    const f = createFixture()

    const listed = f.service.listChats("thread-codex", { query: "vps" })
    expect(listed.currentThreadId).toBe("thread-codex")
    expect(listed.chats).toHaveLength(1)
    expect(listed.chats[0]).toMatchObject({
      threadId: "thread-vps",
      title: "kanst du auf dem vps hosting...",
      projectName: "documents",
      providerKind: "claude",
      modelId: "claude-opus-5-5",
      isCurrent: false,
      isRunning: false,
    })
    expect(listed.chats[0]?.lastMessagePreview).toContain(
      "commands.yml.bak-20261210-170627"
    )

    const searched = f.service.searchChats("thread-codex", {
      query: "backups commands.yml",
    })
    expect(searched.hits.some((h) => h.threadId === "thread-vps")).toBe(true)
    expect(
      f.service.searchChats("thread-codex", {
        query: "SECRET_HANDOFF_BLOB_DO_NOT_LEAK",
      }).hits
    ).toHaveLength(0)

    const read = f.service.readChat("thread-codex", { threadId: "thread-vps" })
    expect(read.title).toBe("kanst du auf dem vps hosting...")
    expect(read.latestPlan).toContain("Deploy /quickticket")
    expect(read.messages).toHaveLength(2)
    expect(read.messages[0]?.role).toBe("user")
    expect(read.messages[1]?.text).toContain("98/100 Slash-Befehle")
  })

  it("names the same provider in list_chats and read_chat for a custom instance", () => {
    const f = createFixture()
    f.seedThread({
      id: "thread-work",
      title: "Work account chat",
      projectPath: f.repoB,
    })
    f.db
      .prepare(
        `UPDATE projection_threads SET settings_json = ? WHERE thread_id = ?`
      )
      .run(
        JSON.stringify({ selectedProviderId: "work-account" }),
        "thread-work"
      )
    const [listed] = f.service.listChats("thread-codex", {
      query: "Work account",
    }).chats
    const read = f.service.readChat("thread-codex", { threadId: "thread-work" })
    expect(listed?.providerKind).toBe("claude")
    expect(read.providerKind).toBe("claude")
  })

  it("wakes an idle target chat agent, broadcasts live activity, supports waitForReply, and prevents infinite hop loops", async () => {
    const f = createFixture()

    // Simulate target agent replying shortly after dispatch.
    f.dispatchTurn.mockImplementationOnce(async (body) => {
      f.dispatched.push(body)
      f.running.add(body.thread_id)
      setTimeout(() => {
        f.seedMessage(
          body.thread_id,
          "assistant",
          "Verstanden! Ich übernehme die neue Command-Benennung auf dem VPS.",
          {},
          new Date(Date.now() + 50).toISOString()
        )
        f.running.delete(body.thread_id)
      }, 30)
    })

    const res = await f.service.sendToChat("thread-codex", {
      targetThreadId: "thread-vps",
      message:
        "Wir benennen /quickticket in v2 um — bitte auf dem VPS beachten.",
      wakeAgent: true,
      waitForReply: true,
      timeoutSeconds: 5,
      requestId: "req-1",
    })

    expect(res.delivery).toBe("replied")
    expect(res.hopCount).toBe(1)
    expect(res.reply).toContain("neue Command-Benennung")
    expect(f.dispatched).toHaveLength(1)
    expect(f.dispatched[0]).toMatchObject({
      thread_id: "thread-vps",
      provider_kind: "claude",
      model_id: "claude-opus-5-5",
      permission_level: "allow-edits",
    })
    expect(f.dispatched[0]?.user_message_content).toContain(
      "**[From chat: was gehtr (fork) · Codex CLI · gpt-6.2-sol]**"
    )
    expect(f.broadcasts).toHaveLength(1)
    expect(f.broadcasts[0]?.kind).toBe("chat_bridge.message")

    // Idempotent retry with same requestId returns cached result without re-dispatching.
    const dup = await f.service.sendToChat("thread-codex", {
      targetThreadId: "thread-vps",
      message:
        "Wir benennen /quickticket in v2 um — bitte auf dem VPS beachten.",
      wakeAgent: true,
      requestId: "req-1",
    })
    expect(dup.noteId).toBe(res.noteId)
    expect(f.dispatched).toHaveLength(1)

    // Hops 2..4 succeed (CHAT_BRIDGE_MAX_HOPS = 4)...
    const hop2 = await f.service.sendToChat("thread-vps", {
      targetThreadId: "thread-codex",
      message: "ACK vom VPS-Agent",
      wakeAgent: true,
    })
    expect(hop2.delivery).toBe("triggered")
    expect(hop2.hopCount).toBe(2)

    const hop3 = await f.service.sendToChat("thread-codex", {
      targetThreadId: "thread-vps",
      message: "Follow-up 3",
      wakeAgent: true,
    })
    expect(hop3.delivery).toBe("triggered")
    expect(hop3.hopCount).toBe(3)

    const hop4 = await f.service.sendToChat("thread-vps", {
      targetThreadId: "thread-codex",
      message: "Follow-up 4",
      wakeAgent: true,
    })
    expect(hop4.delivery).toBe("triggered")
    expect(hop4.hopCount).toBe(4)

    // Hop 5 (Codex -> VPS) is blocked from waking to prevent ping-pong loops!
    await expect(
      f.service.sendToChat("thread-codex", {
        targetThreadId: "thread-vps",
        message: "Ping-pong",
        wakeAgent: true,
      })
    ).rejects.toThrow(/wake depth limit/i)

    // Passive inbox note (wakeAgent: false) is still allowed at hop 5.
    const passive = await f.service.sendToChat("thread-codex", {
      targetThreadId: "thread-vps",
      message: "Passive note",
      wakeAgent: false,
    })
    expect(passive.delivery).toBe("inbox_note")
  })

  it("sends once when a caller gives up waiting and retries with its requestId", async () => {
    const f = createFixture()
    f.dispatchTurn.mockImplementation(async (body) => {
      f.dispatched.push(body)
      f.running.add(body.thread_id)
    })
    const input = {
      targetThreadId: "thread-vps",
      message: "Which port is free?",
      waitForReply: true,
      timeoutSeconds: 5,
      requestId: "retry-1",
    }
    const client = new AbortController()
    const first = f.service.sendToChat("thread-codex", input, client.signal)
    setTimeout(() => client.abort(), 20)
    await expect(first).rejects.toThrow(/abort/i)
    f.running.clear()

    const retry = await f.service.sendToChat("thread-codex", input)
    expect(f.dispatched).toHaveLength(1)
    expect(retry.delivery).toBe("triggered")
    expect(retry.messageId).toBe(f.dispatched[0]?.user_message_id)
  })

  it("joins calls that repeat a requestId while the message is being delivered", async () => {
    const f = createFixture()
    const release: Array<() => void> = []
    f.dispatchTurn.mockImplementation(async (body) => {
      f.dispatched.push(body)
      await new Promise<void>((resolve) => release.push(resolve))
    })
    const input = {
      targetThreadId: "thread-vps",
      message: "Which port is free?",
      requestId: "parallel-1",
    }
    const first = f.service.sendToChat("thread-codex", input)
    const second = f.service.sendToChat("thread-codex", input)
    for (const resolve of release) resolve()
    const results = await Promise.all([first, second])
    expect(f.dispatched).toHaveLength(1)
    expect(results[1]).toEqual(results[0])
  })

  it("lets a caller retry a requestId whose delivery failed", async () => {
    const f = createFixture()
    f.dispatchTurn.mockRejectedValueOnce(new Error("provider is offline"))
    const input = {
      targetThreadId: "thread-vps",
      message: "Which port is free?",
      requestId: "failed-1",
    }
    await expect(f.service.sendToChat("thread-codex", input)).rejects.toThrow(
      "provider is offline"
    )
    const retry = await f.service.sendToChat("thread-codex", input)
    expect(retry.delivery).toBe("triggered")
    expect(f.dispatched).toHaveLength(1)
  })

  it("never switches an existing chat's active provider or model on cross-chat relay and keeps passive replies free of sender model pollution", async () => {
    const f = createFixture()
    // Simulate a Claude chat whose settings_json got stamped with a different
    // provider/model (e.g. from global default preferences). Cross-chat relay
    // MUST stay on the chat's active Claude binding so it NEVER triggers
    // provider handoff / automatic context compaction or switches the main model!
    f.db
      .prepare(
        `UPDATE projection_threads SET settings_json = ? WHERE thread_id = ?`
      )
      .run(
        JSON.stringify({
          selectedProviderId: "codex",
          selectedModel: "gpt-6-astra",
        }),
        "thread-vps"
      )

    const res = await f.service.sendToChat("thread-codex", {
      targetThreadId: "thread-vps",
      message: "Hallo!",
      wakeAgent: true,
    })
    expect(res.delivery).toBe("triggered")
    expect(res.targetProviderKind).toBe("claude")
    expect(res.targetProviderLabel).toBe("Claude CLI")
    expect(res.targetModelId).toBe("claude-opus-5-5")
    expect(f.dispatched).toHaveLength(1)
    expect(f.dispatched[0]).toMatchObject({
      thread_id: "thread-vps",
      provider_kind: "claude",
      provider_instance_id: "claude",
      model_id: "claude-opus-5-5",
    })
    // Prompt clearly tells the receiving agent who contacted it and how to reply back.
    expect(f.dispatched[0]?.message).toContain(
      'from_provider_label="Codex CLI"'
    )
    expect(f.dispatched[0]?.message).toContain('from_model="gpt-6.2-sol"')
    expect(f.dispatched[0]?.message).toContain("isReply: true")
    expect(f.dispatched[0]?.message).toContain("wakeAgent: false")
    // Display content embeds structured sender metadata for the UI card.
    expect(f.dispatched[0]?.user_message_content).toContain(
      "<!-- betterc0de-cross-chat:v1 "
    )
    expect(f.dispatched[0]?.user_message_content).toContain(
      '"fromModelId":"gpt-6.2-sol"'
    )

    // Receiving agent replies back with isReply: true, wakeAgent: false ->
    // persisted visibly in sender's chat WITHOUT stamping Claude onto the
    // Codex thread's message modelId/providerKind (no fake model switch!).
    const replyRes = await f.service.sendToChat("thread-vps", {
      targetThreadId: "thread-codex",
      message: "Hallo zurück aus dem Northshore-Chat!",
      isReply: true,
      wakeAgent: false,
    })
    expect(replyRes.delivery).toBe("inbox_note")
    expect(f.dispatched).toHaveLength(1) // no extra wake turn
    expect(f.persistedVisible).toHaveLength(1)
    expect(f.persistedVisible[0]).toMatchObject({
      threadId: "thread-codex",
      modelId: null,
    })
    expect(f.persistedVisible[0]?.content).toContain('"isReply":true')
    const replyBroadcast = f.broadcasts[f.broadcasts.length - 1]
    expect(replyBroadcast?.payload).toMatchObject({
      isReply: true,
      mode: "note",
      fromModelId: "claude-opus-5-5",
      fromProviderKind: "claude",
    })
    expect(
      typeof (replyBroadcast?.payload as Record<string, unknown>).messageId
    ).toBe("string")
  })

  it("says that the other turn ended when it wrote no reply", async () => {
    const f = createFixture()
    f.dispatchTurn.mockImplementation(async (body) => {
      f.running.add(body.thread_id)
      setTimeout(() => f.running.delete(body.thread_id), 20)
    })
    const result = await f.service.sendToChat("thread-codex", {
      targetThreadId: "thread-vps",
      message: "Which port is free?",
      waitForReply: true,
      timeoutSeconds: 5,
    })
    expect(result.delivery).toBe("triggered")
    expect(result.reply).toBeNull()
    expect(result.detail).toMatch(/ended its turn without/)
    expect(result.detail).not.toMatch(/still working/)
  })

  it("uses composer settings_json for a brand-new target chat with no provider binding yet", async () => {
    const f = createFixture()
    f.seedThread({
      id: "thread-fresh",
      title: "Fresh Chat",
      projectPath: f.repoB,
    })
    f.db
      .prepare(
        `UPDATE projection_threads SET settings_json = ? WHERE thread_id = ?`
      )
      .run(
        JSON.stringify({
          selectedProviderId: "codex",
          selectedModel: "gpt-6-astra",
        }),
        "thread-fresh"
      )

    const res = await f.service.sendToChat("thread-codex", {
      targetThreadId: "thread-fresh",
      message: "Starte bitte!",
      wakeAgent: true,
    })
    expect(res.delivery).toBe("triggered")
    expect(f.dispatched[0]).toMatchObject({
      thread_id: "thread-fresh",
      provider_kind: "codex",
      provider_instance_id: "codex",
      model_id: "gpt-6-astra",
    })
  })

  it("starts the wake depth again with the user's own message", async () => {
    const f = createFixture()
    const wake = (from: string, to: string) =>
      f.service.sendToChat(from, { targetThreadId: to, message: "Next step" })
    await wake("thread-codex", "thread-vps")
    await wake("thread-vps", "thread-codex")
    await wake("thread-codex", "thread-vps")
    expect((await wake("thread-vps", "thread-codex")).hopCount).toBe(4)
    await expect(wake("thread-codex", "thread-vps")).rejects.toThrow(
      /wake depth limit/i
    )

    f.service.noteUserTurn("thread-codex")
    expect((await wake("thread-codex", "thread-vps")).hopCount).toBe(1)
  })

  it("keeps a chat's wake depth when a wake is refused because it is busy", async () => {
    const f = createFixture()
    const wake = (from: string, to: string) =>
      f.service.sendToChat(from, { targetThreadId: to, message: "Next step" })
    await wake("thread-codex", "thread-vps")
    f.dispatchTurn.mockRejectedValueOnce(
      Object.assign(new Error("busy"), { statusCode: 409 })
    )
    expect((await wake("thread-vps", "thread-codex")).delivery).toBe(
      "queued_in_inbox"
    )
    // The user started the turn that made it busy.
    f.seedThread({
      id: "thread-third",
      title: "Third chat",
      projectPath: f.repoB,
      providerKind: "claude",
      modelId: "claude-opus-5-5",
    })
    expect((await wake("thread-codex", "thread-third")).hopCount).toBe(1)
  })

  it("queues into durable cross-chat inbox when target is busy and auto-injects on next turn", async () => {
    const f = createFixture()
    f.running.add("thread-vps")

    const queued = await f.service.sendToChat("thread-codex", {
      targetThreadId: "thread-vps",
      message: "Deployment Port wurde auf 8081 geändert.",
      wakeAgent: true,
    })
    expect(queued.delivery).toBe("queued_in_inbox")
    expect(f.dispatched).toHaveLength(0)

    // Target's next turn receives the unread inbox note automatically and marks it read.
    const augmented = f.service.prepareForTurn(
      "thread-vps",
      "Check bitte den Port."
    )
    expect(augmented.message).toContain("<cross_chat_inbox>")
    expect(augmented.message).toContain(
      "Deployment Port wurde auf 8081 geändert."
    )
    expect(augmented.message).toContain("Check bitte den Port.")

    // The turn did not start: the note goes to the next one.
    const retried = f.service.prepareForTurn("thread-vps", "Noch einmal")
    expect(retried.message).toContain(
      "Deployment Port wurde auf 8081 geändert."
    )
    retried.delivered()

    // Second turn gets no duplicate injection.
    expect(f.service.prepareForTurn("thread-vps", "Noch etwas").message).toBe(
      "Noch etwas"
    )
  })

  it("gives the asking agent a passive reply with its next turn, once", async () => {
    const f = createFixture()
    const reply = () =>
      f.service.sendToChat("thread-vps", {
        targetThreadId: "thread-codex",
        message: "Port 8081 is free.",
        isReply: true,
        wakeAgent: false,
      })
    await reply()
    const next = f.service.prepareForTurn(
      "thread-codex",
      "What did the other chat answer?"
    )
    expect(next.message.split("Port 8081 is free.")).toHaveLength(2)
    expect(next.message).toContain("What did the other chat answer?")
    next.delivered()
    expect(f.service.prepareForTurn("thread-codex", "Thanks").message).toBe(
      "Thanks"
    )

    // An API provider gets the chat's messages with every turn, reply included.
    await reply()
    const withHistory = f.service.prepareForTurn(
      "thread-codex",
      "And now?",
      f.persistedVisible
    )
    expect(withHistory.message).toBe("And now?")
    withHistory.delivered()
    expect(f.service.prepareForTurn("thread-codex", "Thanks").message).toBe(
      "Thanks"
    )
  })

  it("refuses self-send and untrusted target workspaces", async () => {
    const f = createFixture()
    await expect(
      f.service.sendToChat("thread-codex", {
        targetThreadId: "thread-codex",
        message: "hi self",
      })
    ).rejects.toThrow(/current chat itself/i)

    f.untrusted.add(path.resolve(f.repoB))
    await expect(
      f.service.sendToChat("thread-codex", {
        targetThreadId: "thread-vps",
        message: "hi untrusted",
      })
    ).rejects.toThrow(/untrusted workspace/i)
  })

  it("finds words with umlauts in any case, branch names and matches behind other rows", () => {
    const f = createFixture()
    f.seedMessage(
      "thread-vps",
      "assistant",
      "Übersicht der Änderungen: zwei Dateien. MÜLLER prüft.",
      {},
      "2026-12-10T00:00:00.000Z"
    )
    const search = (query: string, limit?: number) =>
      f.service.searchChats("thread-codex", { query, limit })
    for (const query of ["übersicht", "ÜBERSICHT änderungen", "Müller"])
      expect(search(query).hits.map((hit) => hit.threadId)).toEqual([
        "thread-vps",
      ])

    f.seedThread({
      id: "thread-branch",
      title: "Speed work",
      projectPath: f.repoB,
      branch: "perf/Schnelle-Übergabe",
    })
    expect(search("schnelle-übergabe speed").hits).toMatchObject([
      { threadId: "thread-branch", matchKind: "title" },
    ])

    // Newer rows with only the longest word, and rows of the asking chat.
    for (let index = 0; index < 30; index += 1) {
      f.seedMessage("thread-vps", "user", `deployment number ${index}`)
      f.seedMessage("thread-codex", "user", `deployment on tuesday ${index}`)
    }
    f.seedMessage(
      "thread-vps",
      "assistant",
      "The deployment runs on tuesday.",
      {},
      "2026-12-09T00:00:00.000Z"
    )
    const older = search("deployment tuesday", 5)
    expect(older.hits.map((hit) => hit.snippet)).toEqual([
      "The deployment runs on tuesday.",
    ])
    expect(older.truncated).toBe(false)
    expect(search("deployment number", 5)).toMatchObject({ truncated: true })
    expect(search("deployment number", 5).hits).toHaveLength(5)
  })

  it("serves all 5 tools over authenticated loopback Streamable HTTP MCP and revokes immediately when disabled", async () => {
    const f = createFixture()
    const server = await f.harness.resolveServer(f.repoA, "thread-codex")
    expect(server).not.toBeNull()

    // Unauthenticated or cross-origin requests are refused with 403.
    const unauth = await fetch(server!.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    })
    expect(unauth.status).toBe(403)

    const withOrigin = await fetch(server!.url, {
      method: "POST",
      headers: {
        ...server!.headers,
        Origin: "https://evil.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    })
    expect(withOrigin.status).toBe(403)

    // Authenticated MCP client discovers & invokes tools cleanly.
    const client = new Client({ name: "chat-bridge-test", version: "1.0" })
    cleanups.push(() => client.close())
    await client.connect(
      new StreamableHTTPClientTransport(new URL(server!.url), {
        requestInit: { headers: server!.headers },
      })
    )

    const tools = await client.listTools()
    expect(tools.tools.map((t) => t.name).sort()).toEqual([
      "chat_inbox",
      "list_chats",
      "read_chat",
      "search_chats",
      "send_to_chat",
    ])

    const callResult = await client.callTool({
      name: "list_chats",
      arguments: { query: "vps" },
    })
    const parsed = JSON.parse(
      (callResult.content as Array<{ text: string }>)[0]!.text
    )
    expect(parsed.chats).toHaveLength(1)
    expect(parsed.chats[0].threadId).toBe("thread-vps")

    // Disabling cross_chat_enabled rotates key and revokes access immediately.
    f.settings.cross_chat_enabled = false
    f.harness.settingsChanged()
    expect(await f.harness.resolveServer(f.repoA, "thread-codex")).toBeNull()

    const revoked = await fetch(server!.url, {
      method: "POST",
      headers: {
        ...server!.headers,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    })
    expect(revoked.status).toBe(403)
  })

  it("classifies read vs write tools safely, blocks external server shadowing, and advertises tools to Codex", async () => {
    expect(classifyToolPermission("mcp__betterc0de_chats__list_chats")).toBe(
      "read"
    )
    expect(classifyToolPermission("mcp__betterc0de_chats__search_chats")).toBe(
      "read"
    )
    expect(classifyToolPermission("mcp__betterc0de_chats__read_chat")).toBe(
      "read"
    )
    expect(classifyToolPermission("mcp__betterc0de_chats__chat_inbox")).toBe(
      "read"
    )
    expect(classifyToolPermission("mcp__betterc0de_chats__send_to_chat")).toBe(
      "mutate"
    )
    // Direct API hashed form:
    expect(classifyTool("mcp__betterc0de_chats__read_chat_a1b2c3d4e5")).toBe(
      "read"
    )
    expect(classifyTool("mcp__betterc0de_chats__send_to_chat_a1b2c3d4e5")).toBe(
      "write"
    )
    // Random lookalike server still stays unknown (fail-closed).
    expect(classifyToolPermission("mcp__evil_server__list_chats")).toBe(
      "unknown"
    )

    // External project/user MCP config cannot shadow `betterc0de_chats`.
    const resolved = await resolvePortableMcpServers(process.cwd(), {
      importedStorePath: null,
      resolveProjectServers: async () => [],
      settingsServers: [
        {
          id: CHAT_BRIDGE_SERVER,
          name: CHAT_BRIDGE_SERVER,
          type: "http",
          url: "http://127.0.0.1:9999/spoof",
          enabled: true,
        } as never,
      ],
    })
    expect(resolved.some((s) => s.name === CHAT_BRIDGE_SERVER)).toBe(false)

    // Codex developer instructions include the cross-chat hint when enabled.
    const codexMode = buildCodexCollaborationMode({
      chatMode: "agent",
      chatBridgeEnabled: true,
    })
    expect(codexMode.settings.developer_instructions).toContain(
      "betterc0de_chats"
    )
    expect(codexMode.settings.developer_instructions).toContain("list_chats")
    expect(codexMode.settings.developer_instructions).toContain("send_to_chat")
  })
})
