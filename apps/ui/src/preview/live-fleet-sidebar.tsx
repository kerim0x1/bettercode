import { useEffect, useRef } from "react"
import { ChevronDown, Columns2, Network, Plus } from "lucide-react"
import { THREAD_DRAG_TYPE } from "@/components/layout/panes/pane-drop-zone"
import { ProviderIcon } from "@/components/provider-icon"
import { publishChatListOrder, releaseChatListOrder } from "@/lib/chat-list-nav"
import { useChatStore } from "@/lib/chat-store"
import type { UiProvider } from "@/lib/provider-types"
import {
  openFleetThread,
  prepareFleetChat,
  reportedCost,
  toggleBranch,
  useLiveFleet,
  type LiveBranch,
  type LiveChat,
} from "./live-fleet-data"
import { StatusPing } from "./status-ping"
import "./fleet-sidebar.css"

interface LiveFleetSidebarProps {
  providers: UiProvider[]
  search: string
  overview: boolean
  onOverview: () => void
  onClose: () => void
  onNewThread: () => void
}

export default function LiveFleetSidebar(props: LiveFleetSidebarProps) {
  const { providers, search, overview, onClose } = props
  const { active, branches, expanded, status } = useLiveFleet(providers)
  const team = useRef<HTMLDivElement>(null)
  const query = search.trim().toLowerCase()
  const matches = (chat: LiveChat) =>
    [chat.name, chat.project, chat.model, chat.role].some((value) =>
      value.toLowerCase().includes(query)
    )
  const shown = query
    ? branches.filter(
        (branch) => matches(branch) || branch.children.some(matches)
      )
    : branches
  const firstMatch = query && shown.find((b) => b.children.some(matches))?.id
  useEffect(() => {
    if (firstMatch) toggleBranch(firstMatch)
  }, [firstMatch, query])
  const order = shown.flatMap((branch) => [
    branch,
    ...(branch.id === expanded ? branch.children : []),
  ])
  const cost = reportedCost(
    shown.flatMap((branch) => [branch, ...branch.children])
  )
  useEffect(() => {
    publishChatListOrder(
      "fleet",
      order.map((chat) => chat.id),
      (id) => {
        const chat = order.find((item) => item.id === id)
        return !!chat && openFleetThread(chat, providers, onClose)
      }
    )
  }, [order, providers, onClose])
  useEffect(() => () => releaseChatListOrder("fleet"), [])
  useEffect(() => {
    team.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
  }, [expanded])

  function row(chat: LiveChat | LiveBranch) {
    const main = "children" in chat
    const current = !overview && active === chat.id
    const subtitle = main
      ? [chat.summary, chat.project].filter(Boolean).join(" · ")
      : null
    const issue = main
      ? chat.children.find((item) => item.signal === "approval")
      : undefined
    return (
      <div key={chat.id} className={main ? "fleet-main-row" : "fleet-sub-row"}>
        <button
          draggable
          title={[chat.role, chat.name, chat.model, chat.work].join(" · ")}
          aria-current={current ? "page" : undefined}
          aria-label={[chat.name, chat.role, chat.status, subtitle]
            .filter(Boolean)
            .join(" · ")}
          onPointerDown={() => {
            if (chat.thread) useChatStore.getState().prefetchThread(chat.id)
          }}
          onDragStart={(event) => {
            if (!prepareFleetChat(chat, providers)) {
              event.preventDefault()
              return
            }
            event.dataTransfer.effectAllowed = "move"
            event.dataTransfer.setData(
              THREAD_DRAG_TYPE,
              JSON.stringify({ threadId: chat.id, label: chat.name })
            )
          }}
          onClick={() => openFleetThread(chat, providers, onClose)}
        >
          <ProviderIcon provider={chat.icon} className="size-3.5 shrink-0" />
          <span>
            {chat.name}
            {subtitle && <small className="truncate">{subtitle}</small>}
          </span>
          <StatusPing
            status={issue?.signal ?? chat.signal}
            label={issue ? issue.name + " needs you" : chat.status}
          />
        </button>
        {active !== chat.id && (
          <button
            title="Open to the right"
            aria-label={"Open " + chat.name + " to the right"}
            onClick={() => openFleetThread(chat, providers, onClose, "right")}
          >
            <Columns2 />
          </button>
        )}
      </div>
    )
  }

  return (
    <nav
      data-sample-history="fleet"
      data-live-fleet=""
      aria-label="Fleet chats"
    >
      <div className="fleet-overview-row">
        <button
          className="fleet-overview"
          onClick={props.onOverview}
          aria-current={props.overview ? "page" : undefined}
        >
          <Network /> Fleet overview
          {cost && <span title="Latest reported costs">{cost}</span>}
        </button>
      </div>
      {shown.map((branch) => {
        const folded = branch.id !== expanded
        const label = branch.children.every((chat) => chat.role === "Sub-agent")
          ? "sub-agents"
          : "chats"
        return (
          <div
            className="fleet-team"
            key={branch.id}
            ref={expanded === branch.id ? team : null}
          >
            <div className="fleet-team-heading">
              {branch.children.length ? (
                <button
                  className="fleet-toggle"
                  aria-label={
                    (folded ? "Expand " : "Collapse ") +
                    branch.name +
                    " " +
                    label
                  }
                  aria-expanded={!folded}
                  aria-controls={folded ? undefined : "fleet-team-" + branch.id}
                  onClick={() => toggleBranch(folded ? branch.id : null)}
                >
                  <ChevronDown />
                </button>
              ) : (
                <span className="w-6 shrink-0" />
              )}
              {row(branch)}
            </div>
            {!folded && branch.children.length > 0 && (
              <div
                id={"fleet-team-" + branch.id}
                role="group"
                aria-label={branch.name}
              >
                {branch.children.map(row)}
              </div>
            )}
          </div>
        )
      })}
      {status.error && (
        <button onClick={status.refresh}>{status.error} Retry</button>
      )}
      {!shown.length &&
        (query ? (
          <p className="px-2 py-4 text-xs text-muted-foreground">
            No matching chats.
          </p>
        ) : (
          <button onClick={props.onNewThread}>
            <Plus /> New chat
          </button>
        ))}
    </nav>
  )
}
