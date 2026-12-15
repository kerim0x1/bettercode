import Database from "better-sqlite3"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { openDatabase, type Db } from "../../persistence/db"
import { runMigrations } from "../../persistence/migrations"
import { ThreadActivityProjectionQuery } from "../../persistence/projections"
import { ProviderSessionBindingStore } from "../../provider/runtime/ProviderSessionBindingStore"
import { ThreadService } from "../threads"
import { ConversationImportService } from "./service"
import { createT3Listing } from "./t3-source"
import {
  claudeContinuationKeyFor,
  claudeProjectDirectoryName,
  codexContinuationKeyFor,
  type SessionRoots,
} from "./sources"

// Synthetic Claude Code and Codex homes in a temporary folder; nothing is
// read from the real home folder.

const CLAUDE_ID = "aaaaaaaa-1111-4222-8333-444444444444"
const CODEX_ID = "0199bbbb-2222-7333-8444-555555555555"
const IMPORTED_AT = "2026-05-01T12:00:00.000Z"

let root: string
let project: string
let dataDir: string
let roots: SessionRoots
let db: Db
let threads: ThreadService
let bindings: ProviderSessionBindingStore
let activities: ThreadActivityProjectionQuery

async function runNow<T>(_scope: unknown, run: () => T): Promise<T> {
  return await run()
}

function service(options: { continuationKeys?: boolean } = {}) {
  return new ConversationImportService({
    db,
    threads,
    bindings,
    activities,
    continuationKey: (instanceId) => {
      if (options.continuationKeys === false) return null
      if (instanceId === "claude") return claudeContinuationKeyFor(roots.claude)
      if (instanceId === "codex") return codexContinuationKeyFor(roots.codex)
      return null
    },
    dataDir,
    roots,
    tmpDir: path.join(root, "tmp"),
    withMutation: runNow,
    now: () => new Date(IMPORTED_AT),
  })
}

function writeJsonl(file: string, rows: unknown[]): string {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(
    file,
    `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`
  )
  return file
}

function writeClaudeSession(cwd: string, id = CLAUDE_ID): string {
  const folder = path.join(
    roots.claude,
    "projects",
    claudeProjectDirectoryName(path.resolve(cwd).normalize("NFC"))
  )
  const common = { isSidechain: false, cwd, sessionId: id }
  return writeJsonl(path.join(folder, `${id}.jsonl`), [
    { type: "permission-mode", permissionMode: "default", sessionId: id },
    {
      ...common,
      gitBranch: "feature/dark",
      type: "user",
      uuid: "u1",
      parentUuid: null,
      timestamp: "2026-03-01T10:00:00.000Z",
      message: { role: "user", content: "Add a dark mode toggle" },
    },
    {
      ...common,
      type: "assistant",
      uuid: "a1",
      parentUuid: "u1",
      timestamp: "2026-03-01T10:00:05.000Z",
      message: {
        role: "assistant",
        model: "claude-test",
        content: [{ type: "text", text: "Added the toggle." }],
      },
    },
  ])
}

function writeCodexSession(cwd: string, id = CODEX_ID): string {
  return writeJsonl(
    path.join(
      roots.codex,
      "sessions",
      "2026",
      "03",
      "02",
      `rollout-2026-03-02T09-00-00-${id}.jsonl`
    ),
    [
      {
        timestamp: "2026-03-02T09:00:00.000Z",
        type: "session_meta",
        payload: {
          id,
          timestamp: "2026-03-02T09:00:00.000Z",
          cwd,
          source: "cli",
        },
      },
      {
        timestamp: "2026-03-02T09:00:01.000Z",
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "Explain the build" }],
        },
      },
      {
        timestamp: "2026-03-02T09:00:02.000Z",
        type: "response_item",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "It uses Vite." }],
        },
      },
    ]
  )
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "bc0de-conversation-import-"))
  project = path.join(root, "work", "demo-app")
  fs.mkdirSync(project, { recursive: true })
  dataDir = path.join(root, "data")
  roots = {
    t3code: path.join(root, "home", ".t3"),
    claude: path.join(root, "home", ".claude"),
    codex: path.join(root, "home", ".codex"),
  }
  db = openDatabase(path.join(dataDir, "test.sqlite"))
  runMigrations(db)
  threads = new ThreadService(db)
  bindings = new ProviderSessionBindingStore(db)
  activities = new ThreadActivityProjectionQuery(db)
})

afterEach(() => {
  db.close()
  fs.rmSync(root, { recursive: true, force: true })
})

describe("ConversationImportService.list", () => {
  it("lists both CLIs' sessions with project, count and resumability", async () => {
    writeClaudeSession(project)
    writeCodexSession(path.join(root, "work", "deleted-folder"))

    const list = await service().list()

    expect(list.complete).toBe(true)
    expect(list.sources).toEqual([
      { provider: "t3code", found: false, sessions: 0, skipped: 0 },
      { provider: "claude", found: true, sessions: 1, skipped: 0 },
      { provider: "codex", found: true, sessions: 1, skipped: 0 },
    ])
    // Newest first.
    expect(list.candidates.map((candidate) => candidate.provider)).toEqual([
      "codex",
      "claude",
    ])
    expect(
      list.candidates.find((candidate) => candidate.provider === "claude")
    ).toMatchObject({
      sessionId: CLAUDE_ID,
      projectPath: project,
      projectName: "demo-app",
      folderExists: true,
      title: "Add a dark mode toggle",
      model: "claude-test",
      branch: "feature/dark",
      startedAt: "2026-03-01T10:00:00.000Z",
      updatedAt: "2026-03-01T10:00:05.000Z",
      messageCount: 2,
      threadId: null,
      resumable: true,
      archived: false,
    })
    expect(
      list.candidates.find((candidate) => candidate.provider === "codex")
    ).toMatchObject({
      sessionId: CODEX_ID,
      folderExists: false,
      messageCount: 2,
      resumable: true,
    })
  })

  it("reports a CLI without a session folder", async () => {
    const list = await service().list({ provider: "claude" })
    expect(list.candidates).toEqual([])
    expect(list.sources).toEqual([
      { provider: "claude", found: false, sessions: 0, skipped: 0 },
    ])
  })

  it("narrows the list to one project folder", async () => {
    writeClaudeSession(project)
    writeCodexSession(path.join(root, "work", "other"))
    const list = await service().list({ project })
    expect(list.candidates.map((candidate) => candidate.sessionId)).toEqual([
      CLAUDE_ID,
    ])
  })

  it("leaves out sessions BetterC0de ran in its own data folder", async () => {
    writeClaudeSession(path.join(dataDir, "scratch", "thread-1"))
    const list = await service().list()
    expect(list.candidates).toEqual([])
  })
})

describe("ConversationImportService.import", () => {
  it("uses the last saved CLI titles in the picker and in the imported threads", async () => {
    const file = writeClaudeSession(project)
    fs.appendFileSync(
      file,
      JSON.stringify({ type: "custom-title", customTitle: "Theme controls" }) +
        "\n"
    )
    writeCodexSession(project)
    writeJsonl(path.join(roots.codex, "session_index.jsonl"), [
      { id: CODEX_ID, thread_name: "Earlier title" },
      { id: CODEX_ID, thread_name: "Vite setup" },
    ])
    const importer = service()
    const { candidates } = await importer.list()
    expect(candidates.map((c) => c.title)).toEqual([
      "Vite setup",
      "Theme controls",
    ])
    const { results } = await importer.import(candidates)
    expect(results.map((r) => r.thread)).toMatchObject([
      { title: "Vite setup" },
      { title: "Theme controls" },
    ])
  })

  it("imports a session into a chat that resumes the native session", async () => {
    writeClaudeSession(project)
    const importer = service()
    await importer.list()

    const { results } = await importer.import([
      { provider: "claude", sessionId: CLAUDE_ID },
    ])

    expect(results).toHaveLength(1)
    const result = results[0]!
    expect(result).toMatchObject({
      provider: "claude",
      sessionId: CLAUDE_ID,
      status: "imported",
    })
    const threadId = result.threadId!
    expect(result.thread).toMatchObject({ id: threadId })
    expect(threads.getThreadSummary(threadId)).toMatchObject({
      title: "Add a dark mode toggle",
      projectName: "demo-app",
      projectPath: project,
      createdAt: "2026-03-01T10:00:00.000Z",
      messageCount: 2,
      settings: { selectedProviderId: "claude" },
      importedFrom: {
        provider: "claude",
        sessionId: CLAUDE_ID,
        importedAt: IMPORTED_AT,
        resumable: true,
      },
    })
    const messages = threads.listMessages(threadId) as Array<
      Record<string, unknown>
    >
    expect(messages.map((message) => [message.role, message.content])).toEqual([
      ["user", "Add a dark mode toggle"],
      ["assistant", "Added the toggle."],
    ])
    expect(messages[1]).toMatchObject({ modelId: "claude-test" })

    const binding = bindings.get(threadId, "claude")
    expect(binding).toMatchObject({
      providerKind: "claude",
      providerThreadId: CLAUDE_ID,
      continuationKey: claudeContinuationKeyFor(roots.claude),
      status: "stopped",
      cwd: project,
    })
    expect(binding?.resumeCursor).toMatchObject({
      resume: CLAUDE_ID,
      sessionId: CLAUDE_ID,
    })
    // The CLI compacts the resumed session itself.
    expect(
      activities.latestByThreadKind(threadId, "context-window.updated")?.payload
    ).toMatchObject({ compactsAutomatically: true })
  })

  it("offers a session only once", async () => {
    writeClaudeSession(project)
    const importer = service()
    const first = await importer.import([
      { provider: "claude", sessionId: CLAUDE_ID },
    ])
    const threadId = first.results[0]?.threadId

    const again = await importer.import([
      { provider: "claude", sessionId: CLAUDE_ID },
    ])
    expect(again.results[0]).toMatchObject({ status: "skipped", threadId })

    const list = await importer.list()
    expect(list.candidates[0]).toMatchObject({ sessionId: CLAUDE_ID, threadId })
  })

  it("imports without a folder when the folder is gone, and without a binding the instance can't resume", async () => {
    writeCodexSession(path.join(root, "work", "deleted-folder"))

    // No listing first: the import finds the file by its name.
    const { results } = await service({ continuationKeys: false }).import([
      { provider: "codex", sessionId: CODEX_ID },
    ])

    const threadId = results[0]?.threadId
    expect(results[0]?.status).toBe("imported")
    expect(threads.getThreadSummary(threadId!)).toMatchObject({
      projectPath: "",
      projectName: "BetterC0de",
      settings: { selectedProviderId: "codex" },
      importedFrom: {
        provider: "codex",
        sessionId: CODEX_ID,
        resumable: false,
      },
    })
    expect(bindings.get(threadId!, "codex")).toBeNull()
  })

  it("refuses unknown sessions and BetterC0de's own", async () => {
    writeClaudeSession(path.join(dataDir, "scratch", "thread-1"))
    const { results } = await service().import([
      { provider: "claude", sessionId: "bbbbbbbb-1111-4222-8333-444444444444" },
      { provider: "claude", sessionId: CLAUDE_ID },
    ])
    expect(results.map((result) => result.status)).toEqual(["failed", "failed"])
    expect(results.every((result) => result.threadId === null)).toBe(true)
    expect(results.every((result) => typeof result.error === "string")).toBe(
      true
    )
  })
})

function writeT3(modern = true) {
  const folder = path.join(roots.t3code!, "userdata")
  fs.mkdirSync(folder, { recursive: true })
  const file = path.join(folder, modern ? "statev2.sqlite" : "state.sqlite")
  const t3 = new Database(file)
  try {
    t3.exec(
      "CREATE TABLE projection_projects (project_id TEXT,workspace_root TEXT,deleted_at TEXT)"
    )
    t3.prepare("INSERT INTO projection_projects VALUES('project',?,NULL)").run(
      project
    )
    if (modern) {
      t3.exec(`
   CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT,project_id TEXT,title TEXT,default_provider TEXT,created_at TEXT,updated_at TEXT,archived_at TEXT,deleted_at TEXT,payload_json TEXT);
   CREATE TABLE orchestration_v2_projection_messages (thread_id TEXT,role TEXT,created_at TEXT,payload_json TEXT);
   CREATE TABLE orchestration_v2_projection_turn_items (thread_id TEXT,turn_item_id TEXT,ordinal INTEGER,type TEXT,status TEXT,payload_json TEXT);
   CREATE TABLE orchestration_v2_projection_provider_threads (thread_id TEXT,payload_json TEXT);
  `)
      for (const id of ["root", "sub", "deleted", "other"]) {
        t3.prepare(
          "INSERT INTO orchestration_v2_projection_threads VALUES(?,'project','Chat title',?,'2026-03-01','2026-03-04',NULL,?,?)"
        ).run(
          id,
          id === "other" ? "antigravity" : "codex",
          id === "deleted" ? "2026-03-04" : null,
          JSON.stringify({
            branch: "work/task",
            modelSelection: { model: "gpt-test" },
            ...(id === "sub" && {
              lineage: { relationshipToParent: "subagent" },
            }),
          })
        )
        t3.prepare(
          "INSERT INTO orchestration_v2_projection_messages VALUES(?,'user','2026-03-01',?)"
        ).run(
          id,
          JSON.stringify({
            text: "Review this",
            attachments: [{ name: "notes.md" }],
          })
        )
      }
      t3.prepare(
        "INSERT INTO orchestration_v2_projection_provider_threads VALUES('root',?)"
      ).run(
        JSON.stringify({
          nativeThreadRef: { nativeId: CODEX_ID, driver: "codex" },
        })
      )
      t3.prepare(
        "INSERT INTO orchestration_v2_projection_messages VALUES('root','assistant','2026-03-04',?)"
      ).run(JSON.stringify({ text: "## Done" }))
      const item = t3.prepare(
        "INSERT INTO orchestration_v2_projection_turn_items VALUES('root',?,?,?,'completed',?)"
      )
      item.run(
        "r",
        1,
        "reasoning",
        JSON.stringify({ startedAt: "2026-03-02", text: "Read the diff" })
      )
      item.run(
        "t",
        2,
        "command_execution",
        JSON.stringify({
          startedAt: "2026-03-03",
          input: "git diff",
          output: "No changes",
        })
      )
      item.run(
        "a",
        3,
        "assistant_message",
        JSON.stringify({ startedAt: "2026-03-04", text: "## Done" })
      )
    } else {
      t3.exec(`
   CREATE TABLE projection_threads (thread_id TEXT,project_id TEXT,title TEXT,model_selection_json TEXT,created_at TEXT,updated_at TEXT,archived_at TEXT,branch TEXT);
   INSERT INTO projection_threads VALUES('old','project','Old chat','{"provider":"claudeAgent","model":"claude-test"}','2026-03-01','2026-03-04','2026-03-05','main');
   CREATE TABLE projection_thread_messages (thread_id TEXT,role TEXT,created_at TEXT,text TEXT);
   INSERT INTO projection_thread_messages VALUES('old','user','2026-03-01','Hello'),('old','reasoning','2026-03-02','Looking up'),('old','assistant','2026-03-04','OK');
   CREATE TABLE projection_thread_activities (thread_id TEXT,activity_id TEXT,kind TEXT,created_at TEXT,payload_json TEXT);
   INSERT INTO projection_thread_activities VALUES('old','a','tool.completed','2026-03-03','{"itemType":"dynamic_tool_call","data":{"toolName":"read","result":"Example"}}');
  `)
    }
  } finally {
    t3.close()
  }
  return file
}

describe("T3 Code history", () => {
  it("reuses unchanged metadata, detects new WAL commits and lets a manual scan bypass the cache", async () => {
    const file = writeT3()
    const writer = new Database(file)
    const list = createT3Listing()
    try {
      writer.pragma("journal_mode = WAL")
      writer.pragma("wal_autocheckpoint = 0")
      writer.exec(
        "UPDATE orchestration_v2_projection_threads SET title='First'"
      )
      const first = await list(roots.t3code)
      expect(first.files[0]?.summary.title).toBe("First")
      expect((await list(roots.t3code)).files).toBe(first.files)
      writer.exec(
        "UPDATE orchestration_v2_projection_threads SET title='Second'"
      )
      const second = await list(roots.t3code)
      expect(second.files[0]?.summary.title).toBe("Second")
      expect((await list(roots.t3code, true)).files).not.toBe(second.files)
    } finally {
      writer.close()
    }
  })

  it("copies only user conversations from the active database and preserves rich replies without a CLI binding", async () => {
    writeT3(false)
    const file = writeT3()
    const original = fs.readFileSync(file)
    const importer = service()
    const list = await importer.list()
    expect(list.candidates).toMatchObject([
      {
        provider: "t3code",
        originProvider: "codex",
        sessionId: "root",
        nativeSessionId: CODEX_ID,
        branch: "work/task",
        model: "gpt-test",
        resumable: false,
        projectPath: project,
        messageCount: 2,
      },
    ])
    const [result] = (
      await importer.import([{ provider: "t3code", sessionId: "root" }])
    ).results
    expect(result?.status).toBe("imported")
    const id = result!.threadId!
    expect(threads.getThreadSummary(id)).toMatchObject({
      title: "Chat title",
      branch: "work/task",
      settings: { selectedProviderId: "codex", selectedModel: "gpt-test" },
      importedFrom: { source: "t3code", provider: "codex", resumable: false },
    })
    expect(bindings.get(id, "codex")).toBeFalsy()
    expect(threads.listMessages(id)).toMatchObject([
      { role: "user", content: "Review this\n\nAttachment · notes.md" },
      {
        role: "assistant",
        content: "## Done",
        reasoning: "Read the diff",
        modelId: "gpt-test",
        toolCalls: [
          {
            name: "shell",
            input: { command: "git diff" },
            output: "No changes",
            providerKind: "codex",
          },
        ],
      },
    ])
    expect(fs.readFileSync(file).equals(original)).toBe(true)
    writeCodexSession(project)
    expect((await importer.list()).candidates.map((c) => c.threadId)).toEqual([
      id,
      id,
    ])
    expect(
      (await importer.import([{ provider: "codex", sessionId: CODEX_ID }]))
        .results[0]?.status
    ).toBe("skipped")
  })
  it("deduplicates in either order even when importing before opening the picker", async () => {
    writeT3()
    writeCodexSession(project)
    const { results } = await service().import([
      { provider: "codex", sessionId: CODEX_ID },
      { provider: "t3code", sessionId: "root" },
    ])
    expect(results.map((r) => r.status)).toEqual(["imported", "skipped"])
    expect(results[1]?.threadId).toBe(results[0]?.threadId)
  })
  it("reads legacy Claude sessions with public reasoning and completed tools", async () => {
    writeT3(false)
    const importer = service()
    expect(
      (await importer.list({ provider: "t3code" })).candidates
    ).toMatchObject([
      {
        originProvider: "claude",
        model: "claude-test",
        archived: true,
        branch: "main",
      },
    ])
    const { results } = await importer.import([
      { provider: "t3code", sessionId: "old" },
    ])
    expect(results[0]?.status).toBe("imported")
    expect(threads.listMessages(results[0]!.threadId!)).toMatchObject([
      { content: "Hello" },
      {
        content: "OK",
        reasoning: "Looking up",
        toolCalls: [{ name: "read", output: "Example" }],
      },
    ])
  })
  it("fails closed if a selected thread was deleted, or the database cannot be read", async () => {
    const file = writeT3()
    const importer = service()
    await importer.list()
    const t3 = new Database(file)
    try {
      t3.exec(
        "UPDATE orchestration_v2_projection_threads SET deleted_at='2026-03-05'"
      )
    } finally {
      t3.close()
    }
    expect(
      (await importer.import([{ provider: "t3code", sessionId: "root" }]))
        .results[0]?.status
    ).toBe("failed")
    fs.writeFileSync(file, "unreadable database")
    writeClaudeSession(project)
    const list = await importer.list()
    expect(list.sources[0]).toMatchObject({
      provider: "t3code",
      found: true,
      skipped: 1,
    })
    expect(list.candidates).toMatchObject([{ provider: "claude" }])
  })
})
