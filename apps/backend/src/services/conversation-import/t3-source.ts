import Database from "better-sqlite3"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  isoTimestamp,
  parseJsonRecord,
  record,
  stringOf,
  titleFromPrompt,
} from "./transcript-builder"
import { buildT3Transcript } from "./t3-transcript"
import {
  IMPORT_LIMITS,
  type ImportedTranscript,
  type NativeProvider,
} from "./types"

const v2 = "orchestration_v2_projection_"
const simpleId = /^[A-Za-z0-9._-]{1,128}$/

export interface T3File {
  provider: "t3code"
  path: string
  threadId: string
  idHint: string
  size: number
  mtimeMs: number
  archived: boolean
  summary: Omit<ImportedTranscript, "messages" | "omittedMessages">
}

export interface T3Schema {
  modern: boolean
  tables: Set<string>
}

type Row = Record<string, unknown>

function readSnapshot<T>(
  file: string,
  read: (db: Database.Database, schema: T3Schema) => T
): T {
  const db = new Database(file, {
    readonly: true,
    fileMustExist: true,
    timeout: 200,
  })
  try {
    db.pragma("query_only = ON")
    db.pragma("trusted_schema = OFF")
    return db.transaction(() => {
      const tables = new Set(
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .pluck()
          .all() as string[]
      )
      // A migrated DB may still contain the legacy projection, including deleted threads.
      const modern = tables.has(v2 + "threads")
      if (!modern && !tables.has("projection_threads"))
        throw new Error("Unrecognized T3 history")
      return read(db, { modern, tables })
    })()
  } finally {
    db.close()
  }
}

function cli(name: unknown): NativeProvider | undefined {
  switch (stringOf(name)?.toLowerCase()) {
    case "claudeagent":
    case "claude":
    case "claude-code":
      return "claude"
    case "codex":
      return "codex"
    default:
      return undefined
  }
}

function localFolder(value: unknown) {
  const dir = stringOf(value)
  return dir &&
    path.isAbsolute(dir) &&
    !/^[\\/]{2}/.test(dir) &&
    !dir.includes("\0")
    ? dir
    : null
}

// T3's projection id, run id and provider-thread row id are NOT CLI ids.
// Only a single unambiguous native reference can be used to deduplicate.
function nativeReference(rows: Row[], provider: NativeProvider) {
  const ids = new Set<string>()
  for (const row of rows) {
    const ref = record(
      parseJsonRecord(String(row.payload_json))?.nativeThreadRef
    )
    const id = stringOf(ref?.nativeId)
    if (
      !id ||
      !simpleId.test(id) ||
      cli(ref?.driver ?? row.driver ?? row.provider) !== provider
    )
      return
    ids.add(id)
  }
  return ids.size === 1 ? [...ids][0] : undefined
}

function lookup(
  db: Database.Database,
  schema: T3Schema,
  file: string,
  onlyId?: string
): T3File[] {
  const { modern, tables } = schema
  const threads = modern ? v2 + "threads" : "projection_threads"
  const messages = modern ? v2 + "messages" : "projection_thread_messages"
  const projects = tables.has("projection_projects")
    ? db.prepare("SELECT * FROM projection_projects WHERE project_id=?")
    : null
  const sessions =
    !modern && tables.has("projection_thread_sessions")
      ? db.prepare("SELECT * FROM projection_thread_sessions WHERE thread_id=?")
      : null
  const refs =
    modern && tables.has(v2 + "provider_threads")
      ? db.prepare(
          "SELECT * FROM orchestration_v2_projection_provider_threads WHERE thread_id=? LIMIT 16"
        )
      : null
  const stats = db.prepare(
    "SELECT count(*) AS count, sum(length(CAST(" +
      (modern ? "payload_json" : "text") +
      " AS BLOB))) AS bytes FROM " +
      messages +
      " WHERE thread_id=? AND role IN ('user','assistant')"
  )
  const query = db.prepare(
    "SELECT * FROM " +
      threads +
      (onlyId ? " WHERE thread_id=?" : " ORDER BY updated_at DESC LIMIT ?")
  )
  const files: T3File[] = []
  for (const row of query.iterate(
    onlyId ?? IMPORT_LIMITS.filesPerProvider
  ) as Iterable<Row>) {
    const threadId = stringOf(row.thread_id)
    if (!threadId || row.deleted_at) continue
    const payload = parseJsonRecord(String(row.payload_json)) ?? {}
    const lineage = record(payload.lineage)
    if (lineage?.relationshipToParent === "subagent" || payload.deletedAt)
      continue
    const project = projects?.get(row.project_id ?? null) as Row | undefined
    if (project?.deleted_at) continue
    const session = sessions?.get(threadId) as Row | undefined
    const selection =
      record(payload.modelSelection) ??
      parseJsonRecord(String(row.model_selection_json))
    const model = stringOf(selection?.model ?? row.model)?.slice(0, 256)
    const providerName =
      row.default_provider ??
      session?.provider_name ??
      selection?.provider ??
      selection?.instanceId
    const originProvider = cli(
      providerName ?? (model?.startsWith("claude") ? "claude" : "codex")
    )
    if (!originProvider) continue
    const { count, bytes } = stats.get(threadId) as {
      count: number
      bytes: number
    }
    if (!count) continue
    const nativeSessionId =
      payload.forkedFrom || lineage?.relationshipToParent === "fork"
        ? undefined
        : nativeReference((refs?.all(threadId) ?? []) as Row[], originProvider)
    const sessionId = simpleId.test(threadId)
      ? threadId
      : "t3-" + createHash("sha256").update(threadId).digest("hex")
    const startedAt = isoTimestamp(row.created_at)
    const endedAt = isoTimestamp(row.updated_at) ?? startedAt
    const branch = stringOf(payload.branch ?? row.branch)?.slice(0, 1024)
    // An external worktree is an ordinary project. BetterC0de never owns its lifecycle.
    const cwd =
      localFolder(payload.worktreePath ?? row.worktree_path) ??
      localFolder(project?.workspace_root)
    files.push({
      provider: "t3code",
      path: file,
      threadId,
      idHint: sessionId,
      mtimeMs: endedAt ? Date.parse(endedAt) : 0,
      size: bytes ?? 0,
      archived: Boolean(row.archived_at || project?.archived_at),
      summary: {
        provider: "t3code",
        sessionId,
        originProvider,
        ...(nativeSessionId && { nativeSessionId }),
        ...(model && { model }),
        ...(branch && { branch }),
        cwd,
        title: titleFromPrompt(stringOf(row.title) ?? "") || null,
        startedAt,
        endedAt,
        internal: false,
        messageCount: count,
      },
    })
    if (files.length === IMPORT_LIMITS.sessionsPerProvider) break
  }
  return files
}

async function signature(file: string) {
  try {
    const stat = await fs.promises.stat(file, { bigint: true })
    return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}

// One metadata snapshot per import service. WAL commits need not touch the
// database file. Never cache an error, a transcript or an open connection.
export function createT3Listing() {
  let cached: { key: string; files: T3File[] } | undefined
  return async (root?: string, refresh = false) => {
    if (refresh) cached = undefined
    if (!root) return { found: false, files: [] }
    for (const folder of [path.join(root, "userdata"), root]) {
      for (const name of ["statev2.sqlite", "state.sqlite"]) {
        const file = path.join(folder, name)
        try {
          const dbStamp = await signature(file)
          if (dbStamp === null) continue
          const walStamp = await signature(file + "-wal")
          const key = JSON.stringify([file, dbStamp, walStamp])
          if (cached?.key !== key) {
            const files = readSnapshot(file, (db, schema) =>
              lookup(db, schema, file)
            )
            cached = { key, files }
          }
          return { found: true, files: cached.files }
        } catch {
          cached = undefined
          // Don't fall back to an obsolete copy if the current DB is busy or damaged.
          return { found: true, files: [], skipped: 1 }
        }
      }
    }
    cached = undefined
    return { found: false, files: [] }
  }
}

export function readT3Transcript(file: T3File): ImportedTranscript | null {
  return readSnapshot(file.path, (db, schema) => {
    const current = lookup(db, schema, file.path, file.threadId)[0]
    if (
      !current ||
      current.idHint !== file.idHint ||
      current.size > IMPORT_LIMITS.maxFileBytes
    )
      return null
    return buildT3Transcript(db, schema, current)
  })
}
