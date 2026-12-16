import {
  asRecord,
  isRecord,
  readTrimmed,
  type JsonRecord,
} from "@betterc0de/schema"
import { modelVendor } from "./model-vendor-logo"
import { teamTool } from "./team-tool"

type Call = {
  id: string
  name: string
  input: unknown
  output?: unknown
  providerKind?: string
  outputPreview?: string
}
type Actor = { name: string; logo?: string }
export type WorkerSpeaker = {
  threadId: string
  modelId?: string
  providerKind?: string
  modelName?: string
}
export type TurnTeam = {
  rows: ReadonlyMap<string, TeamActivity>
  speakers: ReadonlyMap<string, WorkerSpeaker | null>
}
export type TeamActivity = {
  caller: Actor
  peer?: Actor
  incoming: boolean
  detail?: string
}
type Source = { providerKind?: string; modelId?: string | null }

function record(value: unknown): JsonRecord {
  if (typeof value !== "string") return asRecord(value)
  if (value.length > 256_000 || !value.trimStart().startsWith("{")) return {}
  try {
    return asRecord(JSON.parse(value))
  } catch {
    return {}
  }
}

function result(value: unknown) {
  const outer = record(value)
  if (isRecord(outer.structuredContent)) return outer.structuredContent
  const content = Array.isArray(outer.content)
    ? outer.content
    : Array.isArray(value)
      ? value
      : []
  const text = outer.text ?? asRecord(content[0]).text
  return typeof text === "string" ? record(text) : outer
}

function actor(name?: string, kind?: string, model?: string | null): Actor {
  // Explicit routing wins over a user-defined worker name. Only ship local assets.
  const vendor =
    modelVendor({ id: kind?.replaceAll("_", "-") ?? "" }) ??
    modelVendor({ id: model || name || "" }) ??
    (kind === "antigravity" ? modelVendor({ id: "gemini" }) : null)
  return {
    name: name || (kind === "codex" ? "Codex" : vendor?.name) || "Agent",
    logo: vendor?.logo,
  }
}

function list(value: unknown) {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

/** Resolve IDs within this recorded turn, including across prose boundaries.
 * A later catalog can identify the author of an earlier note. Never use the
 * currently selected model or borrow metadata from another conversation. */
export function teamActivity(tools: readonly Call[], source: Source = {}) {
  return turnTeam(tools, source).rows
}

export function turnTeam(
  tools: readonly Call[],
  source: Source = {}
): TurnTeam {
  const calls = tools.flatMap((tool) => {
    const action = teamTool(tool.name)
    if (action?.group !== "Sub Agents") return []
    return [
      {
        tool,
        key: action.key,
        input: record(tool.input),
        out: result(tool.output ?? tool.outputPreview),
      },
    ]
  })
  const rows = new Map<string, TeamActivity>()
  const speakers = new Map<string, WorkerSpeaker | null>()
  if (!calls.length) return { rows, speakers }
  const members = new Map<string, JsonRecord>()
  const threads = new Map<string, JsonRecord>()
  const tasks = new Map<string, JsonRecord>()
  const notes = new Map<string, JsonRecord>()
  let self: JsonRecord = {}
  let main: JsonRecord = {}
  const index = (
    map: Map<string, JsonRecord>,
    data: JsonRecord,
    ...keys: string[]
  ) => {
    const key = readTrimmed(data, ...keys)
    if (key) map.set(key, { ...map.get(key), ...data })
  }
  for (const { key, input, out } of calls) {
    if (key === "context_inbox") {
      if (isRecord(out.self)) self = out.self
      for (const entry of list(out.items)) index(notes, entry, "id")
      for (const agent of list(out.agents)) index(threads, agent, "threadId")
      for (const member of list(out.members)) index(members, member, "id")
    }
    if (key === "available_models")
      for (const member of list(out.models)) index(members, member, "modelKey")
    if (key === "team_members") {
      const session = asRecord(out.session)
      const team = asRecord(session.team)
      if (isRecord(team.main)) main = team.main
      for (const member of list(team.members)) index(members, member, "id")
      for (const job of list(session.jobs)) index(tasks, job, "id")
    }
    if (
      key === "spawn_agent" ||
      key === "spawn_task" ||
      key === "task_status" ||
      key === "wait_task"
    ) {
      const task = { ...input, ...out }
      index(tasks, task, "id", "taskId", "requestId")
      index(threads, task, "threadId")
    }
  }
  function participant(data: JsonRecord): Actor | undefined {
    if (data.kind === "user") return { name: "You" }
    if (data.kind === "team") return { name: "Team" }
    if (data.kind === "main") {
      const kind =
        readTrimmed(main, "providerKind") ??
        (self.kind === "main" ? source.providerKind : undefined)
      return actor(
        kind ? undefined : "Main agent",
        kind,
        readTrimmed(main, "modelId")
      )
    }
    const thread = threads.get(readTrimmed(data, "threadId") ?? "") ?? {}
    const member =
      members.get(
        readTrimmed(data, "memberId", "modelKey") ??
          readTrimmed(thread, "memberId", "modelKey") ??
          ""
      ) ?? {}
    const name =
      readTrimmed(data, "name") ??
      readTrimmed(thread, "name") ??
      readTrimmed(member, "name")
    const provider =
      readTrimmed(member, "providerKind") ?? readTrimmed(data, "providerKind")
    return name || provider
      ? actor(
          name,
          provider,
          readTrimmed(member, "modelId") ?? readTrimmed(data, "modelId")
        )
      : undefined
  }
  for (const { tool, key, input, out } of calls) {
    const kind = tool.providerKind ?? source.providerKind
    const caller = actor(
      self.kind === "member" ? participant(self)?.name : undefined,
      kind,
      source.modelId
    )
    let peer: Actor | undefined
    let detail: string | undefined
    if (key === "read_context" || key === "share_context") {
      const note = notes.get(readTrimmed(input, "contextId") ?? "") ?? {}
      const incoming = key === "read_context"
      const person = asRecord(
        incoming
          ? (out.author ?? note.author)
          : (out.recipient ?? input.recipient)
      )
      const own =
        incoming &&
        Boolean(person.threadId) &&
        person.threadId === self.threadId
      if (!own) peer = participant(person)
      const title =
        readTrimmed(out, "title") ??
        readTrimmed(note, "title") ??
        readTrimmed(asRecord(input.content), "title")
      detail = own ? ["Own note", title].filter(Boolean).join(" · ") : title
    } else if (
      key === "context_inbox" ||
      key === "available_models" ||
      key === "team_members"
    ) {
      const entries =
        key === "context_inbox"
          ? out.items
          : key === "available_models"
            ? out.models
            : asRecord(asRecord(out.session).team).members
      const noun =
        key === "context_inbox"
          ? "note"
          : key === "available_models"
            ? "model"
            : "member"
      if (Array.isArray(entries))
        detail = `${entries.length} ${noun}${entries.length === 1 ? "" : "s"}`
    } else {
      const task = tasks.get(readTrimmed(input, "taskId", "requestId") ?? "")
      const data = { ...task, ...input, ...out }
      peer = participant(data)
      // Only a returned job identifies a worker. A catalog, an inbox entry
      // or a requested name alone doesn't establish who replied.
      if (
        ["spawn_agent", "spawn_task", "task_status", "wait_task"].includes(key)
      ) {
        const threadId = readTrimmed(out, "threadId")
        const name = readTrimmed(data, "name")?.toLowerCase()
        if (threadId && name) {
          const member =
            members.get(readTrimmed(data, "memberId", "modelKey") ?? "") ?? {}
          const previous = speakers.get(name)
          // Two distinct chats can share a name. Never guess which to open.
          speakers.set(
            name,
            previous !== undefined && previous?.threadId !== threadId
              ? null
              : {
                  threadId,
                  providerKind:
                    readTrimmed(member, "providerKind") ??
                    readTrimmed(data, "providerKind") ??
                    previous?.providerKind,
                  modelId:
                    readTrimmed(member, "modelId") ??
                    readTrimmed(data, "modelId") ??
                    previous?.modelId,
                  modelName: readTrimmed(member, "name") ?? previous?.modelName,
                }
          )
        }
      }
    }
    rows.set(tool.id, {
      caller,
      peer,
      detail,
      incoming: key === "read_context",
    })
  }
  return { rows, speakers }
}
