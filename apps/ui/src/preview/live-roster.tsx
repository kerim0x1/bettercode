import { useEffect, useState } from "react"
import {
  Bot,
  LayoutGrid,
  List,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react"
import { ProviderIcon } from "@/components/provider-icon"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useActiveThreadMeta, useChatStore } from "@/lib/chat-store"
import { extractBetterC0deMentions } from "@/lib/chat-commands/input-context"
import { slugifyRuntimeId } from "@/lib/cli-parse"
import {
  canManageRuntimeConfig,
  saveRuntimeSubagent,
  type RuntimeSubagent,
} from "@/lib/runtime-config"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import { listProjectAgents } from "@/services/backend/workspaceApi"
import { ipcApi } from "@/services/ipc-facade"
import type { LiveAgentsProps } from "./live-agents"
import {
  openFleetThread,
  reportedCost,
  useLiveFleet,
  type LiveChat,
} from "./live-fleet-data"
import { LiveChatDetails } from "./live-fleet"
import "./roster.css"

type SavedAgent = RuntimeSubagent & { project?: boolean }
type AgentRow =
  | { kind: "chat"; data: LiveChat }
  | { kind: "saved"; data: SavedAgent }
const filters = ["All", "Running", "Needs you", "Saved"] as const
function matches(row: AgentRow, filter: (typeof filters)[number]) {
  if (filter === "All") return true
  if (filter === "Saved") return row.kind === "saved"
  return (
    row.kind === "chat" &&
    (filter === "Running"
      ? row.data.signal === "working"
      : ["approval", "error", "limited"].includes(row.data.signal))
  )
}

async function listAgents(path: string | null, desktop: boolean) {
  const [local, project] = await Promise.allSettled([
    desktop ? ipcApi.subagent.list() : Promise.resolve([]),
    path ? listProjectAgents(path) : Promise.resolve([]),
  ])
  const agents: SavedAgent[] =
    local.status === "fulfilled" ? [...local.value] : []
  const ids = new Set(agents.map((a) => a.id))
  // Match @-mention resolution. A workspace definition cannot replace
  // a desktop agent with the same id.
  if (project.status === "fulfilled")
    for (const agent of project.value) {
      if (agent.hidden || ids.has(agent.id)) continue
      ids.add(agent.id)
      agents.push({
        ...agent,
        project: true,
        description: agent.description || "",
        name: agent.name || agent.id,
      })
    }
  const failures = [
    local.status === "rejected" && "desktop",
    project.status === "rejected" && "project",
  ].filter(Boolean)
  return {
    agents,
    error: failures.length
      ? "Could not load " + failures.join(" and ") + " agents."
      : null,
  }
}

function SavedAgentDialog({
  agent,
  close,
  refresh,
  onNewThread,
  agents,
}: {
  agent?: SavedAgent
  close: () => void
  refresh: () => void
  onNewThread: () => void
  agents: SavedAgent[]
}) {
  const [editing, edit] = useState(!agent)
  const [busy, saving] = useState(false)
  const [error, fail] = useState("")
  const desktop = canManageRuntimeConfig()
  const canMention =
    agent?.enabled &&
    agent.prompt &&
    extractBetterC0deMentions("@" + agent.id)[0] === agent.id
  async function save(next: SavedAgent) {
    if (busy || !desktop || agent?.project) return
    if (!next.id || !next.name || !next.prompt.trim()) {
      fail("Enter a name with letters or numbers and instructions.")
      return
    }
    saving(true)
    fail("")
    try {
      const current = (await ipcApi.subagent.list()).find(
        (a) => a.id === next.id
      )
      if (!agent && (current || agents.some((item) => item.id === next.id)))
        throw new Error("An agent with this name already exists.")
      if (agent && (!current || current.updatedAt !== agent.updatedAt))
        throw new Error(
          "This agent changed. Refresh the directory before editing."
        )
      await saveRuntimeSubagent({
        id: next.id,
        name: next.name,
        description: next.description,
        prompt: next.prompt,
        enabled: next.enabled,
        source: next.source || "local",
        sourcePath: next.sourcePath,
      })
      refresh()
      close()
    } catch (reason) {
      fail(
        reason instanceof Error ? reason.message : "Could not save this agent."
      )
    } finally {
      saving(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !busy) close()
      }}
    >
      <DialogContent className="live-agent-dialog max-h-[86vh] overflow-y-auto">
        <DialogTitle className="pr-8 wrap-anywhere">
          <Bot aria-hidden="true" />
          {agent ? agent.name : "New agent"}
        </DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {agent
            ? "@" + agent.id + " · " + (agent.project ? "Project" : "Desktop")
            : "Save reusable instructions for an @mention in chat."}
        </DialogDescription>
        {editing ? (
          <form
            className="agent-add"
            onSubmit={(e) => {
              e.preventDefault()
              const data = new FormData(e.currentTarget)
              const name = String(data.get("name")).trim()
              void save({
                ...agent,
                id: agent?.id || slugifyRuntimeId(name),
                name,
                description: String(data.get("description")).trim(),
                prompt: String(data.get("prompt")).trim(),
                enabled: agent?.enabled ?? true,
              })
            }}
          >
            <label className="grid gap-1">
              Name
              <Input
                name="name"
                disabled={busy}
                maxLength={96}
                defaultValue={agent?.name}
                required
              />
            </label>
            <label className="grid gap-1">
              Description
              <Input
                name="description"
                disabled={busy}
                defaultValue={agent?.description}
              />
            </label>
            <label className="grid gap-1">
              Instructions
              <Textarea
                className="min-h-32"
                name="prompt"
                disabled={busy}
                defaultValue={agent?.prompt}
                required
              />
            </label>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : agent ? "Save agent" : "Create agent"}
            </Button>
          </form>
        ) : (
          agent && (
            <>
              {agent.description && (
                <p className="text-sm wrap-anywhere">{agent.description}</p>
              )}
              {agent.sourcePath && (
                <p className="font-mono text-xs wrap-anywhere text-muted-foreground">
                  {agent.sourcePath}
                </p>
              )}
              <div className="agent-instructions max-h-60 overflow-y-auto rounded-lg bg-muted/40 p-3 text-xs wrap-anywhere whitespace-pre-wrap">
                {agent.prompt || "No instructions saved."}
              </div>
              {!!agent.permissions?.length && (
                <ul aria-label="Permissions" className="text-xs wrap-anywhere">
                  {agent.permissions.map((rule, i) => (
                    <li key={i}>
                      {rule.permission} · {rule.pattern} · {rule.action}
                    </li>
                  ))}
                </ul>
              )}
              {!!agent.tools && Object.keys(agent.tools).length > 0 && (
                <p className="text-xs wrap-anywhere">
                  {Object.entries(agent.tools)
                    .map(
                      ([name, enabled]) =>
                        name + (enabled ? " enabled" : " disabled")
                    )
                    .join(" · ")}
                </p>
              )}
              {desktop && !agent.project && (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => edit(true)}
                  >
                    <Pencil /> Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void save({ ...agent, enabled: !agent.enabled })
                    }
                  >
                    {agent.enabled ? "Disable" : "Enable"}
                  </Button>
                </div>
              )}
              {canMention && (
                <form
                  className="grid gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    const task = String(
                      new FormData(e.currentTarget).get("task")
                    ).trim()
                    const previous = useChatStore.getState().activeThreadId
                    onNewThread()
                    const store = useChatStore.getState()
                    const id = store.activeThreadId
                    // The pane hook creates a new chat synchronously. A draft can
                    // never overwrite the existing chat or send a turn on its own.
                    if (!id || id === previous || store.getDraft(id)) {
                      fail("Could not open a new chat.")
                      return
                    }
                    store.setDraft(id, "@" + agent.id + " " + task)
                    close()
                  }}
                >
                  <Textarea
                    name="task"
                    aria-label="Agent task"
                    placeholder="Describe a task to review in a new chat"
                  />
                  <Button size="sm" type="submit" disabled={busy}>
                    <MessageSquare /> Draft in new chat
                  </Button>
                </form>
              )}
            </>
          )
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}

function AgentCard({ row, onClick }: { row: AgentRow; onClick: () => void }) {
  const chat = row.kind === "chat" ? row.data : null
  const saved = row.kind === "saved" ? row.data : null
  const state = chat?.status ?? (saved?.enabled ? "Enabled" : "Disabled")
  const cost = chat && reportedCost([chat])
  return (
    <button aria-haspopup="dialog" onClick={onClick}>
      <span className="agent-identity">
        <span className="roster-dot">
          {chat ? (
            <ProviderIcon provider={chat.icon} />
          ) : (
            <Bot className="size-4" />
          )}
        </span>
        <span>
          <strong>{row.data.name}</strong>
          <small>
            {chat?.role ?? (saved?.project ? "Project agent" : "Desktop agent")}
          </small>
        </span>
        <span
          className="agent-status"
          data-status={state}
          data-signal={chat?.signal}
        >
          {state}
        </span>
      </span>
      {(chat ? chat.work !== chat.project : !!saved?.description) && (
        <span className="agent-tools">
          <span className="line-clamp-2 wrap-anywhere">
            {chat?.work || saved?.description}
          </span>
        </span>
      )}
      <span className="agent-footer">
        <span className="agent-model">
          <span className="truncate">
            {chat?.model || saved?.model || "Chat model"}
          </span>
        </span>
        {cost && <small>{cost}</small>}
        <small className="truncate">{chat?.project ?? "@" + row.data.id}</small>
      </span>
    </button>
  )
}

export function LiveRoster({
  providers,
  onClose,
  onNewThread,
}: LiveAgentsProps) {
  const path = resolveThreadRuntimePath(useActiveThreadMeta())
  const desktop = canManageRuntimeConfig()
  const { branches } = useLiveFleet(providers)
  const [catalog, setCatalog] = useState<Awaited<
    ReturnType<typeof listAgents>
  > | null>(null)
  const [revision, reload] = useState(0)
  const [selected, inspect] = useState<string | null>(null)
  const [filter, select] = useState<(typeof filters)[number]>("All")
  const [list, setList] = useState(false)
  const [query, search] = useState("")
  useEffect(() => {
    let cancelled = false
    setCatalog(null)
    void listAgents(path, desktop).then((value) => {
      if (!cancelled) setCatalog(value)
    })
    return () => {
      cancelled = true
    }
  }, [path, desktop, revision])

  const chats = branches.flatMap((b) => [b, ...b.children])
  const rows: AgentRow[] = [
    ...chats
      .filter(
        (row) =>
          row.role === "Sub-agent" ||
          row.role === "Orchestrator" ||
          ["working", "approval", "limited", "error"].includes(row.signal)
      )
      .map((data) => ({ kind: "chat" as const, data })),
    ...(catalog?.agents ?? []).map((data) => ({
      kind: "saved" as const,
      data,
    })),
  ]
  const visible = rows.filter(
    (row) =>
      matches(row, filter) &&
      [
        row.data.name,
        row.kind === "chat"
          ? row.data.project + " " + row.data.model
          : row.data.id + " " + row.data.description,
      ].some((value) =>
        value.toLowerCase().includes(query.trim().toLowerCase())
      )
  )
  const key = (row: AgentRow) => row.kind + ":" + row.data.id
  const current = rows.find((row) => key(row) === selected)
  const refresh = () => reload((n) => n + 1)
  const close = () => inspect(null)
  return (
    <section className="agent-roster" aria-label="Agents">
      <div className="roster-main">
        <header>
          <div role="group" aria-label="Filter agents">
            {filters.map((name) => (
              <button
                key={name}
                aria-pressed={name === filter}
                onClick={() => select(name)}
              >
                {name}{" "}
                <small>{rows.filter((row) => matches(row, name)).length}</small>
              </button>
            ))}
          </div>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Refresh agents"
            onClick={refresh}
            disabled={!catalog}
          >
            <RefreshCw />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Grid view"
            aria-pressed={!list}
            onClick={() => setList(false)}
          >
            <LayoutGrid />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="List view"
            aria-pressed={list}
            onClick={() => setList(true)}
          >
            <List />
          </Button>
          {desktop && (
            <Button
              size="sm"
              onClick={() => inspect("new")}
              disabled={!catalog}
            >
              <Plus /> New agent
            </Button>
          )}
        </header>
        <div className="live-agent-search" data-list={list}>
          <label>
            <Search aria-hidden="true" />
            <Input
              type="search"
              aria-label="Search agents"
              placeholder="Find an agent, model or project"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          {!desktop && rows.length > 0 && (
            <p>Manage saved agents in the BetterC0de desktop app.</p>
          )}
          {!catalog && <p role="status">Loading agents…</p>}
          {catalog?.error && (
            <p role="alert">
              {catalog.error}{" "}
              <Button size="xs" variant="outline" onClick={refresh}>
                Retry
              </Button>
            </p>
          )}
          {catalog && !visible.length && !catalog.error && (
            <div className="live-agent-empty">
              <Bot aria-hidden="true" />
              <h2>{rows.length ? "No matching agents" : "No agents yet"}</h2>
              {rows.length ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    search("")
                    select("All")
                  }}
                >
                  Clear filters
                </Button>
              ) : (
                <>
                  <p>
                    Start a chat to run an agent, or open a project with saved
                    agents.
                    {!desktop &&
                      " Manage saved agents in the BetterC0de desktop app."}
                  </p>
                  <Button size="sm" onClick={onNewThread}>
                    <Plus /> New chat
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
        <div className="roster-list" data-list={list}>
          {visible.map((row) => (
            <AgentCard
              key={key(row)}
              row={row}
              onClick={() => inspect(key(row))}
            />
          ))}
        </div>
      </div>
      {current?.kind === "chat" && (
        <LiveChatDetails
          key={current.data.id}
          chat={current.data}
          parent={chats.find((row) => row.id === current.data.parentThreadId)}
          close={close}
          open={(chat, placement) =>
            openFleetThread(chat, providers, onClose, placement)
          }
        />
      )}
      {(selected === "new" || current?.kind === "saved") && (
        <SavedAgentDialog
          agent={current?.kind === "saved" ? current.data : undefined}
          close={close}
          agents={catalog?.agents ?? []}
          refresh={refresh}
          onNewThread={onNewThread}
        />
      )}
    </section>
  )
}
