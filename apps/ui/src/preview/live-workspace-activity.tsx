import { memo, useMemo, useRef, useState } from "react"
import {
  Activity,
  ArrowUpRight,
  BookmarkCheck,
  Brain,
  CircleCheck,
  FileDiff,
  ListChecks,
  LogIn,
  LogOut,
  ShieldCheck,
  TriangleAlert,
  Wrench,
  type LucideIcon,
} from "lucide-react"
import type { ThreadActivity } from "@betterc0de/schema"
import { compareActivities } from "@betterc0de/schema/activity-tools"
import { Button } from "@/components/ui/button"
import { PanelTabs } from "@/components/ui/panel-tabs"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import "./live-workspace-activity.css"

const filters = [
  {
    value: "all",
    label: "All",
    icon: Activity,
    empty: "No recorded activity yet.",
  },
  {
    value: "tool",
    label: "Tools",
    icon: Wrench,
    empty: "No tool activity yet.",
  },
  {
    value: "approval",
    label: "Approvals",
    icon: ShieldCheck,
    empty: "No approvals recorded.",
  },
  {
    value: "error",
    label: "Errors",
    icon: TriangleAlert,
    empty: "No errors recorded.",
  },
] as const

const toneIcons = {
  tool: Wrench,
  info: Activity,
  approval: ShieldCheck,
  error: TriangleAlert,
  thinking: Brain,
}
const infoIcons: Record<string, LucideIcon> = {
  "session.started": LogIn,
  "session.exited": LogOut,
  "checkpoint.captured": BookmarkCheck,
  "turn.completed": CircleCheck,
  "turn.diff.updated": FileDiff,
  "turn.plan.updated": ListChecks,
  "turn.proposed.completed": ListChecks,
}

const ActivityItem = memo(function ActivityItem({
  event,
}: {
  event: ThreadActivity
}) {
  const Icon =
    (event.tone === "info" && infoIcons[event.kind]) ||
    toneIcons[event.tone] ||
    Activity
  const label = event.kind
    .replace(/^turn\.proposed\.completed$/, "Plan proposed")
    .replace(/^turn\.proposed\./, "plan.")
    .replace(/^turn\.(plan|diff)\./, "$1.")
    .replace(/[._-]+/g, " ")
    .replace(/^./, (c) => c.toUpperCase())
  const summary = event.summary?.trim()
  const showLabel =
    summary && !summary.toLowerCase().includes(label.toLowerCase())
  const time = new Date(event.createdAt)
  return (
    <li data-tone={event.tone} data-kind={event.kind}>
      <span className="activity-mark" aria-hidden="true">
        <Icon />
      </span>
      <div>
        <strong title={event.kind}>{summary || label}</strong>
        {showLabel && <small>{label}</small>}
      </div>
      <time dateTime={event.createdAt} title={time.toLocaleString()}>
        {time.toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })}
      </time>
    </li>
  )
})

function Timeline({ events }: { events: ThreadActivity[] }) {
  return (
    <ol className="live-activity">
      {events.map((event) => (
        <ActivityItem key={event.id} event={event} />
      ))}
    </ol>
  )
}

// Keep sequence order even when events arrive with out-of-order timestamps.
function groupDays(events: ThreadActivity[]) {
  const days: { date: Date; events: ThreadActivity[] }[] = []
  for (const event of events) {
    const date = new Date(event.createdAt)
    const previous = days.at(-1)
    if (previous?.date.toDateString() === date.toDateString()) {
      previous.events.push(event)
    } else {
      days.push({ date, events: [event] })
    }
  }
  return days
}

function ActivityFeed({
  events,
  filter,
}: {
  events: ThreadActivity[]
  filter: (typeof filters)[number]
}) {
  const [limit, setLimit] = useState(50)
  if (!events.length) {
    return (
      <div className="activity-empty" role="status">
        <filter.icon aria-hidden="true" />
        {filter.empty}
      </div>
    )
  }
  const today = new Date().toDateString()
  return (
    <>
      {groupDays(events.slice(0, limit)).map(
        ({ date, events: entries }, index) => (
          <section key={`${date.toDateString()}-${index}`}>
            <h4 className="activity-day">
              {date.toDateString() === today
                ? "Today"
                : date.toLocaleDateString([], {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
            </h4>
            <Timeline events={entries} />
          </section>
        )
      )}
      {events.length > limit && (
        <Button
          className="mt-2 w-full"
          size="xs"
          variant="outline"
          onClick={() => setLimit(limit + 50)}
        >
          Show earlier activity
        </Button>
      )}
    </>
  )
}

export function ActivityLog({
  events,
  compact,
  open,
}: {
  events: ThreadActivity[]
  compact: boolean
  open: () => void
}) {
  const log = useRef<HTMLDivElement>(null)
  const visible = useMemo(
    () =>
      events
        .filter(
          (event) =>
            event.kind !== "context-window.updated" &&
            event.kind !== "tool.updated"
        )
        .sort(compareActivities)
        .reverse(),
    [events]
  )
  const groups = useMemo(
    () =>
      compact
        ? []
        : filters.map((filter) => {
            const items =
              filter.value === "all"
                ? visible
                : visible.filter((event) => event.tone === filter.value)
            return { ...filter, items, count: items.length }
          }),
    [visible, compact]
  )

  if (compact) {
    return (
      <>
        <div className="desk-heading">
          <h3>Recent activity</h3>
          <Button variant="ghost" size="xs" onClick={open}>
            View all <ArrowUpRight />
          </Button>
        </div>
        {visible.length ? (
          <Timeline events={visible.slice(0, 3)} />
        ) : (
          <p className="text-xs text-muted-foreground" role="status">
            {filters[0].empty}
          </p>
        )}
      </>
    )
  }

  return (
    <Tabs
      ref={log}
      defaultValue="all"
      className="activity-log gap-0"
      onValueChange={() => {
        // Return to the newest matches without scrolling away a visible tool group.
        const panel = log.current
        const viewport = panel?.parentElement
        if (
          viewport &&
          panel.getBoundingClientRect().top <
            viewport.getBoundingClientRect().top
        )
          panel.scrollIntoView({ block: "start" })
      }}
    >
      <div className="activity-toolbar">
        <PanelTabs
          className="activity-filters"
          label="Filter activity"
          items={groups}
        />
      </div>
      {groups.map((group) => (
        <TabsContent
          key={group.value}
          value={group.value}
          className="activity-feed"
        >
          <ActivityFeed filter={group} events={group.items} />
        </TabsContent>
      ))}
    </Tabs>
  )
}
