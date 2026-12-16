import { shortAgo } from "@/preview/compact-info"
import { compactStatus } from "@/preview/compact-status"
import { lastRecordedModelId } from "@/lib/chat/pure-helpers"
import { affectUI } from "@/lib/ui-preview"
import { copyText } from "@/lib/clipboard"
import { Fragment, memo, useCallback, useEffect, type ReactNode } from "react"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  Clock3Icon,
  EllipsisIcon,
  GitBranchIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/kibo-ui/spinner"
import { AttentionBadge } from "@/components/attention/attention-badge"
import { CompareMarker } from "@/components/chat/compare-group"
import { useChatStore, useSidebarThreads } from "@/lib/chat-store"
import { usePrompt } from "@/components/dialogs/prompt-provider"
import {
  useThreadIsRunning,
  useThreadRunningElapsed,
} from "@/lib/chat/running-selectors"
import { isLimitedNow } from "@/lib/chat-resume"
import {
  useChatResumeStore,
  useThreadLimitLabel,
} from "@/lib/chat-resume-store"
import { useSettingsStore } from "@/lib/settings-store"
import { archiveChatDialog, runThreadAction } from "@/lib/thread-confirm"
import {
  matchesChatSearch,
  shouldShowThreadInSidebar,
} from "@/lib/sidebar-thread-visibility"
import { builtinProviders } from "@/lib/builtin-providers"
import { getModelInfo } from "@/lib/get-model-info"
import { logoNeedsDarkInvert } from "@/lib/logo-invert"
import type { ChatThread } from "@betterc0de/schema"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { MENU_PANEL, MENU_WIDTH_MD } from "@/components/ui/menu-chrome"
import { useThreadPullRequest } from "@/lib/thread-pull-request"
import type { GitPullRequest } from "@/services/backend/gitApi"
import { useAttentionStore, useThreadAttention } from "@/lib/attention-store"
import {
  PullRequestBadge,
  ThreadDetailsCard,
  ThreadStatusGlyph,
} from "@/components/sidebar/thread-row-status"
import { archiveChats, deleteChats } from "@/lib/chat-list-actions"
import {
  openChatFromList,
  publishChatListOrder,
  releaseChatListOrder,
} from "@/lib/chat-list-nav"
import { useChatSelectionStore } from "@/lib/chat-list-selection"
import { partitionChatList } from "@/lib/chat-list-sections"
import { usePendingDeletesStore } from "@/lib/pending-thread-deletes"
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
  useSnoozeWakeTick,
} from "@/components/sidebar/chat-row-behavior"
import { ChatRowActions } from "./chat-row-actions"
import { NativeSubagentRow } from "./native-subagent-row"
import { SidebarChatRow, SidebarCheckouts } from "./sidebar-chat-row"
import { useNativeSubagentsByThread } from "@/lib/native-subagents"
import { ChatBulkBar } from "@/components/sidebar/chat-bulk-bar"
import { PinnedChats } from "@/components/sidebar/pinned-chats"
import { SnoozedSection } from "@/components/sidebar/snoozed-section"
import {
  buildChatTree,
  chatTreeDescendants,
  isChatBranchOpen,
  useChatTreeExpansion,
} from "@/lib/chat-tree"
import { isUserFork } from "@/lib/thread-branching"

/** Both task layouts are flat across projects, including personally filed
 * chats. Only the user's pins and the agent hierarchy have distinct places. */
const NO_IDS: ReadonlySet<string> = new Set()

type ChatState = ReturnType<typeof useChatStore.getState>

/** Ids of chats streaming here, as one string, so the list re-renders only
 *  when a chat starts or stops, not on every streamed token. */
function streamingThreadIdsKey(state: ChatState): string {
  return Object.keys(state.streamingByThread)
    .filter((id) => state.streamingByThread[id]?.isStreaming)
    .sort()
    .join("\n")
}

/** Ids of chats with an unsent draft, as one string (see above). */
function draftThreadIdsKey(state: ChatState): string {
  return Object.keys(state.draftsByThread)
    .filter((id) => (state.draftsByThread[id]?.trim().length ?? 0) > 0)
    .sort()
    .join("\n")
}

/** Ids of chats waiting for an answer, as one string (see above). */
function waitingThreadIdsKey(
  state: ReturnType<typeof useAttentionStore.getState>
): string {
  return Object.keys(state.byThread).sort().join("\n")
}

function idSet(key: string): Set<string> {
  return new Set(key ? key.split("\n") : [])
}

/** Read activity before filtering. The provider can start work before a
 * placeholder has a saved message or a local stream, including on reconnect. */
function useVisibleTasks(search: string) {
  const query = search.trim().toLowerCase()
  const { threads, messagesLoadedByThread } = useSidebarThreads(Boolean(query))
  const archivedIds = new Set(useSettingsStore((s) => s.archivedThreadIds))
  const deletedIds = usePendingDeletesStore((s) => s.hidden)
  const draftIds = idSet(useChatStore(draftThreadIdsKey))
  const runningIds = idSet(useChatStore(streamingThreadIdsKey))
  const waitingIds = idSet(useAttentionStore(waitingThreadIdsKey))
  const autonomy = useChatStore((s) => s.autonomyByThread)
  const resumes = useChatResumeStore((s) => s.byThread)
  const now = Date.now()
  const shown = threads.filter((thread) => {
    const { id, title } = thread
    if (
      title?.startsWith("__inline-edit-") ||
      deletedIds[id] ||
      archivedIds.has(id)
    )
      return false
    if (!matchesChatSearch(thread, query)) return false

    const run = autonomy[id]
    if (
      thread.session?.activeTurnId ||
      thread.session?.status === "running" ||
      run ||
      thread.autonomy
    ) {
      // Match the row's status, including a newer completion after a stale session.
      const status = compactStatus({
        thread: run ? { ...thread, autonomy: run } : thread,
      })
      if (status === "working") runningIds.add(id)
    }
    // A provider hold keeps the run active but isn't a user request. A
    // pending approval wakes a snoozed chat immediately, a usage limit doesn't.
    if (isLimitedNow(resumes[id], now)) runningIds.add(id)
    return (
      runningIds.has(id) ||
      waitingIds.has(id) ||
      draftIds.has(id) ||
      shouldShowThreadInSidebar(thread, messagesLoadedByThread[id] === true)
    )
  })
  return { threads, shown, runningIds, waitingIds, now }
}

/** Provider logo + label for a thread's session provider kind (fallback when
 *  no concrete model is known). */
function providerPresentation(providerKind?: string | null): {
  logo: string
  label: string
} {
  const key = (providerKind ?? "").toLowerCase()
  const match = builtinProviders.find(
    (p) => (p.providerKind ?? p.id).toLowerCase() === key
  )
  return { logo: match?.logo ?? "", label: match?.name ?? "" }
}

/** Logo and name of the thread's model for a row's meta line. The logo
 *  already says Claude, so "Opus 5.5" leaves the branch more room. */
function modelPresentation(
  modelId?: string,
  providerKind?: string | null
): { logo: string; name: string } {
  const modelInfo = getModelInfo(modelId)
  const provider = providerPresentation(providerKind)
  return {
    logo: modelInfo?.logo || provider.logo,
    name: modelInfo
      ? modelInfo.name.replace(/^Claude (?=[A-Z])/, "")
      : provider.label,
  }
}

/** Keep the meaningful tail of a path (…/parent/project), ~2 trailing
 *  segments, so the working directory reads at a glance in a narrow column. */
function shortPath(path?: string | null): string | null {
  if (!path) return null
  const segments = path.replace(/\\/g, "/").replace(/\/+$/, "").split("/")
  const clean = segments.filter(Boolean)
  if (clean.length === 0) return null
  const tail = clean.slice(-2).join("/")
  return clean.length > 2 ? `…/${tail}` : tail
}

export const SidebarTaskList = memo(function SidebarTaskList({
  search = "",
  variant = "cards",
  onConfirm,
}: {
  search?: string
  /** Task cards or denser compact rows. */
  variant?: "cards" | "compact"
  onConfirm?: (opts: {
    title: string
    description: string
    action: () => void
  }) => void
}) {
  const { threads, shown, runningIds, waitingIds, now } =
    useVisibleTasks(search)
  const nativeByThread = useNativeSubagentsByThread(shown)
  const settingsByThread = useChatStore((s) => s.settingsByThread)
  const pinnedThreadIds = useSettingsStore((s) => s.pinnedThreadIds)
  const snoozedThreads = useSettingsStore((s) => s.snoozedThreads)
  const prompt = usePrompt()
  const compact = variant === "compact"
  useSnoozeWakeTick(snoozedThreads)

  const handleRename = useCallback(
    async (threadId: string, currentTitle: string) => {
      const newTitle = await prompt({
        title: "Rename chat",
        inputLabel: "Chat title",
        defaultValue: currentTitle,
        confirmLabel: "Rename",
      })
      if (newTitle && newTitle.trim()) {
        useChatStore.getState().updateThreadTitle(threadId, newTitle.trim())
      }
    },
    [prompt]
  )

  const handleShare = useCallback((threadId: string) => {
    const thread = useChatStore
      .getState()
      .threads.find((t) => t.id === threadId)
    if (!thread) return
    const content = thread.messages
      .map((m) => {
        const role =
          m.role === "user"
            ? "User"
            : m.role === "assistant"
              ? "Assistant"
              : "System"
        return `[${role}]\n${m.content}`
      })
      .join("\n\n---\n\n")
    const header = `Thread: ${thread.title}\nProject: ${thread.projectName}\nDate: ${thread.createdAt}\n\n`
    copyText(header + content)
  }, [])

  const handleArchive = useCallback(
    (threadId: string) => {
      const title = useChatStore
        .getState()
        .threads.find((thread) => thread.id === threadId)?.title
      runThreadAction(
        "archive",
        archiveChatDialog(title, () => {
          archiveChats([threadId])
        }),
        onConfirm
      )
    },
    [onConfirm]
  )

  // Deletion waits a few seconds for an undo (lib/pending-thread-deletes).
  const handleDelete = useCallback((threadId: string) => {
    deleteChats([threadId])
  }, [])

  // Orchestration agent chats hang under their lead chat. User forks are
  // standalone duplicates, and chats the user pinned or snoozed stay
  // where they put them.
  const branchExpansion = useChatTreeExpansion((s) => s.byId)
  const setBranchExpanded = useChatTreeExpansion((s) => s.set)
  const isBranchOpen = (threadId: string) =>
    isChatBranchOpen(branchExpansion, threadId)
  const tree = buildChatTree(
    shown,
    (thread) =>
      isUserFork(thread, settingsByThread[thread.id]) ||
      pinnedThreadIds.includes(thread.id) ||
      snoozedThreads.some((entry) => entry.thread_id === thread.id)
  )
  // A branch counts as busy while any chat in it works or waits, and as
  // new as its newest chat, so a lead stays up top while its agents run.
  for (const [childId, rootId] of tree.rootOf) {
    if (runningIds.has(childId)) runningIds.add(rootId)
    if (waitingIds.has(childId)) waitingIds.add(rootId)
  }
  for (const [threadId, subagents] of nativeByThread) {
    if (subagents.some((sub) => sub.signal === "working")) {
      runningIds.add(threadId)
      const rootId = tree.rootOf.get(threadId)
      if (rootId) runningIds.add(rootId)
    }
  }
  const shownById = new Map(shown.map((thread) => [thread.id, thread]))
  const branches = tree.roots
    .map((root) => {
      const latest = tree.latestUpdate.get(root.id) ?? root.updatedAt
      return latest === root.updatedAt ? root : { ...root, updatedAt: latest }
    })
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  const partition = partitionChatList({
    threads: branches,
    pinnedIds: pinnedThreadIds,
    filedIds: null,
    snoozes: snoozedThreads,
    runningIds,
    waitingIds,
    now,
    closedPullRequestIds: NO_IDS,
    settleAfterMs: Infinity,
  })
  // Both active agents and chats waiting for a reply stay in sight even
  // when their last saved message is older than a completed task.
  const priority = ({ id }: ChatThread) =>
    runningIds.has(id) ? 2 : waitingIds.has(id) ? 1 : 0
  const feed = partition.recent.sort((a, b) => priority(b) - priority(a))
  // Rows show each chat's own time, not its branch's.
  const original = (thread: ChatThread) => shownById.get(thread.id) ?? thread
  const sections = {
    ...partition,
    pinned: partition.pinned.map(original),
    recent: feed.map(original),
    snoozed: partition.snoozed.map((entry) => ({
      ...entry,
      thread: original(entry.thread),
    })),
  }

  // The visible order, for Ctrl/Cmd+1…9 and Shift+click ranges: each row,
  // then the open chats under it.
  const withBranch = (thread: ChatThread) => [
    thread.id,
    ...chatTreeDescendants(tree, thread.id, isBranchOpen).map(
      (child) => child.id
    ),
  ]
  const orderKey = [
    ...sections.pinned.flatMap(withBranch),
    ...sections.recent.flatMap(withBranch),
  ].join("\n")
  useEffect(() => {
    publishChatListOrder(variant, orderKey ? orderKey.split("\n") : [])
  }, [variant, orderKey])
  useEffect(() => () => releaseChatListOrder(variant), [variant])

  // A selection keeps only chats the list still shows (not snoozed,
  // archived, deleted or filtered away), and ends with the layout.
  const snoozedIds = new Set(sections.snoozed.map((entry) => entry.thread.id))
  const listedKey = shown
    .filter((thread) => !snoozedIds.has(thread.id))
    .map((thread) => thread.id)
    .join("\n")
  useEffect(() => {
    useChatSelectionStore.getState().prune(idSet(listedKey))
  }, [listedKey])
  useEffect(() => () => useChatSelectionStore.getState().clear(), [])

  const taskProps = (thread: ChatThread): TaskCardProps => ({
    thread,
    threadId: thread.id,
    title: thread.title,
    projectName: thread.projectName || "BetterC0de",
    projectPath: thread.worktreePath || thread.projectPath,
    branch: thread.branch?.trim() || null,
    providerKind: thread.session?.providerKind,
    modelId: affectUI
      ? undefined
      : lastRecordedModelId(thread) ||
        settingsByThread[thread.id]?.selectedModel,
    isWorktree: !!thread.worktreePath,
    updatedAt: thread.updatedAt,
    back: sections.back.has(thread.id),
    openThread: openChatFromList,
    handleRename,
    handleShare,
    handleArchive,
    deleteThread: handleDelete,
    onConfirm,
  })

  // Nested chats use compact rows. Their guide starts under the parent’s
  // status indicator or provider mark, at the supplied indent.
  const renderBranch = (
    thread: ChatThread,
    row: (props: TaskCardProps) => ReactNode,
    childRow: (props: TaskCardProps) => ReactNode,
    indent: number,
    childIndent: number
  ): ReactNode => {
    const children = tree.childrenOf.get(thread.id) ?? []
    const nativeChildren = nativeByThread.get(thread.id) ?? []
    const totalChildren = children.length + nativeChildren.length
    const open = totalChildren > 0 && isBranchOpen(thread.id)
    const fallbackModelId =
      lastRecordedModelId(thread) ||
      settingsByThread[thread.id]?.selectedModel ||
      thread.settings?.selectedModel
    const props: TaskCardProps = {
      ...taskProps(thread),
      ...(totalChildren > 0
        ? {
            childCount: totalChildren,
            expanded: open,
            onToggle: () => setBranchExpanded(thread.id, !open),
          }
        : {}),
    }
    const items = [
      ...children.map((child) => ({
        id: child.id,
        node: renderBranch(child, childRow, childRow, childIndent, childIndent),
      })),
      ...nativeChildren.map((subagent) => ({
        id: subagent.id,
        node: (
          <NativeSubagentRow
            subagent={subagent}
            variant="compact"
            fallbackProviderKind={thread.session?.providerKind}
            fallbackModelId={fallbackModelId}
          />
        ),
      })),
    ]
    return (
      <Fragment key={thread.id}>
        {row(props)}
        {open ? (
          <ChildChats
            indent={indent}
            label={`Chats under ${thread.title || "New Task"}`}
            items={items}
          />
        ) : null}
      </Fragment>
    )
  }

  const taskRow = (props: TaskCardProps) =>
    affectUI ? (
      <LiveTaskRow {...props} variant="compact" />
    ) : (
      <TaskRow {...props} />
    )
  const renderItem = (thread: ChatThread) =>
    compact
      ? renderBranch(thread, taskRow, taskRow, TASK_ROW_INDENT, TASK_ROW_INDENT)
      : renderBranch(
          thread,
          (props) =>
            affectUI ? (
              <LiveTaskRow {...props} variant="cards" />
            ) : (
              <TaskCard {...props} />
            ),
          taskRow,
          TASK_CARD_INDENT,
          TASK_ROW_INDENT
        )
  const empty = shown.length === 0

  return (
    <div data-task-feed={variant} className="flex min-h-0 flex-1 flex-col">
      <ChatBulkBar backIds={sections.back} onConfirm={onConfirm} />

      <div
        data-chat-list=""
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
      >
        {empty ? (
          <div
            data-empty-threads=""
            className="px-2 py-6 text-center text-[11px] text-muted-foreground/40"
          >
            {search.trim()
              ? `No chats matching "${search.trim()}"`
              : "No conversations yet"}
          </div>
        ) : (
          <SidebarCheckouts threads={threads} orderKey={orderKey}>
            <PinnedChats
              threads={sections.pinned}
              cards={!compact}
              renderRow={renderItem}
            />
            <div
              role="listbox"
              aria-label="Chats"
              aria-multiselectable="true"
              className={cn("flex flex-col", compact ? "gap-1" : "gap-2")}
            >
              {sections.recent.map((thread) => renderItem(thread))}
            </div>
            <SnoozedSection
              items={sections.snoozed}
              openThread={openChatFromList}
            />
          </SidebarCheckouts>
        )}
      </div>
    </div>
  )
})

interface TaskCardProps {
  thread: ChatThread
  threadId: string
  title: string
  projectName: string
  projectPath?: string | null
  branch: string | null
  providerKind?: string | null
  modelId?: string
  isWorktree: boolean
  updatedAt: string
  /** Back from a snooze and not opened yet. */
  back?: boolean
  openThread: (id: string, title?: string) => void
  handleRename: (id: string, title: string) => void
  handleShare: (id: string) => void
  handleArchive: (id: string) => void
  deleteThread: (id: string) => void
  onConfirm?: (dialog: {
    title: string
    description: string
    action: () => void
  }) => void
  /** Chats nested under this one (its forks and agent chats). */
  childCount?: number
  expanded?: boolean
  onToggle?: () => void
}

const TASK_ROW_INDENT = 15
const TASK_CARD_INDENT = 20

/** Folds or opens the chats under a row; the count says how many. */
function ChildChatsToggle({
  count,
  expanded,
  onToggle,
}: {
  count: number
  expanded: boolean
  onToggle: () => void
}) {
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon
  return (
    <button
      type="button"
      aria-label={`${expanded ? "Hide" : "Show"} ${count} sub-${count === 1 ? "chat" : "chats"}`}
      aria-expanded={expanded}
      className="flex h-4 shrink-0 items-center gap-0.5 rounded px-1 text-[10px] text-sidebar-foreground/50 tabular-nums transition-colors duration-75 hover:bg-foreground/[0.07] hover:text-sidebar-foreground focus-visible:outline-2 focus-visible:outline-ring"
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
    >
      {count}
      <Chevron aria-hidden="true" className="size-3" />
    </button>
  )
}

/**
 * The chats under a parent row, joined to it by an org-chart line: a rail
 * down from the parent's status column and an elbow into each child. The
 * rail stops at the last child's elbow. `indent` is the x of the parent's
 * status column centre, so the rail starts right under it.
 */
function ChildChats({
  indent,
  label,
  items,
}: {
  indent: number
  label: string
  items: ReadonlyArray<{ id: string; node: ReactNode }>
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex flex-col gap-px pt-px"
      style={{ marginLeft: indent }}
    >
      {items.map(({ id, node }, index) => {
        // Stop the last rail at the centre of the child row's first line.
        const elbow = affectUI ? "1rem" : "0.75rem"
        const top = index === 0 ? -5 : 0
        const last = index === items.length - 1
        return (
          <div key={id} className="relative pl-1.5">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-0 w-px bg-sidebar-border"
              style={
                last
                  ? { top, height: `calc(${elbow} + ${1 - top}px)` }
                  : { top, bottom: -1 }
              }
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-0 h-px w-3 bg-sidebar-border"
              style={{ top: elbow }}
            />
            {node}
          </div>
        )
      })}
    </div>
  )
}

// A status change can reorder the whole feed. Skip rebuilding menus and
// tooltips for unchanged rows when only their position changes.
const LiveTaskRow = memo(function LiveTaskRow(
  props: TaskCardProps & { variant: "compact" | "cards" }
) {
  const { childCount, expanded = true, onToggle } = props
  return (
    <SidebarChatRow
      {...props}
      menu={<ChatRowActions {...props} />}
      toggle={
        onToggle && childCount ? (
          <ChildChatsToggle
            count={childCount}
            expanded={expanded}
            onToggle={onToggle}
          />
        ) : null
      }
    />
  )
})

// Development-only classic layout.
const TaskCard = memo(function TaskCard({
  thread,
  threadId,
  title,
  projectName,
  projectPath,
  branch,
  providerKind,
  modelId,
  isWorktree,
  updatedAt,
  back = false,
  openThread,
  handleRename,
  handleShare,
  handleArchive,
  deleteThread,
  onConfirm,
  childCount = 0,
  expanded = true,
  onToggle,
}: TaskCardProps) {
  const active = useChatStore((s) => s.activeThreadId === threadId)
  // Includes turns the backend still holds open — a run started on another
  // device, or one whose stream has not reattached after a reconnect, used to
  // render as idle here.
  const isStreaming = useThreadIsRunning(threadId)
  const runningFor = useThreadRunningElapsed(threadId)
  const limited = useThreadLimitLabel(threadId)
  const { selected, menuOpen, setMenuOpen, menuPosition, hoverCard, rowProps } =
    useChatRowBehavior({
      threadId,
      title,
      openThread,
    })
  const draft = useChatHasDraft(threadId)
  const slot = useChatJumpSlot(threadId)
  useClearBackWhenActive(threadId, active, back)
  const modelInfo = getModelInfo(modelId)
  const provider = providerPresentation(providerKind)
  const logo = modelInfo?.logo || provider.logo
  const modelName = modelInfo?.name ?? provider.label
  const displayTitle = title || "New Task"
  const initial = (projectName || "?").charAt(0).toUpperCase()
  const pathLabel = shortPath(projectPath)
  const pullRequest = useThreadPullRequest(
    thread.projectPath || thread.worktreePath,
    thread.branch
  )

  return (
    <HoverCard openDelay={450} closeDelay={80} {...hoverCard}>
      <HoverCardTrigger asChild>
        <div
          className={cn(
            "group relative cursor-pointer rounded-xl border px-3 py-2.5 transition-colors duration-100",
            ROW_FOCUS_CLASS,
            selected
              ? cn("border-transparent", SELECTED_ROW_CLASS)
              : active
                ? "border-transparent bg-foreground/[0.07]"
                : "border-sidebar-border/60 bg-transparent hover:bg-foreground/[0.035]"
          )}
          {...rowProps}
        >
          {/* Top row: model/provider avatar + repo · status */}
          <div className="flex items-center gap-2">
            <span className="grid size-4 shrink-0 place-items-center overflow-hidden rounded-[5px] bg-foreground/10 text-[8px] font-semibold text-sidebar-foreground/80">
              {logo ? (
                <img
                  src={logo}
                  alt=""
                  className={cn(
                    "size-full object-contain p-px",
                    logoNeedsDarkInvert(logo) && "dark:invert"
                  )}
                  onError={(e) => {
                    ;(e.target as HTMLImageElement).style.display = "none"
                  }}
                />
              ) : (
                initial
              )}
            </span>
            <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-sidebar-foreground/75">
              {projectName}
            </span>
            {back ? <ChatBackMark /> : null}
            {draft ? <ChatDraftMark /> : null}
            {slot !== null ? (
              <ChatJumpHint slot={slot} />
            ) : isStreaming ? (
              <span className="flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-primary">
                <Spinner variant="bars" size={11} />
                Working
                {runningFor ? (
                  <span className="tabular-nums opacity-70">{runningFor}</span>
                ) : null}
              </span>
            ) : limited ? (
              <span className="flex shrink-0 items-center gap-1 text-[10.5px] font-medium whitespace-nowrap text-warning tabular-nums">
                <Clock3Icon aria-hidden="true" className="size-3" />
                {limited}
              </span>
            ) : (
              <span className="shrink-0 text-[10.5px] whitespace-nowrap text-muted-foreground/55 tabular-nums">
                {shortAgo(updatedAt)}
              </span>
            )}
          </div>

          {/* Title */}
          <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
            <p
              className={cn(
                "min-w-0 flex-1 truncate text-[12.5px] leading-snug font-medium",
                active
                  ? "text-sidebar-foreground"
                  : "text-sidebar-foreground/90"
              )}
            >
              {displayTitle}
            </p>
            {onToggle && childCount > 0 ? (
              <ChildChatsToggle
                count={childCount}
                expanded={expanded}
                onToggle={onToggle}
              />
            ) : null}
          </div>

          {/* Meta row: model pill + branch chip */}
          {(modelName || branch) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 pr-6">
              {modelName && (
                <span className="flex max-w-full min-w-0 items-center gap-1 rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-sidebar-foreground/80">
                  {logo && (
                    <img
                      src={logo}
                      alt=""
                      className={cn(
                        "size-3 shrink-0",
                        logoNeedsDarkInvert(logo) && "dark:invert"
                      )}
                      onError={(e) => {
                        ;(e.target as HTMLImageElement).style.display = "none"
                      }}
                    />
                  )}
                  <span className="truncate">{modelName}</span>
                </span>
              )}
              {branch && (
                <span className="flex min-w-0 items-center gap-1 text-[10px] text-muted-foreground/60">
                  <GitBranchIcon
                    className="size-3 shrink-0"
                    strokeWidth={1.75}
                  />
                  <span className="truncate font-mono">{branch}</span>
                </span>
              )}
              {pullRequest ? (
                <PullRequestBadge pullRequest={pullRequest} />
              ) : null}
              <AttentionBadge
                threadId={threadId}
                className="ml-auto shrink-0"
              />
            </div>
          )}

          {/* Path row: working directory */}
          {pathLabel && (
            <div
              className="mt-1 flex items-center gap-1 pr-6 text-[10px] text-muted-foreground/45"
              title={projectPath ?? undefined}
            >
              <span className="truncate font-mono">{pathLabel}</span>
              {isWorktree && (
                <span className="shrink-0 rounded bg-foreground/[0.06] px-1 py-px text-[8.5px] font-medium text-muted-foreground/60">
                  worktree
                </span>
              )}
            </div>
          )}

          {/* Hover action menu — bottom right, not top right: the top-right corner
          already carries the relative time and the running state, and the
          button sat on top of them. A right click opens it too. */}
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`${displayTitle} actions`}
                className="absolute right-2 bottom-2 size-5 text-muted-foreground/0 transition-colors group-hover:text-muted-foreground/50 hover:!text-foreground focus-visible:text-muted-foreground data-[state=open]:text-muted-foreground"
                onClick={(e) => e.stopPropagation()}
              >
                <EllipsisIcon className="size-3" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" {...menuPosition}>
              <ChatRowActions
                threadId={threadId}
                title={title}
                handleRename={handleRename}
                handleShare={handleShare}
                handleArchive={handleArchive}
                deleteThread={deleteThread}
                onConfirm={onConfirm}
              />
            </DropdownMenuContent>
          </DropdownMenu>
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
        <ThreadDetailsCard
          thread={thread}
          pullRequest={pullRequest}
          running={isStreaming}
        />
      </HoverCardContent>
    </HoverCard>
  )
})

/**
 * One chat in the compact feed: the status glyph (working, waiting for you,
 * the branch's pull request, or a ring) beside the title, and one muted line
 * beneath with repo · branch, the pull request number and, at the end, the
 * model. Age or running time sits at the title's end and gives way to the
 * action menu on hover; the hover card has everything else.
 */
/**
 * The second line of a compact row: repo · branch, the pull
 * request number, and the model's logo and name at the end. Repo and model
 * keep their width while branch and pull request take what is left, so a
 * long branch truncates first; they keep a few characters when the sidebar
 * is narrow.
 */
function TaskMetaLine({
  projectName,
  branch,
  pullRequest,
  modelId,
  providerKind,
}: {
  projectName: string
  branch: string | null
  pullRequest: GitPullRequest | null
  modelId?: string
  providerKind?: string | null
}) {
  const model = modelPresentation(modelId, providerKind)
  return (
    <div
      className={cn(
        "col-start-2 flex min-w-0 items-center gap-1 text-[10.5px] leading-[14px] transition-colors duration-75",
        "text-sidebar-foreground/45"
      )}
    >
      <span className="max-w-[40%] min-w-0 truncate">{projectName}</span>
      <span className="flex min-w-8 flex-1 basis-0 items-center gap-1">
        {branch ? (
          <>
            <span aria-hidden="true" className="opacity-55">
              ·
            </span>
            <span className="min-w-0 truncate font-mono text-[10px]">
              {branch}
            </span>
          </>
        ) : null}
        {pullRequest ? (
          <span className="shrink-0 tabular-nums">#{pullRequest.number}</span>
        ) : null}
      </span>
      {model.name ? (
        <span className="flex max-w-[35%] min-w-0 items-center gap-1 pl-1.5">
          {model.logo ? (
            <img
              src={model.logo}
              alt=""
              className={cn(
                "size-3 shrink-0 object-contain transition-opacity duration-75",
                "opacity-80",
                logoNeedsDarkInvert(model.logo) && "dark:invert"
              )}
              onError={(e) => {
                ;(e.target as HTMLImageElement).style.display = "none"
              }}
            />
          ) : null}
          <span className="truncate">{model.name}</span>
        </span>
      ) : null}
    </div>
  )
}

const TaskRow = memo(function TaskRow({
  thread,
  threadId,
  title,
  projectName,
  branch,
  providerKind,
  modelId,
  updatedAt,
  back = false,
  openThread,
  handleRename,
  handleShare,
  handleArchive,
  deleteThread,
  onConfirm,
  childCount = 0,
  expanded = true,
  onToggle,
}: TaskCardProps) {
  const active = useChatStore((s) => s.activeThreadId === threadId)
  const isRunning = useThreadIsRunning(threadId)
  const runningFor = useThreadRunningElapsed(threadId)
  const attention = useThreadAttention(threadId)
  const attentionEnabled = useSettingsStore((s) => s.attentionBadges)
  const { selected, menuOpen, setMenuOpen, menuPosition, hoverCard, rowProps } =
    useChatRowBehavior({
      threadId,
      title,
      openThread,
    })
  const draft = useChatHasDraft(threadId)
  const slot = useChatJumpSlot(threadId)
  useClearBackWhenActive(threadId, active, back)
  const pullRequest = useThreadPullRequest(
    thread.projectPath || thread.worktreePath,
    thread.branch
  )
  const displayTitle = title || "New Task"

  return (
    <HoverCard openDelay={450} closeDelay={80} {...hoverCard}>
      <HoverCardTrigger asChild>
        <div
          className={cn(
            "group relative grid cursor-pointer grid-cols-[14px_minmax(0,1fr)] gap-x-2 gap-y-0.5 rounded-md py-1 pr-1.5 pl-2 transition-colors duration-75",
            ROW_FOCUS_CLASS,
            selected
              ? SELECTED_ROW_CLASS
              : active
                ? "bg-foreground/[0.06]"
                : "hover:bg-foreground/[0.04]"
          )}
          {...rowProps}
        >
          <span className="flex h-4 items-center">
            <ThreadStatusGlyph
              running={isRunning}
              waiting={attentionEnabled && (attention?.total ?? 0) > 0}
              pullRequest={pullRequest}
              active={active}
              threadId={threadId}
              className="bg-transparent"
            />
          </span>
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-[12px] leading-4 transition-colors duration-75",
                active
                  ? "font-medium text-sidebar-foreground"
                  : "text-sidebar-foreground/80 group-hover:text-sidebar-foreground"
              )}
            >
              {displayTitle}
            </span>
            {onToggle && childCount > 0 ? (
              <ChildChatsToggle
                count={childCount}
                expanded={expanded}
                onToggle={onToggle}
              />
            ) : null}
            <CompareMarker threadId={threadId} />
            {back ? <ChatBackMark /> : null}
            {draft ? <ChatDraftMark /> : null}
            <AttentionBadge threadId={threadId} className="shrink-0" />
            {/* Fades out for the action menu, which takes its place; while
                Ctrl/Cmd is held, the row's jump number stands there. */}
            {slot !== null ? (
              <ChatJumpHint slot={slot} />
            ) : (
              <span
                className={cn(
                  "min-w-5 shrink-0 text-right text-[10.5px] leading-4 whitespace-nowrap tabular-nums transition-opacity duration-75 group-hover:opacity-0 group-focus-visible:opacity-0 group-has-[:focus-visible]:opacity-0 group-has-[[data-state=open]]:opacity-0",
                  isRunning ? "text-primary" : "text-sidebar-foreground/40"
                )}
              >
                {isRunning ? (runningFor ?? "Working") : shortAgo(updatedAt)}
              </span>
            )}
          </div>
          <TaskMetaLine
            projectName={projectName}
            branch={branch}
            pullRequest={pullRequest}
            modelId={modelId}
            providerKind={providerKind}
          />

          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`${displayTitle} actions`}
                className={cn(
                  "absolute top-0.5 size-5 text-muted-foreground/60 opacity-0 transition-[color,opacity] group-hover:opacity-100 group-focus-visible:opacity-100 hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100",
                  "right-1"
                )}
                onClick={(e) => e.stopPropagation()}
              >
                <EllipsisIcon className="size-3" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="right" {...menuPosition}>
              <ChatRowActions
                threadId={threadId}
                title={title}
                handleRename={handleRename}
                handleShare={handleShare}
                handleArchive={handleArchive}
                deleteThread={deleteThread}
                onConfirm={onConfirm}
              />
            </DropdownMenuContent>
          </DropdownMenu>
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
        <ThreadDetailsCard
          thread={thread}
          pullRequest={pullRequest}
          running={isRunning}
        />
      </HoverCardContent>
    </HoverCard>
  )
})
