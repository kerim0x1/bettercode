import { openLivePage } from "./live-navigation"
import { LiveDashboard } from "./live-dashboard"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import {
  Activity,
  CalendarDays,
  Clock3,
  Files,
  FolderOpen,
  Gauge,
  MessageCircle,
} from "lucide-react"
import { assetUrl } from "@/lib/asset-url"
import { showIntegrations } from "./studio-store"
import {
  ComposerProjectPicker,
  NewChatProjectContext,
} from "@/components/chat/composer-context-chips"
import { FileGlyph } from "./changes"
import {
  examples,
  openPanel,
  selectChat,
  showOverlay,
  showReport,
  useDemo,
} from "./demo"
import { Mark } from "./marks"
import { budget, compact, dayLabel, month } from "./metering"
import { projectFiles } from "./workspace-data"

const files = projectFiles(examples[0]!)
const lastDay = new Date(month.rows.at(-1)!.date)
const nextMonth = new Date(
  Date.UTC(lastDay.getUTCFullYear(), lastDay.getUTCMonth() + 1, 1)
)
const monthName = new Intl.DateTimeFormat("en-US", {
  month: "short",
  timeZone: "UTC",
})

// Seven days per column, ending on the last day in the shared usage sample.
const dayCount = 40 * 7
const days = Array.from({ length: dayCount }, (_, i) => {
  const date = new Date(lastDay)
  date.setUTCDate(date.getUTCDate() - dayCount + 1 + i)
  const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6
  const variation =
    1.6 * Math.sin(i * i * 1.17) +
    Math.cos(i * 0.75) +
    0.74 * Math.sin(i * 0.09)
  const chats = Math.max(
    0,
    Math.round(1.5 + i / 85 + variation - (weekend ? 3 : 0))
  )
  return { date, chats }
})
const total = days.reduce((sum, d) => sum + d.chats, 0)
const chatsThisMonth = days
  .slice(-lastDay.getUTCDate())
  .reduce((sum, d) => sum + d.chats, 0)
const previousEnd = new Date(
  Date.UTC(lastDay.getUTCFullYear(), lastDay.getUTCMonth(), 0)
)
const previousDays = days.slice(
  -lastDay.getUTCDate() - previousEnd.getUTCDate(),
  -lastDay.getUTCDate()
)
const chatsLastMonth = previousDays
  .slice(0, lastDay.getUTCDate())
  .reduce((sum, d) => sum + d.chats, 0)

export function ActivityGrid({
  series = days,
  summary,
}: { series?: typeof days; summary?: string } = {}) {
  const end = series.at(-1)!.date
  const [day, highlight] = useState<number | null>(null)
  const active = day === null ? null : series[day]
  return (
    <section className="start-activity">
      <h2>
        <Activity /> Activity
      </h2>
      <div
        className="activity-grid"
        role="slider"
        aria-label="Daily chat activity"
        tabIndex={0}
        aria-valuemin={1}
        aria-valuemax={series.length}
        aria-valuenow={(day ?? series.length - 1) + 1}
        aria-valuetext={
          dayLabel((active?.date ?? end).toISOString()) +
          " · " +
          (active ?? series.at(-1)!).chats +
          " chats"
        }
        onFocus={() => highlight(series.length - 1)}
        onBlur={() => highlight(null)}
        onPointerLeave={(e) => {
          if (e.currentTarget !== document.activeElement) highlight(null)
        }}
        onKeyDown={(e) => {
          const current = day ?? series.length - 1
          const move: Record<string, number> = {
            ArrowLeft: current - 7,
            ArrowRight: current + 7,
            ArrowUp: current - 1,
            ArrowDown: current + 1,
            Home: 0,
            End: series.length - 1,
          }
          if (Object.hasOwn(move, e.key)) {
            e.preventDefault()
            highlight(Math.max(0, Math.min(series.length - 1, move[e.key]!)))
          }
        }}
      >
        {series.map(({ chats }, i) => (
          <i
            key={i}
            data-level={Math.min(5, chats)}
            data-on={day === i || undefined}
            onPointerEnter={() => highlight(i)}
          />
        ))}
      </div>
      <div className="activity-summary">
        {active ? (
          <>
            <span>
              {active.chats} {active.chats === 1 ? "chat" : "chats"}
            </span>
            <span>{dayLabel(active.date.toISOString())}</span>
          </>
        ) : (
          <>
            <span>
              {summary ?? `${total} chats · 214 files · 38 automations`}
            </span>
            <span>
              {monthName.format(series[0]!.date)} – {monthName.format(end)}
            </span>
          </>
        )}
      </div>
    </section>
  )
}

function RecentChats() {
  const entries = useDemo((s) => s.examples)
  const archived = useDemo((s) => s.archived)
  const recent = entries
    .map((chat, id) => ({ ...chat, id }))
    .filter((c) => !archived.includes(c.id))
    .sort(
      (a, b) => timeInMinutes(a.time) - timeInMinutes(b.time) || b.id - a.id
    )
  return (
    <section className="start-recent">
      <h2>
        <Clock3 /> Recent chats{" "}
        {recent.length > 3 && (
          <button onClick={() => showOverlay("Search")}>
            {recent.length - 3} more
          </button>
        )}
      </h2>
      {recent.slice(0, 3).map(({ title, id, time }) => (
        <button key={id} onClick={() => selectChat(id)}>
          <MessageCircle />
          <span>{title}</span>
          <small>{time}</small>
        </button>
      ))}
      {!recent.length && (
        <button onClick={() => showOverlay("Archived")}>
          View archived chats
        </button>
      )}
    </section>
  )
}
function timeInMinutes(time: string) {
  if (time === "Now") return 0
  return (
    parseInt(time, 10) *
    (time.endsWith("d") ? 1440 : time.endsWith("h") ? 60 : 1)
  )
}

function StartDashboard() {
  const delta = chatsThisMonth - chatsLastMonth
  return (
    <div className="start-dashboard">
      <ActivityGrid />
      <RecentChats />
      <button
        className="start-budget"
        onClick={() => showReport("tokens", "30d")}
      >
        <span className="start-heading">
          <Gauge /> Usage
        </span>
        <span className="start-total">
          <strong>{compact(month.total.tokens)}</strong> /{" "}
          {compact(budget.tokens)} tokens
        </span>
        <span className="budget-track" aria-hidden>
          <i
            style={{ width: (month.total.tokens / budget.tokens) * 100 + "%" }}
          />
        </span>
        <span>Resets {dayLabel(nextMonth.toISOString())}</span>
      </button>
      <section className="start-files">
        <h2>
          <Files /> Files made for you{" "}
          <button onClick={() => openPanel("Files")}>
            {files.length - 3} more
          </button>
        </h2>
        {files.slice(0, 3).map((file, i) => (
          <button key={file.path} onClick={() => openPanel("Files", file.name)}>
            <FileGlyph name={file.path} />
            <span>{file.name}</span>
            <small>{["2m", "2m", "Yesterday"][i]}</small>
          </button>
        ))}
      </section>
      <section className="start-month">
        <h2>
          <CalendarDays /> This month
        </h2>
        <div>
          <div title="Compared with the same period last month">
            Chats
            <span>
              <strong>{chatsThisMonth}</strong>
              <small data-down={delta < 0}>
                {delta > 0 ? "+" : ""}
                {delta}
              </small>
            </span>
          </div>
          <div>
            Files made
            <span>
              <strong>14</strong>
              <small data-down>−3</small>
            </span>
          </div>
        </div>
      </section>
    </div>
  )
}

function StartLinks({
  activatePane,
  live,
  threadId,
  project,
}: {
  activatePane: () => void
  live?: boolean
  threadId?: string | null
  project?: string
}) {
  return (
    <div className="start-links">
      <ComposerProjectPicker
        activatePane={activatePane}
        startNew={live}
        threadId={threadId}
      >
        <button type="button" aria-label="Work in a folder">
          {live && project ? <FileGlyph name={project} root /> : <FolderOpen />}
          {live && project ? project : "Work in a folder"}
        </button>
      </ComposerProjectPicker>
      <button
        type="button"
        onClick={() =>
          live ? openLivePage("integrations") : showIntegrations()
        }
      >
        Connect apps
        <span>
          <Mark name="GitHub" />
          <Mark name="Slack" />
          <Mark name="Notion" />
        </span>
      </button>
    </div>
  )
}

// Keep the live composer in the same React slot as the first message is sent.
export function NewChat({
  live,
  threadId,
  project,
  active,
  children,
  activatePane,
}: {
  live?: boolean
  threadId?: string | null
  project?: string
  active: boolean
  children: ReactNode
  activatePane: () => void
}) {
  const [target, assign] = useState<string | null>(null)
  // Only the transition to the newly created thread carries text and files.
  // A later sidebar selection must load its own draft as usual.
  useEffect(() => assign(null), [threadId])
  const handoff = useMemo(
    () => (active && live ? { target, assign } : null),
    [active, live, target]
  )
  return (
    <NewChatProjectContext.Provider value={handoff}>
      <div className={active ? "start-page" : "contents"}>
        {active && (
          <h1>
            <img src={assetUrl("favicon.svg")} alt="" draggable={false} />
            BetterC0de
          </h1>
        )}
        <div className={active ? "start-prompt" : "contents"}>
          {children}
          {active && (
            <StartLinks
              activatePane={activatePane}
              live={live}
              threadId={threadId}
              project={project}
            />
          )}
        </div>
        {active &&
          (live ? (
            <LiveDashboard threadId={threadId} activity={ActivityGrid} />
          ) : (
            <StartDashboard />
          ))}
      </div>
    </NewChatProjectContext.Provider>
  )
}
