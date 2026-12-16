import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react"
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FolderMinus,
  Info,
  MessageSquare,
  Plus,
  Sparkles,
} from "lucide-react"
import { ProviderIcon } from "@/components/provider-icon"
import { ComposerOrchestrationMenu } from "@/components/chat/composer-orchestration"
import { AutonomousStatusBar } from "@/components/chat/autonomous-status-bar"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { useProviders } from "@/hooks/use-providers"
import { resumeAutonomousRun } from "@/lib/chat/autonomy-controls"
import { useChatStore, useThreadActivities } from "@/lib/chat-store"
import { resolveComposerPreferences } from "@/lib/composer-settings"
import { usePreferencesStore } from "@/lib/preferences-store"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import { isRemoteRuntime } from "@/services/backend/runtime"
import { Connections } from "./fleet-connections"
import { groupChatFolders } from "./live-chat-folders"
import { FileGlyph } from "./patch-ui"
import { ContextUsageDetails, WorkspaceDetails } from "./compact-info"
import {
  FleetChatButton,
  FleetTime,
  fleetWorkspace,
  useFleetRows,
} from "./live-fleet-row"
import {
  openFleetThread,
  reportedCost,
  toggleBranch,
  useLiveFleet,
  type LiveBranch,
  type LiveChat,
} from "./live-fleet-data"
import type { LiveAgentsProps } from "./live-agents"
import "./fleet.css"

const tones = {
  working: "running",
  approval: "waiting",
  error: "failed",
  limited: "waiting",
  done: "done",
  paused: "stopped",
  idle: "queued",
} as const

function Identity({ chat }: { chat: LiveChat }) {
  return (
    <span className="fleet-identity">
      <span className="source-mark grid shrink-0 place-items-center">
        <ProviderIcon provider={chat.icon} />
      </span>
      <span>
        <strong>{chat.name}</strong>
        <small>
          {chat.role} · {chat.model}
        </small>
      </span>
      <span className="fleet-status" data-status={tones[chat.signal]}>
        <span data-chat-ping={chat.signal} aria-hidden="true" />
        {chat.status} · <FleetTime chat={chat} />
      </span>
    </span>
  )
}

function Card({ chat }: { chat: LiveChat | LiveBranch }) {
  const main = "children" in chat
  const cost = reportedCost(main ? [chat, ...chat.children] : [chat])
  const assignment =
    chat.work !== chat.project && chat.work !== chat.role
      ? chat.work
      : chat.worktreePath || chat.path
  const summary = main && chat.children.length ? chat.summary : null
  return (
    <>
      {(summary || assignment) && (
        <span className="fleet-assignment">
          {summary && (
            <span className="shrink-0">
              {summary}
              {assignment && " ·"}
            </span>
          )}
          {assignment && <span>{assignment}</span>}
        </span>
      )}
      <span className="fleet-meta">
        <span className="fleet-status" data-status={tones[chat.signal]}>
          {chat.status}
        </span>
        <span className="truncate">{chat.role}</span>
        {cost && <b title="Latest reported costs">{cost}</b>}
      </span>
    </>
  )
}

/** Inspect the same agent settings and autonomous run the composer owns.
 * Decisions requiring permission stay in the worker's own chat. */
function AgentControls({ chat }: { chat: LiveChat }) {
  const path = resolveThreadRuntimePath(chat.thread)
  const providers = useProviders(path)
  const settings = useChatStore((s) => s.settingsByThread[chat.id])
  const run = useChatStore((s) => s.autonomyByThread[chat.id])
  const selection = resolveComposerPreferences(usePreferencesStore(), settings)
  const provider = providers.find((p) => p.id === selection.selectedProviderId)
  const model = provider?.models.find((m) => m.id === selection.selectedModel)
  const streaming = useChatStore(
    (s) => !!s.streamingByThread[chat.id]?.isStreaming
  )
  return (
    <>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="truncate">Orchestration</span>
        <ComposerOrchestrationMenu
          threadId={chat.id}
          currentProvider={provider}
          providers={providers}
          isStreaming={streaming || !!chat.thread?.session?.activeTurnId}
          currentModelName={model?.name || selection.selectedModel}
        />
      </div>
      {run && (
        <AutonomousStatusBar
          threadId={chat.id}
          autonomousMode
          autonomousStatus={run.status}
          autonomousIterations={run.iterations}
          autonomousMaxIterations={run.maxIterations}
          autonomousTask={run.tasks.find((task) => !task.done)?.text ?? null}
          autonomousTaskList={run.tasks}
          autonomousTimeBudgetMin={run.timeBudgetMin}
          autonomousStartedAt={run.startedAt}
          autonomousStopReason={run.stopReason}
          onResume={() =>
            resumeAutonomousRun(chat.id, {
              ...selection,
              modelId: selection.selectedModel,
              provider,
              projectPath: path,
              appMode: "agent",
            })
          }
        />
      )}
    </>
  )
}

export function LiveChatDetails({
  chat,
  close,
  open,
  parent,
}: {
  chat: LiveChat
  close: () => void
  open: (item: LiveChat, placement?: "right") => void
  parent?: LiveChat
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const native = chat.nativeSubagent
  const activities = useThreadActivities(native ? null : chat.id)
  const loaded = useChatStore((s) =>
    native ? true : s.activitiesLoadedByThread[chat.id]
  )
  useEffect(() => {
    if (native) return
    void useChatStore.getState().hydrateThreadActivities(chat.id)
  }, [chat.id, native])
  const recent = native
    ? native.nestedTools.slice(-6).map((step) => ({
        id: step.id,
        summary: `${step.name} · ${step.state}`,
      }))
    : activities.filter((activity) => activity.summary?.trim()).slice(-6)
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close()
      }}
    >
      <DialogContent
        className="fleet-detail fleet-chat-detail"
        onOpenAutoFocus={(event) => {
          if (!title.current) return
          event.preventDefault()
          title.current.focus({ preventScroll: true })
        }}
      >
        <DialogTitle ref={title} tabIndex={-1}>
          <Identity chat={chat} />
        </DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {chat.project && chat.project !== chat.work && <>{chat.project} · </>}
          {chat.work}
        </DialogDescription>
        <div className="compact-details empty:hidden">
          <ContextUsageDetails usage={chat.usage ?? null} />
          {(chat.project || chat.path || chat.branch || chat.worktreePath) && (
            <WorkspaceDetails copyable {...fleetWorkspace(chat)} />
          )}
        </div>
        {chat.role !== "Sub Agent" && !isRemoteRuntime() && (
          <AgentControls chat={chat} />
        )}
        {chat.job?.role && (
          <p className="text-xs wrap-anywhere text-muted-foreground">
            {chat.job.role}
          </p>
        )}
        {parent && (
          <Button
            variant="link"
            size="xs"
            className="min-w-0 justify-start"
            onClick={() => open(parent)}
          >
            <span className="truncate">
              {chat.role === "Sub Agent" ? "Orchestrator" : "Parent chat"} ·{" "}
              {parent.name}
            </span>
          </Button>
        )}
        {recent.length > 0 ? (
          <ol aria-label="Recent activity">
            {recent.map((a) => (
              <li key={a.id} className="wrap-anywhere">
                <Activity aria-hidden="true" />
                <span className="line-clamp-3">{a.summary}</span>
              </li>
            ))}
          </ol>
        ) : (
          !loaded && (
            <span role="status" className="text-xs text-muted-foreground">
              Loading activity…
            </span>
          )
        )}
        <footer>
          <Button size="sm" onClick={() => open(chat)}>
            <MessageSquare />
            {native
              ? "Inspect in chat"
              : chat.signal === "approval"
                ? "Review in chat"
                : "Open chat"}
          </Button>
          {!native && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => open(chat, "right")}
            >
              <Columns2 /> Open to the right
            </Button>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  )
}

const pageSize = 6

export function LiveFleet({
  providers,
  onNewThread,
  onClose,
}: LiveAgentsProps) {
  const { branches, expanded, status } = useLiveFleet(providers)
  const [query, search] = useState("")
  const [selected, inspect] = useState<string | null>(null)
  const [page, changePage] = useState(0)
  const leads = useRef<Array<HTMLButtonElement | null>>([])
  const origin = useRef<HTMLButtonElement | null>(null)
  // Group only leads, before pagination. Workers follow their lead even
  // when they have their own checkout or the folder spans multiple pages.
  const ordered = useMemo(
    () => groupChatFolders(branches).flatMap((folder) => folder.chats),
    [branches]
  )
  const filtered = useFleetRows(
    ordered,
    expanded,
    query,
    page,
    pageSize,
    selected
  )
  const rows = filtered.flatMap((b) => [b, ...b.children])
  const count = Math.max(1, Math.ceil(filtered.length / pageSize))
  const current = Math.min(page, count - 1)
  const shown = filtered.slice(current * pageSize, (current + 1) * pageSize)
  const branch = shown.find((b) => b.id === expanded && b.children.length)
  const folders = groupChatFolders(filtered)
  const cost = reportedCost(rows)
  const selectedChat = rows.find((row) => row.id === selected)
  const totalWorkers = rows.filter((item) => item.role === "Sub Agent").length
  const open = (item: LiveChat, placement?: "right") =>
    openFleetThread(item, providers, onClose, placement)
  // Follow disclosure changes from the sidebar, without resetting pagination
  // on every status update or chat rename.
  const expandedIndex = filtered.findIndex((b) => b.id === expanded)
  useEffect(() => {
    if (expandedIndex >= 0) changePage(Math.floor(expandedIndex / pageSize))
  }, [expanded, expandedIndex])

  function show(item: LiveChat, target: HTMLButtonElement) {
    origin.current = target
    if (item.parentThreadId) toggleBranch(item.parentThreadId)
    inspect(item.id)
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const target = {
      ArrowDown: (index + 1) % shown.length,
      ArrowUp: (index + shown.length - 1) % shown.length,
      Home: 0,
      End: shown.length - 1,
    }
    if (!Object.hasOwn(target, event.key)) return
    event.preventDefault()
    leads.current[target[event.key as keyof typeof target]]?.focus()
  }

  function renderLead(lead: LiveBranch, row: number, height: number) {
    // Arrow keys follow every lead on this page. Connector coordinates
    // remain local to the folder containing this team.
    const index = shown.indexOf(lead)
    const active = branch === lead
    return (
      <Fragment key={lead.id}>
        <div className="fleet-root" style={{ gridRow: row + 1 }}>
          <FleetChatButton
            chat={lead}
            className="fleet-card fleet-lead"
            ref={(el) => {
              leads.current[index] = el
            }}
            aria-expanded={lead.children.length ? active : undefined}
            aria-controls={active ? "fleet-children" : undefined}
            aria-haspopup={!lead.children.length ? "dialog" : undefined}
            onKeyDown={(e) => navigate(e, index)}
            onClick={(e) =>
              lead.children.length
                ? toggleBranch(active ? null : lead.id)
                : show(lead, e.currentTarget)
            }
          >
            <Card chat={lead} />
          </FleetChatButton>
          {lead.children.length > 0 && (
            <button
              className="fleet-open-chat"
              style={{ right: "2.3rem" }}
              title="Inspect lead"
              aria-label={"Inspect " + lead.name}
              onClick={(e) => show(lead, e.currentTarget)}
            >
              <Info />
            </button>
          )}
          <button
            className="fleet-open-chat"
            title="Open chat"
            aria-label={"Open " + lead.name + " chat"}
            onClick={() => open(lead)}
          >
            <MessageSquare />
          </button>
        </div>
        {active && (
          <>
            <Connections
              index={row}
              count={height}
              tasks={lead.children.map((c) => ({
                id: c.id,
                status: tones[c.signal],
              }))}
            />
            <section id="fleet-children" aria-label={lead.name + " chats"}>
              {lead.children.map((child) => (
                <FleetChatButton
                  key={child.id}
                  chat={child}
                  className="fleet-card fleet-child"
                  data-status={tones[child.signal]}
                  aria-haspopup="dialog"
                  onClick={(e) => show(child, e.currentTarget)}
                >
                  <Card chat={child} />
                </FleetChatButton>
              ))}
            </section>
          </>
        )}
      </Fragment>
    )
  }

  return (
    <section className="fleet-page" data-live-board="" aria-label="Agent fleet">
      <div className="fleet-content">
        <div className="fleet-heading">
          <h1>
            <Sparkles aria-hidden="true" /> Fleet
          </h1>
          <span className="fleet-count">
            {rows.length} {rows.length === 1 ? "chat" : "chats"} /{" "}
            {totalWorkers} {totalWorkers === 1 ? "Sub Agent" : "Sub Agents"}
          </span>
          <div className="fleet-stats" aria-live="polite">
            <span>
              {rows.filter((row) => row.signal === "working").length} running
            </span>
            {(["approval", "error"] as const).map((signal) => {
              const issues = rows.filter((item) => item.signal === signal)
              return (
                issues.length > 0 && (
                  <button
                    key={signal}
                    data-status={tones[signal]}
                    onClick={(e) => show(issues[0]!, e.currentTarget)}
                  >
                    {issues.length}{" "}
                    {signal === "approval"
                      ? issues.length === 1
                        ? "needs input"
                        : "need input"
                      : "failed"}
                  </button>
                )
              )
            })}
          </div>
          {cost && <strong title="Latest reported costs">{cost}</strong>}
        </div>
        <div className="mb-3 flex items-center gap-2">
          <Input
            type="search"
            className="h-8 min-w-0 flex-1 text-xs"
            placeholder="Find a chat, model, project or branch"
            aria-label="Search fleet"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              changePage(0)
            }}
          />
          <Button size="sm" onClick={onNewThread}>
            <Plus /> New chat
          </Button>
        </div>
        {status.error && (
          <p role="alert" className="mb-3 text-xs text-muted-foreground">
            {status.error}{" "}
            <Button size="xs" variant="ghost" onClick={status.refresh}>
              Retry
            </Button>
          </p>
        )}
        {!shown.length ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {query
              ? "No matching chats."
              : "Start a chat. Choose Orchestration in the composer to let your main model delegate tasks."}
          </p>
        ) : (
          <div className="fleet-groups" data-folded={!branch}>
            {folders.map((folder) => {
              const members = folder.chats.filter((chat) =>
                shown.includes(chat)
              )
              if (!members.length) return null
              const children =
                branch && members.includes(branch) ? branch.children : []
              const height = Math.max(members.length, children.length)
              const offset = Math.floor((height - members.length) / 2)
              return (
                <section
                  key={folder.key}
                  className="fleet-folder"
                  aria-label={folder.path || folder.name}
                >
                  <h2>
                    {folder.path ? (
                      <FileGlyph name={folder.path} folder expanded size={18} />
                    ) : (
                      <FolderMinus aria-hidden="true" size={16} />
                    )}
                    <strong className="truncate" title={folder.name}>
                      {folder.name}
                    </strong>
                    <small>
                      {members.length < folder.count
                        ? members.length + " of " + folder.count
                        : folder.count}
                    </small>
                    {folder.path && (
                      <bdi className="truncate" title={folder.path}>
                        {folder.path}
                      </bdi>
                    )}
                  </h2>
                  <div
                    className="fleet-board"
                    data-folded={!branch}
                    style={{ "--fleet-count": height } as CSSProperties}
                  >
                    {members.map((lead, row) =>
                      renderLead(lead, row + offset, height)
                    )}
                  </div>
                </section>
              )
            })}
          </div>
        )}
        {count > 1 && (
          <div className="mt-2 flex items-center justify-center gap-3 text-xs text-muted-foreground">
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={!current}
              aria-label="Previous chats"
              onClick={() => changePage(current - 1)}
            >
              <ChevronLeft />
            </Button>
            {current + 1} / {count}
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={current === count - 1}
              aria-label="Next chats"
              onClick={() => changePage(current + 1)}
            >
              <ChevronRight />
            </Button>
          </div>
        )}
      </div>
      {selectedChat && (
        <LiveChatDetails
          key={selectedChat.id}
          chat={selectedChat}
          parent={rows.find((item) => item.id === selectedChat.parentThreadId)}
          close={() => {
            inspect(null)
            origin.current?.focus()
          }}
          open={open}
        />
      )}
    </section>
  )
}
