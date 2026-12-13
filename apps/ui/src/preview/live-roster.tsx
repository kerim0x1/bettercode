import { useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowUpRight,
  Bot,
  ChevronRight,
  GitBranch,
  GitFork,
  LayoutGrid,
  List,
  MessageSquare,
  MessagesSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  UsersRound,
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
import { useResumeClock } from "@/lib/chat-resume-store"
import { extractBetterC0deMentions } from "@/lib/chat-commands/input-context"
import { slugifyRuntimeId } from "@/lib/cli-parse"
import { timeAgo } from "@/lib/format"
import {
  canManageRuntimeConfig,
  saveRuntimeSubagent,
  type RuntimeSubagent,
} from "@/lib/runtime-config"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import { normalizeWorkspaceGitKey } from "@/lib/workspace-git-store"
import { gitListBranches, isGitRepo } from "@/services/backend/gitApi"
import { listProjectAgents } from "@/services/backend/workspaceApi"
import { ipcApi } from "@/services/ipc-facade"
import { compactModel } from "./compact-info"
import type { LiveAgentsProps } from "./live-agents"
import {
  openFleetThread,
  reportedCost,
  useLiveFleet,
  type LiveBranch,
  type LiveChat,
} from "./live-fleet-data"
import { LiveChatDetails } from "./live-fleet"
import { FileGlyph } from "./patch-ui"
import "./roster.css"
import "./live-roster.css"

type SavedAgent = RuntimeSubagent & { project?: boolean }
type Selection = { kind: "chat" | "saved"; id: string } | "new"
const filters = [
  "All",
  "Running",
  "Needs you",
  "Done",
  "Idle",
  "Paused",
  "Saved",
] as const
type Filter = (typeof filters)[number]
const chatFilter: Record<LiveChat["signal"], Filter> = {
  working: "Running",
  approval: "Needs you",
  error: "Needs you",
  limited: "Needs you",
  paused: "Paused",
  idle: "Idle",
  done: "Done",
}
const chatPageSize = 12

function agentProvider(agent: SavedAgent) {
  const source =
    agent.source && agent.source !== "local"
      ? agent.source
      : agent.id.match(/^(codex|claude|gemini)-agent-/)?.[1]
  return compactModel(agent.model || source, source).icon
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
          {agent ? <AgentMark agent={agent} /> : <Bot aria-hidden="true" />}
          {agent ? agent.name : "New agent"}
        </DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {agent
            ? [
                "@" + agent.id,
                agent.project ? "Project" : "Desktop",
                agent.model,
              ]
                .filter(Boolean)
                .join(" · ")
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

function AgentMark({ agent }: { agent: SavedAgent }) {
  const icon = agentProvider(agent)
  return icon.logo ? (
    <ProviderIcon provider={icon} className="size-4" />
  ) : (
    <span className="roster-initials" aria-hidden="true">
      {agent.name
        .split(/[\s_-]+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0])
        .join("")
        .toUpperCase()}
    </span>
  )
}

function SavedCard({
  agent,
  inspect,
}: {
  agent: SavedAgent
  inspect: (target: HTMLButtonElement) => void
}) {
  return (
    <button
      className="directory-agent"
      type="button"
      aria-haspopup="dialog"
      onClick={(event) => inspect(event.currentTarget)}
    >
      <span className="directory-logo">
        <AgentMark agent={agent} />
      </span>
      <span className="directory-text">
        <strong className="truncate" title={agent.name}>
          {agent.name}
        </strong>
        <span className="truncate" title={"@" + agent.id}>
          @{agent.id}
        </span>
      </span>
      <span className="directory-source" title={agent.sourcePath}>
        {agent.enabled ? (agent.project ? "Project" : "Desktop") : "Disabled"}
      </span>
      {agent.description && (
        <span
          className="directory-description line-clamp-2"
          title={agent.description}
        >
          {agent.description}
        </span>
      )}
      {agent.model && (
        <span className="directory-model truncate">{agent.model}</span>
      )}
      <ChevronRight className="directory-chevron" aria-hidden="true" />
    </button>
  )
}

function ChatCard({
  chat,
  now,
  inspect,
  open,
}: {
  chat: LiveChat
  now: number
  inspect: (target: HTMLButtonElement) => void
  open: () => void
}) {
  const cost = reportedCost([chat])
  const path = chat.worktreePath || chat.path
  const summary =
    chat.work && ![chat.name, chat.project, chat.role, path].includes(chat.work)
      ? chat.work
      : null
  return (
    <article className="directory-chat">
      <button
        type="button"
        className="directory-inspect"
        aria-haspopup="dialog"
        onClick={(event) => inspect(event.currentTarget)}
      >
        <span className="directory-logo">
          <ProviderIcon provider={chat.icon} className="size-[18px]" />
        </span>
        <span className="directory-text">
          <strong className="line-clamp-2" title={chat.name}>
            {chat.name}
          </strong>
          <span className="directory-meta">
            <span className="truncate" title={chat.model}>
              {chat.model}
            </span>
            {chat.role !== "Chat" && <span>{chat.role}</span>}
            {cost && <span>{cost}</span>}
            <time
              dateTime={chat.updatedAt}
              title={new Date(chat.updatedAt).toLocaleString()}
            >
              {now - Date.parse(chat.updatedAt) < 60_000
                ? "Just now"
                : timeAgo(chat.updatedAt)}
            </time>
          </span>
        </span>
        <span className="directory-state" data-signal={chat.signal}>
          <span data-chat-ping={chat.signal} aria-hidden="true" />
          {chat.status}
        </span>
        {summary && (
          <span className="directory-summary truncate" title={summary}>
            {summary}
          </span>
        )}
        <span className="directory-workspace">
          {(chat.project || chat.branch || chat.worktreePath) && (
            <span className="directory-context">
              {chat.project && (
                <span title={chat.path || chat.project}>
                  <FileGlyph name={chat.path || chat.project} root size={15} />
                  <span className="truncate">{chat.project}</span>
                </span>
              )}
              {chat.branch && (
                <span
                  title={
                    (chat.thread?.branch?.trim()
                      ? "Branch "
                      : "Current branch ") + chat.branch
                  }
                >
                  <GitBranch aria-hidden="true" />
                  <span className="truncate">{chat.branch}</span>
                </span>
              )}
              {chat.worktreePath && (
                <span
                  className="directory-worktree"
                  title={"Worktree " + chat.worktreePath}
                >
                  <GitFork aria-hidden="true" />
                  Worktree
                </span>
              )}
            </span>
          )}
          {path && (
            <span className="directory-path truncate" title={path}>
              <bdi>{path}</bdi>
            </span>
          )}
        </span>
      </button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="directory-open"
        aria-label={"Open chat " + chat.name}
        title="Open chat"
        onClick={open}
      >
        <ArrowUpRight />
      </Button>
    </article>
  )
}

function filterRows(
  chats: LiveChat[],
  saved: SavedAgent[],
  filter: Filter,
  query: string
) {
  const term = query.trim().toLowerCase()
  const matches = (...values: (string | null | undefined)[]) =>
    values.some((value) => value?.toLowerCase().includes(term))
  const found = term
    ? chats.filter((chat) =>
        matches(
          chat.name,
          chat.model,
          chat.role,
          chat.work,
          chat.thread?.lastModelId,
          chat.thread?.session?.providerKind,
          chat.status,
          chat.project,
          chat.path,
          chat.branch,
          chat.worktreePath,
          chat.icon.name,
          chat.icon.id,
          chat.worktreePath ? "worktree" : undefined
        )
      )
    : chats
  const agents = term
    ? saved.filter((agent) =>
        matches(
          agent.name,
          "@" + agent.id,
          agent.model,
          agent.description,
          agent.source,
          agent.enabled ? "enabled" : "disabled",
          agent.sourcePath,
          agent.project ? "project" : "desktop"
        )
      )
    : saved
  const counts: Record<Filter, number> = {
    All: found.length + agents.length,
    Running: 0,
    "Needs you": 0,
    Done: 0,
    Idle: 0,
    Paused: 0,
    Saved: agents.length,
  }
  for (const chat of found) counts[chatFilter[chat.signal]]++
  return {
    matchingChats:
      filter === "All"
        ? found
        : found.filter((chat) => chatFilter[chat.signal] === filter),
    matchingAgents: filter === "All" || filter === "Saved" ? agents : [],
    counts,
  }
}

// Older threads may only have a workspace. A branch read today is information
// about that checkout, never evidence of which branch a past turn ran on.
function missingBranchPath(chat: LiveChat) {
  if (chat.thread?.branch?.trim()) return null
  const cwd = resolveThreadRuntimePath(chat.thread)
  // Only ask about local project roots or worktrees. Never probe UNC paths,
  // provider-reported working directories, or a job's inherited parent path.
  return cwd && /^(?:[a-z]:[\\/]|\/(?!\/))/i.test(cwd) ? cwd : null
}

async function currentBranch(cwd: string) {
  try {
    if (!(await isGitRepo(cwd))) return null
    const branch = (await gitListBranches(cwd)).current.trim()
    return branch && branch !== "HEAD" ? branch : null
  } catch {
    // The project may have moved or no longer be registered on this device.
    return null
  }
}

function useRosterRows(
  branches: LiveBranch[],
  agents: SavedAgent[] | undefined,
  {
    desktop,
    filter,
    query,
    limit,
  }: {
    desktop: boolean
    filter: Filter
    query: string
    limit: number
  }
) {
  const [checkouts, setCheckouts] = useState(new Map<string, string | null>())
  const requested = useRef(new Set<string>())
  const chats = useMemo(
    () =>
      branches
        .flatMap((b) => [b, ...b.children])
        .map((row) => {
          const key = normalizeWorkspaceGitKey(missingBranchPath(row))
          return key && checkouts.has(key)
            ? { ...row, branch: checkouts.get(key) ?? undefined }
            : row
        }),
    [branches, checkouts]
  )
  const results = useMemo(
    () => filterRows(chats, agents ?? [], filter, query),
    [agents, chats, filter, query]
  )

  // Only start reads for displayed chats. Finish a lookup even if the user
  // starts typing its branch into the search field while Git is responding.
  useEffect(() => {
    if (!desktop) return
    const seen = requested.current
    for (const row of results.matchingChats.slice(0, limit)) {
      // Completed lookups include unavailable checkouts (null).
      if (seen.size - checkouts.size >= 3) break
      const cwd = missingBranchPath(row)
      const key = normalizeWorkspaceGitKey(cwd)
      if (!key || !cwd || seen.has(key)) continue
      seen.add(key)
      void currentBranch(cwd).then((branch) => {
        if (requested.current !== seen) return
        setCheckouts((previous) => new Map(previous).set(key, branch))
      })
    }
  }, [desktop, results, limit, checkouts])

  function refreshCheckouts() {
    requested.current = new Set()
    setCheckouts(new Map())
  }
  return { ...results, chats, refreshCheckouts }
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
  const [selected, setSelection] = useState<Selection | null>(null)
  const origin = useRef<HTMLButtonElement | null>(null)
  const [filter, select] = useState<Filter>("All")
  const [limit, setLimit] = useState(chatPageSize)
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

  const { chats, matchingChats, matchingAgents, counts, refreshCheckouts } =
    useRosterRows(branches, catalog?.agents, { desktop, filter, query, limit })
  const now = useResumeClock(matchingChats.length > 0, 60_000)

  const chat =
    selected !== "new" && selected?.kind === "chat"
      ? chats.find((item) => item.id === selected.id)
      : undefined
  const agent =
    selected !== "new" && selected?.kind === "saved"
      ? catalog?.agents.find((item) => item.id === selected.id)
      : undefined
  const refresh = () => {
    refreshCheckouts()
    reload((n) => n + 1)
  }
  function inspect(target: HTMLButtonElement, next: Selection) {
    origin.current = target
    setSelection(next)
  }
  function close() {
    setSelection(null)
    // Let the modal release its focus trap before returning to the row.
    const target = origin.current
    requestAnimationFrame(() => target?.focus({ preventScroll: true }))
  }
  const hasRows = chats.length > 0 || !!catalog?.agents.length
  function applyFilter(name: Filter) {
    select(name)
    setLimit(chatPageSize)
  }

  return (
    <section className="live-roster" aria-label="Agents">
      <div className="directory-body">
        <header className="directory-controls">
          <div
            className="directory-filters"
            role="group"
            aria-label="Filter agents"
          >
            {filters.map((name) =>
              name !== "Paused" || counts.Paused || filter === "Paused" ? (
                <Button
                  key={name}
                  variant="ghost"
                  size="sm"
                  aria-pressed={name === filter}
                  onClick={() => applyFilter(name)}
                >
                  {name} <small>{counts[name]}</small>
                </Button>
              ) : null
            )}
          </div>
          <label className="directory-search">
            <Search aria-hidden="true" />
            <Input
              type="search"
              aria-label="Search agents"
              placeholder="Search agents, paths or branches"
              value={query}
              onChange={(e) => {
                search(e.target.value)
                setLimit(chatPageSize)
              }}
            />
          </label>
          <div className="directory-actions">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Refresh agents"
              title="Refresh agents"
              onClick={refresh}
              disabled={!catalog}
            >
              <RefreshCw />
            </Button>
            <div
              className="directory-views"
              role="group"
              aria-label="Agent layout"
            >
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Grid view"
                title="Grid view"
                aria-pressed={!list}
                onClick={() => setList(false)}
              >
                <LayoutGrid />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="List view"
                title="List view"
                aria-pressed={list}
                onClick={() => setList(true)}
              >
                <List />
              </Button>
            </div>
            {desktop && (
              <Button
                size="sm"
                onClick={(event) => inspect(event.currentTarget, "new")}
                disabled={!catalog}
              >
                <Plus /> New agent
              </Button>
            )}
          </div>
        </header>
        {!catalog && <p role="status">Loading agents…</p>}
        {catalog?.error && (
          <p role="alert">
            {catalog.error}{" "}
            <Button size="xs" variant="outline" onClick={refresh}>
              Retry
            </Button>
          </p>
        )}
        {catalog && !counts[filter] && !catalog.error && (
          <div className="live-agent-empty">
            <Bot aria-hidden="true" />
            <h2>{hasRows ? "No matching agents" : "No agents yet"}</h2>
            {hasRows ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  search("")
                  applyFilter("All")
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
        <div className="roster-list" data-list={list}>
          {matchingChats.length > 0 && (
            <section aria-label="Chat activity">
              <h2>
                <MessagesSquare aria-hidden="true" />
                Chat activity <small>{matchingChats.length}</small>
              </h2>
              <div className="directory-results">
                {matchingChats.slice(0, limit).map((item) => (
                  <ChatCard
                    key={item.id}
                    chat={item}
                    now={now}
                    inspect={(target) =>
                      inspect(target, { kind: "chat", id: item.id })
                    }
                    open={() => openFleetThread(item, providers, onClose)}
                  />
                ))}
              </div>
              {matchingChats.length > limit && (
                <Button
                  className="directory-more"
                  size="sm"
                  variant="outline"
                  onClick={() => setLimit((n) => n + chatPageSize)}
                >
                  Show {Math.min(chatPageSize, matchingChats.length - limit)}{" "}
                  more
                </Button>
              )}
            </section>
          )}
          {matchingAgents.length > 0 && (
            <section aria-label="Saved agents">
              <h2>
                <UsersRound aria-hidden="true" />
                Saved agents <small>{matchingAgents.length}</small>
              </h2>
              <div className="directory-results">
                {matchingAgents.map((item) => (
                  <SavedCard
                    key={item.id}
                    agent={item}
                    inspect={(target) =>
                      inspect(target, { kind: "saved", id: item.id })
                    }
                  />
                ))}
              </div>
            </section>
          )}
        </div>
        {!desktop && hasRows && (
          <p>Manage saved agents in the BetterC0de desktop app.</p>
        )}
      </div>
      {chat && (
        <LiveChatDetails
          key={chat.id}
          chat={chat}
          parent={chats.find((row) => row.id === chat.parentThreadId)}
          close={close}
          open={(chat, placement) =>
            openFleetThread(chat, providers, onClose, placement)
          }
        />
      )}
      {(selected === "new" || agent) && (
        <SavedAgentDialog
          agent={agent}
          close={close}
          agents={catalog?.agents ?? []}
          refresh={refresh}
          onNewThread={onNewThread}
        />
      )}
    </section>
  )
}
