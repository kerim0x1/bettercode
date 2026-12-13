import {
  createContext,
  memo,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import { EllipsisIcon } from "lucide-react"
import type { ChatThread } from "@betterc0de/schema"
import { AttentionBadge } from "@/components/attention/attention-badge"
import { CompareMarker } from "@/components/chat/compare-group"
import { ProviderIcon } from "@/components/provider-icon"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { MENU_PANEL, MENU_WIDTH_MD } from "@/components/ui/menu-chrome"
import { useCheckoutBranches } from "@/hooks/use-checkout-branches"
import { checkoutKey } from "@/lib/checkout-path"
import { useChatStore } from "@/lib/chat-store"
import { lastRecordedModelId } from "@/lib/chat/pure-helpers"
import { formatRunningElapsed } from "@/lib/chat/running-selectors"
import { useLiveElapsedMs } from "@/components/chat/live-elapsed-time"
import { useVisibilityInterval } from "@/hooks/use-visibility-interval"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import { useThreadPullRequest } from "@/lib/thread-pull-request"
import { affectUI } from "@/lib/ui-preview"
import { cn } from "@/lib/utils"
import {
  compactModel,
  shortAgo,
  ThreadMeta,
  type CompactWorkspace,
} from "@/preview/compact-info"
import { StatusPing, useThreadStatus } from "@/preview/status-ping"
import {
  ChatBackMark,
  ChatDraftMark,
  ChatJumpHint,
  ROW_FOCUS_CLASS,
  SELECTED_ROW_CLASS,
  useChatHasDraft,
  useChatJumpSlot,
  useChatRowBehavior,
  useClearBackWhenActive,
} from "./chat-row-behavior"
import { PullRequestBadge, CompactThreadDetails } from "./thread-row-status"

const Branches = createContext<ReadonlyMap<string, string>>(new Map())

const Clock = createContext(0)

/** Reuse the keyboard order to watch only rows in open sections. The shared
 * checkout reader handles invalidations and deduplication for the entire list. */
export function SidebarCheckouts({
  threads,
  orderKey,
  children,
}: {
  threads: readonly ChatThread[]
  orderKey: string
  children: ReactNode
}) {
  const paths = useMemo(() => {
    if (!affectUI || !orderKey) return []
    const visible = new Set(orderKey.split("\n"))
    const paths = new Set<string>()
    for (const thread of threads) {
      if (!visible.has(thread.id) || thread.branch?.trim()) continue
      const path = resolveThreadRuntimePath(thread)
      if (path) paths.add(path)
    }
    return [...paths]
  }, [threads, orderKey])
  const branches = useCheckoutBranches(paths)
  const [now, setNow] = useState(Date.now)
  useVisibilityInterval(() => setNow(Date.now()), 60_000, {
    enabled: affectUI,
    runOnVisible: true,
  })
  return (
    <Branches.Provider value={branches}>
      <Clock.Provider value={now}>{children}</Clock.Provider>
    </Branches.Provider>
  )
}

function useRowWorkspace(thread: ChatThread): CompactWorkspace {
  const branches = useContext(Branches)
  const path = resolveThreadRuntimePath(thread)
  const recorded = thread.branch?.trim()
  const branch = recorded || (path && branches.get(checkoutKey(path)))
  const worktreePath = thread.worktreePath?.trim()
  return {
    projectName: thread.projectName?.trim(),
    projectPath:
      thread.projectPath?.trim() ||
      (!worktreePath && thread.session?.cwd?.trim()) ||
      "",
    worktreePath,
    branch,
    currentBranch: !recorded && !!branch,
  }
}

function useRowModel(thread: ChatThread) {
  const streamModel = useChatStore((s) => {
    const stream = s.streamingByThread[thread.id]
    return stream?.isStreaming ? stream.streamingModelId : null
  })
  const settings = useChatStore((s) => s.settingsByThread[thread.id])
  return useMemo(() => {
    const modelId =
      streamModel ||
      lastRecordedModelId(thread) ||
      settings?.selectedModel ||
      thread.settings?.selectedModel
    const provider =
      thread.session?.providerKind ||
      settings?.selectedProviderId ||
      thread.settings?.selectedProviderId
    return compactModel(modelId, provider)
  }, [thread, streamModel, settings])
}

/** One shared minute tick for ages, a visibility-aware clock only for a
 * working turn with a known start. Reopening a folder never resets it. */
function RowTime({
  thread,
  signal,
  detail = false,
}: {
  thread: ChatThread
  signal: ReturnType<typeof useThreadStatus>
  detail?: boolean
}) {
  const now = useContext(Clock)
  const { status, label, startedAt } = signal
  const elapsed = useLiveElapsedMs(startedAt, status === "working", 1000)
  const value =
    elapsed !== null
      ? formatRunningElapsed(0, elapsed)
      : shortAgo(thread.updatedAt, now)
  if (detail)
    return (
      <>
        {label}
        {value && " · " + value}
      </>
    )
  return (
    <time
      className={cn(
        "min-w-5 text-right text-[10.5px] leading-4 whitespace-nowrap tabular-nums",
        status === "working"
          ? "text-[var(--ping-running)]"
          : "text-sidebar-foreground/70"
      )}
      dateTime={elapsed !== null ? undefined : thread.updatedAt}
    >
      {value}
    </time>
  )
}

/** The folder tree and task feed own their hierarchy and menu commands.
 * The metadata and row interactions stay the same in every layout. */
export const SidebarChatRow = memo(function SidebarChatRow({
  thread,
  variant,
  guided,
  settled,
  back = false,
  toggle,
  menu,
  openThread,
}: {
  thread: ChatThread
  variant: "folders" | "compact" | "cards"
  guided?: boolean
  settled?: boolean
  back?: boolean
  toggle?: ReactNode
  menu: ReactNode
  openThread: (id: string, title?: string) => void
}) {
  const { id, title } = thread
  const active = useChatStore((s) => s.activeThreadId === id)
  const signal = useThreadStatus(thread)
  const model = useRowModel(thread)
  const workspace = useRowWorkspace(thread)
  // Keep PR attribution tied to the chat's recorded branch, even if the
  // checkout is now on a different branch.
  const pullRequest = useThreadPullRequest(
    workspace.projectPath || workspace.worktreePath,
    thread.branch
  )
  const { selected, menuOpen, setMenuOpen, menuPosition, hoverCard, rowProps } =
    useChatRowBehavior({ threadId: id, title, openThread })
  const draft = useChatHasDraft(id)
  const slot = useChatJumpSlot(id)
  useClearBackWhenActive(id, active, back)
  const card = variant === "cards" && !settled
  const path = workspace.worktreePath || workspace.projectPath
  const label = title?.replace(/^\[Swarm:[^\]]+\]\s*/, "") || "New Task"

  return (
    <HoverCard openDelay={450} closeDelay={80} {...hoverCard}>
      <HoverCardTrigger asChild>
        <div
          {...rowProps}
          data-sidebar-chat={
            card ? "cards" : variant === "folders" ? "folders" : "compact"
          }
          className={cn(
            "group relative grid min-w-0 shrink-0 cursor-pointer gap-x-2 gap-y-0.5 motion-safe:transition-colors motion-safe:duration-100",
            card
              ? "grid-cols-[16px_minmax(0,1fr)] rounded-xl border border-sidebar-border px-2.5 py-2"
              : "grid-cols-[14px_minmax(0,1fr)] rounded-md py-1 pr-1.5 pl-2",
            ROW_FOCUS_CLASS,
            selected
              ? SELECTED_ROW_CLASS
              : active
                ? "bg-sidebar-foreground/[0.075]"
                : "hover:bg-sidebar-foreground/[0.045]"
          )}
        >
          <span
            className={cn(
              "flex h-4 items-center",
              guided && "relative bg-sidebar"
            )}
          >
            <ProviderIcon
              provider={model.icon}
              className={card ? "size-4" : "size-3.5"}
            />
          </span>
          <div className="flex min-w-0 items-start gap-1.5">
            <span
              className={cn(
                "min-w-0 flex-1 leading-4 group-hover:text-sidebar-foreground",
                card
                  ? "line-clamp-2 text-[12.5px] [overflow-wrap:anywhere]"
                  : "truncate text-[12px]",
                active || card
                  ? "font-medium text-sidebar-foreground"
                  : settled
                    ? "text-sidebar-foreground/70"
                    : "text-sidebar-foreground/90"
              )}
            >
              {label}
            </span>
            {toggle}
            <CompareMarker threadId={id} />
            {back && <ChatBackMark />}
            {draft && <ChatDraftMark />}
            <AttentionBadge threadId={id} />
            <span className="relative grid shrink-0 place-items-end">
              {slot !== null ? (
                <ChatJumpHint slot={slot} />
              ) : (
                <RowTime thread={thread} signal={signal} />
              )}
              <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`${label} actions`}
                    className="absolute top-1/2 right-0 size-5 -translate-y-1/2 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <EllipsisIcon className="size-3" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  side="right"
                  {...menuPosition}
                >
                  {menu}
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
            <StatusPing status={signal.status} label={signal.label} />
          </div>
          <ThreadMeta
            thread={thread}
            workspace={workspace}
            name={model.name}
            pr={pullRequest && <PullRequestBadge pullRequest={pullRequest} />}
          />
          {card && path && (
            <bdi
              className="col-start-2 truncate text-left font-mono text-[10px] text-sidebar-foreground/70"
              dir="rtl"
            >
              <bdi>{path}</bdi>
            </bdi>
          )}
        </div>
      </HoverCardTrigger>
      <HoverCardContent
        side="right"
        align="start"
        sideOffset={10}
        collisionPadding={12}
        className={cn(MENU_PANEL, MENU_WIDTH_MD)}
        onClick={(event) => event.stopPropagation()}
      >
        <CompactThreadDetails
          model={model}
          thread={thread}
          workspace={workspace}
          pullRequest={pullRequest}
          activity={<RowTime thread={thread} signal={signal} detail />}
        />
      </HoverCardContent>
    </HoverCard>
  )
})
