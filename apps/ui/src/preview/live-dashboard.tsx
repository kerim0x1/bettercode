import { useMemo, type ComponentType } from "react"
import {
  CalendarDays,
  Clock3,
  Files,
  FolderOpen,
  Gauge,
  MessageCircle,
} from "lucide-react"
import type { ChatThread } from "@betterc0de/schema"
import { useChatStore } from "@/lib/chat-store"
import { useSettingsStore } from "@/lib/settings-store"
import { appUiActions } from "@/lib/app-ui-store"
import { openChatFromList } from "@/lib/chat-list-nav"
import { openArchivedChats } from "@/lib/chat-list-dialogs"
import { changedFilesAfter } from "@/lib/message-rewind"
import { resolveWorkspaceFilePath } from "@/lib/editor-path"
import { usePreferencesStore } from "@/lib/preferences-store"
import { timeAgo } from "@/lib/format"
import {
  rangeDays,
  localDayKey,
  formatCompact,
  formatMoney,
} from "@/lib/usage-overview"
import { useUsageSummary } from "./live-usage"
import { FileGlyph } from "./changes"
import { openLiveUsage } from "./live-navigation"
import { useDemo } from "./demo"
import { ComposerProjectPicker } from "@/components/chat/composer-context-chips"

// Do not hydrate old transcripts for dashboard stats. The activity grid uses
// the lightweight chat list; recent edits come from already-loaded answers.
export function dashboardData(
  threads: ChatThread[],
  archived: string[],
  now: number
) {
  const hidden = new Set(archived)
  const chats = threads
    .filter((t) => !hidden.has(t.id) && (t.messages.length || t.messageCount))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const month = localDayKey(now).slice(0, 7)
  const counts = new Map<string, number>()
  const edits = new Map<string, ChatThread>()
  const workspaces = new Set<string>()
  const monthlyProjects = new Set<string>()
  let monthly = 0
  for (const thread of chats) {
    const date = localDayKey(Date.parse(thread.createdAt))
    counts.set(date, (counts.get(date) ?? 0) + 1)
    if (thread.projectPath) workspaces.add(thread.projectPath)
    if (date.startsWith(month)) {
      monthly++
      if (thread.projectPath) monthlyProjects.add(thread.projectPath)
    }
    const root = thread.worktreePath || thread.projectPath
    if (!root || edits.size >= 3) continue
    for (const file of changedFilesAfter(thread.messages, 0).reverse()) {
      const path = resolveWorkspaceFilePath(root, file)
      if (!edits.has(path)) edits.set(path, thread)
      if (edits.size === 3) break
    }
  }
  const series = rangeDays([], 280, now).map((key) => ({
    date: new Date(key + "T00:00:00Z"),
    chats: counts.get(key) ?? 0,
  }))
  return {
    chats,
    series,
    edits,
    monthly,
    projects: workspaces.size,
    monthlyProjects: monthlyProjects.size,
  }
}

export function LiveDashboard({
  activity: Grid,
  threadId,
}: {
  activity: ComponentType<{
    series: { date: Date; chats: number }[]
    summary: string
  }>
  threadId?: string | null
}) {
  const threads = useChatStore((s) => s.threads)
  const archived = useSettingsStore((s) => s.archivedThreadIds)
  const { days, tokens, cost, partialCost, status, loadedAt } =
    useUsageSummary()
  const { chats, series, edits, monthly, projects, monthlyProjects } = useMemo(
    () => dashboardData(threads, archived, loadedAt || Date.now()),
    [threads, archived, loadedAt]
  )
  function openFile(thread: ChatThread, path: string) {
    openChatFromList(thread.id, thread.title)
    usePreferencesStore
      .getState()
      .setMultiple({ rightSidebarOpen: true, workspaceTab: "files" })
    appUiActions().setEditingFile(path)
    useDemo.setState({ mobile: "right" })
  }
  return (
    <div className="start-dashboard">
      <Grid
        series={series}
        summary={`${chats.length} chats · ${projects} projects`}
      />
      <section className="start-recent">
        <h2>
          <Clock3 /> Recent chats
          {chats.length > 3 && (
            <button onClick={() => appUiActions().setChatSearch(" ")}>
              {chats.length - 3} more
            </button>
          )}
        </h2>
        {chats.slice(0, 3).map((t) => (
          <button
            key={t.id}
            title={t.projectPath}
            onClick={() => openChatFromList(t.id, t.title)}
          >
            <MessageCircle />
            <span>{t.title || "New chat"}</span>
            <small>{timeAgo(t.updatedAt)}</small>
          </button>
        ))}
        {!chats.length && (
          <>
            <p className="my-2 text-muted-foreground">
              Your recent chats will appear here.
            </p>
            <button onClick={openArchivedChats}>View archived chats</button>
          </>
        )}
      </section>
      <button className="start-budget" onClick={() => openLiveUsage("tokens")}>
        <span className="start-heading">
          <Gauge /> Usage
        </span>
        <span className="start-total">
          <strong>{days.length ? formatCompact(tokens) : status}</strong>
          {days.length ? " tokens" : ""}
        </span>
        <span>
          {cost !== null
            ? (partialCost ? "≥ " : "") + formatMoney(cost) + " · "
            : ""}
          Last 30 days
        </span>
      </button>
      <section className="start-files">
        <h2>
          <Files /> Recent edits
        </h2>
        {[...edits].map(([path, t]) => (
          <button key={path} title={path} onClick={() => openFile(t, path)}>
            <FileGlyph name={path} />
            <span>{path.split(/[/\\]/).pop()}</span>
            <small>{t.projectName}</small>
          </button>
        ))}
        {!edits.size && (
          <>
            <p className="my-2 text-muted-foreground">
              No edits in your open conversations.
            </p>
            <ComposerProjectPicker threadId={threadId} startNew>
              <button type="button" className="flex items-center gap-1">
                <FolderOpen className="size-3" /> Choose a project
              </button>
            </ComposerProjectPicker>
          </>
        )}
      </section>
      <section className="start-month">
        <h2>
          <CalendarDays /> This month
        </h2>
        <div>
          <div>
            Chats
            <span>
              <strong>{monthly}</strong>
            </span>
          </div>
          <div>
            Projects
            <span>
              <strong>{monthlyProjects}</strong>
            </span>
          </div>
        </div>
      </section>
    </div>
  )
}
