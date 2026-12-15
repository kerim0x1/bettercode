import {
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react"
import {
  ArrowUpRight,
  Bot,
  ChevronRight,
  FolderMinus,
  GitBranch,
  GitFork,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react"
import { ProviderIcon } from "@/components/provider-icon"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useCheckoutBranches } from "@/hooks/use-checkout-branches"
import { CompactContext } from "./compact-info"
import type { LiveAgentsProps } from "./live-agents"
import {
  chatFolderPath,
  groupChatFolders,
  type ChatFolder,
} from "./live-chat-folders"
import {
  openFleetThread,
  reportedCost,
  useLiveFleet,
  type LiveBranch,
  type LiveChat,
} from "./live-fleet-data"
import {
  FleetTime,
  missingBranchPath,
  withCheckoutBranch,
} from "./live-fleet-row"
import { LiveChatDetails } from "./live-fleet"
import { FileGlyph } from "./patch-ui"
import "./live-roster.css"

const filters = [
  "All",
  "Running",
  "Needs you",
  "Done",
  "Idle",
  "Paused",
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

function ChatCard({
  chat,
  inspect,
  open,
}: {
  chat: LiveChat
  inspect: (target: HTMLButtonElement) => void
  open: () => void
}) {
  const cost = reportedCost([chat])
  const path = chatFolderPath(chat)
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
            <FleetTime chat={chat} />
          </span>
        </span>
        <span className="directory-stats">
          <span className="directory-state" data-signal={chat.signal}>
            <span data-chat-ping={chat.signal} aria-hidden="true" />
            {chat.status}
          </span>
          {chat.usage && <CompactContext usage={chat.usage} />}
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

function FolderSection({
  folder,
  searchKey,
  children,
}: {
  folder: ChatFolder
  searchKey: string
  children: ReactNode
}) {
  const [collapsedFor, setCollapsedFor] = useState<string | null>(null)
  const collapsed = collapsedFor === searchKey
  const id = useId()
  const { chats, name, path, count } = folder
  return (
    <section
      className="directory-folder"
      style={{ "--chat-count": chats.length } as CSSProperties}
      aria-labelledby={id}
    >
      <h2>
        <button
          id={id}
          type="button"
          className="directory-disclosure"
          aria-expanded={!collapsed}
          aria-controls={id + "-chats"}
          onClick={() => setCollapsedFor(collapsed ? null : searchKey)}
        >
          <ChevronRight className="directory-chevron" aria-hidden="true" />
          {path ? (
            <FileGlyph name={path} expanded={!collapsed} folder size={18} />
          ) : (
            <FolderMinus aria-hidden="true" />
          )}
          <span className="truncate" title={name}>
            {name}
          </span>
          <small>
            {chats.length < count ? chats.length + " of " + count : count}
          </small>
          {path && (
            <span className="directory-path truncate" title={path}>
              <bdi>{path}</bdi>
            </span>
          )}
        </button>
      </h2>
      <div className="directory-results" hidden={collapsed} id={id + "-chats"}>
        {children}
      </div>
    </section>
  )
}

function filterRows(chats: LiveChat[], filter: Filter, query: string) {
  const term = query.trim().toLowerCase().replaceAll("\\", "/")
  const matches = (...values: (string | null | undefined)[]) =>
    values.some((value) =>
      value?.toLowerCase().replaceAll("\\", "/").includes(term)
    )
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
  const counts: Record<Filter, number> = {
    All: found.length,
    Running: 0,
    "Needs you": 0,
    Done: 0,
    Idle: 0,
    Paused: 0,
  }
  for (const chat of found) counts[chatFilter[chat.signal]]++
  return {
    matchingChats:
      filter === "All"
        ? found
        : found.filter((chat) => chatFilter[chat.signal] === filter),
    counts,
  }
}

function useRosterRows(
  branches: LiveBranch[],
  filter: Filter,
  query: string,
  limit: number,
  revision: number
) {
  const rows = useMemo(
    () => branches.flatMap((b) => [b, ...b.children]),
    [branches]
  )
  const initial = useMemo(
    () => filterRows(rows, filter, query),
    [rows, filter, query]
  )
  const checkouts = useCheckoutBranches((known) => {
    const visible =
      query.trim() && known.size
        ? filterRows(
            rows.map((row) => withCheckoutBranch(row, known)),
            filter,
            query
          )
        : initial
    return visible.matchingChats.slice(0, limit).map(missingBranchPath)
  }, revision)
  return useMemo(() => {
    const chats = checkouts.size
      ? rows.map((row) => withCheckoutBranch(row, checkouts))
      : rows
    const results = chats === rows ? initial : filterRows(chats, filter, query)
    return {
      ...results,
      chats,
      folders: groupChatFolders(results.matchingChats, limit),
    }
  }, [rows, initial, checkouts, filter, query, limit])
}

export function LiveRoster({
  providers,
  onClose,
  onNewThread,
}: LiveAgentsProps) {
  const { branches } = useLiveFleet(providers)
  const [revision, reload] = useState(0)
  const [selected, setSelection] = useState<string | null>(null)
  const origin = useRef<HTMLButtonElement | null>(null)
  const [filter, select] = useState<Filter>("All")
  const [limit, setLimit] = useState(chatPageSize)
  const [list, setList] = useState(false)
  const [query, search] = useState("")
  const { chats, matchingChats, folders, counts } = useRosterRows(
    branches,
    filter,
    query,
    limit,
    revision
  )
  const chat = chats.find((item) => item.id === selected)
  function inspect(target: HTMLButtonElement, id: string) {
    origin.current = target
    setSelection(id)
  }
  function close() {
    setSelection(null)
    // Let the modal release its focus trap before returning to the row.
    const target = origin.current
    requestAnimationFrame(() => target?.focus({ preventScroll: true }))
  }
  const hasRows = chats.length > 0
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
              onClick={() => reload((n) => n + 1)}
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
            {hasRows && (
              <Button size="sm" onClick={onNewThread}>
                <Plus /> New chat
              </Button>
            )}
          </div>
        </header>
        {!counts[filter] && (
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
                <p>Start a chat to see its activity by working folder.</p>
                <Button size="sm" onClick={onNewThread}>
                  <Plus /> New chat
                </Button>
              </>
            )}
          </div>
        )}
        {folders.length > 0 && (
          <section
            className="directory-groups"
            data-list={list}
            aria-label="Chat activity"
          >
            {folders.map((folder) => (
              <FolderSection
                key={folder.key}
                folder={folder}
                searchKey={filter + "/" + query}
              >
                {folder.chats.map((item) => (
                  <ChatCard
                    key={item.id}
                    chat={item}
                    inspect={(target) => inspect(target, item.id)}
                    open={() => openFleetThread(item, providers, onClose)}
                  />
                ))}
              </FolderSection>
            ))}
          </section>
        )}
        {matchingChats.length > limit && (
          <Button
            className="directory-more"
            size="sm"
            variant="outline"
            onClick={() => setLimit((n) => n + chatPageSize)}
          >
            Show {Math.min(chatPageSize, matchingChats.length - limit)} more
          </Button>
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
    </section>
  )
}
