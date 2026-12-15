import { useEffect, type ComponentPropsWithRef } from "react"
import { useLiveElapsedMs } from "@/components/chat/live-elapsed-time"
import { ProviderIcon } from "@/components/provider-icon"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { MENU_PANEL } from "@/components/ui/menu-chrome"
import { useCheckoutBranches } from "@/hooks/use-checkout-branches"
import { checkoutKey } from "@/lib/checkout-path"
import { formatRunningElapsed } from "@/lib/chat/running-selectors"
import { useChatStore } from "@/lib/chat-store"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import { useThreadPullRequest } from "@/lib/thread-pull-request"
import { CompactDetails, CompactMeta, shortAgo } from "./compact-info"
import { toggleBranch, type LiveBranch, type LiveChat } from "./live-fleet-data"
import { StatusPing } from "./status-ping"

export function missingBranchPath(chat: LiveChat) {
  return chat.thread?.branch?.trim()
    ? null
    : resolveThreadRuntimePath(chat.thread)
}

export function withCheckoutBranch<T extends LiveChat>(
  chat: T,
  checkouts: ReadonlyMap<string, string>
): T {
  const key = checkoutKey(missingBranchPath(chat))
  return key && checkouts.has(key)
    ? { ...chat, branch: checkouts.get(key) || undefined }
    : chat
}

/** Search folded teams too, but only ask Git about actual visible checkouts.
 * A provider's cwd or a job's inherited path is display-only. */
export function useFleetRows(
  branches: LiveBranch[],
  expanded: string | null,
  search: string,
  page = 0,
  size = branches.length || 1,
  selected?: string | null
) {
  const term = search.trim().toLowerCase()
  const matches = (chat: LiveChat) =>
    [
      chat.name,
      chat.role,
      chat.model,
      chat.work,
      chat.project,
      chat.path,
      chat.branch,
      chat.worktreePath,
    ].some((value) => value?.toLowerCase().includes(term))
  const filter = (items: LiveBranch[]) =>
    term
      ? items.filter((lead) => matches(lead) || lead.children.some(matches))
      : items
  function matchingRows(known: ReadonlyMap<string, string>) {
    const resolve = <T extends LiveChat>(chat: T) =>
      withCheckoutBranch(chat, known)
    return filter(
      known.size
        ? branches.map((lead) => ({
            ...resolve(lead),
            children: lead.children.map(resolve),
          }))
        : branches
    )
  }
  const checkouts = useCheckoutBranches((known) => {
    const visible = term ? matchingRows(known) : branches
    const start =
      Math.min(page, Math.max(0, Math.ceil(visible.length / size) - 1)) * size
    const shown = visible
      .slice(start, start + size)
      .flatMap((lead) =>
        lead.id === expanded ? [lead, ...lead.children] : [lead]
      )
    if (selected) {
      const item = branches
        .flatMap((lead) => [lead, ...lead.children])
        .find((chat) => chat.id === selected)
      if (item) shown.push(item)
    }
    return shown.map(missingBranchPath)
  })
  const rows = matchingRows(checkouts)
  const firstMatch =
    term && rows.find((lead) => lead.children.some(matches))?.id
  useEffect(() => {
    if (firstMatch) toggleBranch(firstMatch)
  }, [firstMatch, term])
  return rows
}

export function fleetWorkspace(chat: LiveChat) {
  return {
    projectName: chat.project,
    projectPath: chat.path || "",
    branch: chat.branch,
    currentBranch: !chat.thread?.branch?.trim(),
    worktreePath: chat.worktreePath,
  }
}

export function FleetTime({ chat }: { chat: LiveChat }) {
  const start = useChatStore((s) => s.streamingByThread[chat.id]?.turnStartedAt)
  const elapsed = useLiveElapsedMs(
    start ?? chat.startedAt,
    chat.signal === "working",
    1000
  )
  if (elapsed !== null)
    return (
      <time className="compact-elapsed">
        {formatRunningElapsed(0, elapsed)}
      </time>
    )
  return (
    <time
      dateTime={chat.updatedAt}
      title={new Date(chat.updatedAt).toLocaleString()}
    >
      {shortAgo(chat.updatedAt)}
    </time>
  )
}

/** Both live Fleet surfaces use the same reported model, context and location.
 * The trigger remains the actual button so drag, focus and disclosure work. */
export function FleetChatButton({
  chat,
  children,
  ...button
}: ComponentPropsWithRef<"button"> & { chat: LiveChat }) {
  const workspace = fleetWorkspace(chat)
  const pr = useThreadPullRequest(
    chat.thread?.projectPath || chat.thread?.worktreePath,
    chat.thread?.branch
  )
  return (
    <HoverCard openDelay={420} closeDelay={100}>
      <HoverCardTrigger asChild>
        <button {...button}>
          <ProviderIcon
            provider={chat.icon}
            className="compact-provider size-3.5"
          />
          <span className="compact-title truncate">{chat.name}</span>
          <FleetTime chat={chat} />
          <StatusPing status={chat.signal} label={chat.status} />
          <CompactMeta
            name={chat.model}
            usage={chat.usage ?? null}
            workspace={workspace}
            pr={pr?.number}
          />
          {children}
        </button>
      </HoverCardTrigger>
      <HoverCardContent
        side="right"
        align="start"
        sideOffset={10}
        collisionPadding={10}
        className={MENU_PANEL}
      >
        <CompactDetails
          title={chat.name}
          model={{ name: chat.model, icon: chat.icon }}
          workspace={workspace}
          usage={chat.usage ?? null}
          activity={
            <>
              {chat.status} · <FleetTime chat={chat} />
            </>
          }
        >
          <div className="text-muted-foreground">
            {chat.role}
            {chat.work !== chat.project && chat.work !== chat.role && (
              <> · {chat.work}</>
            )}
          </div>
          {pr && (
            <div>
              #{pr.number} · {pr.title}
            </div>
          )}
        </CompactDetails>
      </HoverCardContent>
    </HoverCard>
  )
}
