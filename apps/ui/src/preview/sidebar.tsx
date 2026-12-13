import { useAppUiStore } from "@/lib/app-ui-store"
import { assetUrl } from "@/lib/asset-url"
import { showStudio, showIntegrations, useStudio } from "./studio-store"
import { useState, useRef, type ComponentPropsWithoutRef } from "react"
import {
  Archive,
  Coins,
  Box,
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  ChevronsUpDown,
  Code2,
  Ellipsis,
  Frame,
  Gauge,
  Layers,
  MessageSquare,
  PanelLeft,
  Pin,
  PinOff,
  UsersRound,
  Plug,
  Plus,
  Settings,
  SquarePen,
  Columns2,
  Rows2,
  Workflow,
} from "lucide-react"
import { SAMPLE_DRAG_TYPE } from "@/components/layout/panes/pane-drop-zone"
import { sampleTab } from "./sample-panes"
import { FileGlyph } from "./patch-ui"
import { APP_MODES } from "@/components/sidebar/sidebar-mode-switch"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { usePreferencesStore } from "@/lib/preferences-store"
import {
  selectChat,
  showDirectory,
  showOverlay,
  showReport,
  toggleArchive,
  togglePin,
  useDemo,
} from "./demo"
import { CompactSample } from "./compact-sample"
import { findFleetAgent, fleetSignal, useFleet } from "./fleet-data"
import { demoAvailable } from "@/lib/ui-preview"
import { openArchivedChats } from "@/lib/chat-list-dialogs"
import {
  openLivePage,
  newLiveChat,
  openLiveUsage,
  useLiveNavigation,
} from "./live-navigation"
import { LiveQuota } from "./live-usage"
import { Quota } from "./usage-widgets"

type Mode = (typeof APP_MODES)[number]["id"]
const modes = {
  agent: [Layers, "Work with coding agents"],
  editor: [Code2, "Edit files and review changes"],
  design: [Frame, "Design on a canvas"],
} as const

export function ModePicker({
  mode,
  select,
  collapse,
}: {
  mode: Mode
  select: (mode: Mode) => void
  collapse: () => void
}) {
  const enabled = useDemo((s) => s.enabled)
  const [Icon] = modes[mode]
  return (
    <header data-mode-header="">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="mode-trigger"
            aria-label="Switch mode"
          >
            <Icon size={20} strokeWidth={1.7} />
            {APP_MODES.find((m) => m.id === mode)?.label}
            <ChevronDown size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          sideOffset={7}
          className="preview-menu w-[254px]"
        >
          <DropdownMenuLabel>Workspace mode</DropdownMenuLabel>
          {APP_MODES.map(({ id, label }) => {
            const [Symbol, detail] = modes[id]
            return (
              <DropdownMenuItem
                key={id}
                onSelect={() => {
                  if (enabled) showDirectory(null)
                  else
                    window.dispatchEvent(new Event("betterc0de:show-workspace"))
                  select(id)
                }}
                aria-label={label + " mode"}
              >
                <Symbol />
                <span className="menu-copy">
                  {label}
                  <small>{detail}</small>
                </span>
                {id === mode && <Check />}
              </DropdownMenuItem>
            )
          })}
          {demoAvailable && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() =>
                  useDemo.setState({
                    enabled: !enabled,
                    report: null,
                    directory: null,
                    mobile: "main",
                  })
                }
              >
                <Box /> {enabled ? "Hide demo data" : "Show demo data"}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="mode-brand">
        <img src={assetUrl("favicon.svg")} alt="" draggable={false} />
        BetterC0de
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Collapse sidebar"
        title="Collapse sidebar"
        onClick={collapse}
      >
        <PanelLeft />
      </Button>
    </header>
  )
}

export function SampleActions({
  newTask,
  sample,
}: {
  newTask: () => void
  sample: boolean
}) {
  const page = useLiveNavigation((s) => s.page)
  const count = useStudio((s) => s.agents.length)
  const integrations = useDemo((s) => s.directory === "integrations")
  return (
    <div data-sample-actions="">
      <div className="start-chat">
        <button onClick={() => (sample ? selectChat(null) : newLiveChat())}>
          <SquarePen />
          New chat
        </button>
        <button
          aria-label="New Task"
          title="New Task · Ctrl N"
          onClick={newTask}
        >
          <Plus />
        </button>
      </div>
      <button
        aria-current={page === "agents" ? "page" : undefined}
        onClick={() => (sample ? showStudio("agents") : openLivePage("agents"))}
      >
        <UsersRound />
        Agents{sample && <span>{count}</span>}
      </button>
      <button
        aria-current={page === "workflow" ? "page" : undefined}
        onClick={() =>
          sample ? showStudio("workflow-builder") : openLivePage("workflow")
        }
      >
        <Workflow />
        Workflows
      </button>
      <button
        data-action="integrations"
        aria-current={
          (sample ? integrations : page === "integrations") ? "page" : undefined
        }
        onClick={() =>
          sample ? showIntegrations() : openLivePage("integrations")
        }
      >
        <Plug />
        Integrations
      </button>
    </div>
  )
}

export function SampleMenu({ id }: { id: number }) {
  const pinned = useDemo((s) => s.pinned.includes(id))
  const active = useDemo((s) => s.id === id)
  const splitting = useRef(false)
  const split = (side: "right" | "bottom") => {
    splitting.current = true
    selectChat(active ? null : id, side)
  }
  return (
    <DropdownMenuContent
      onCloseAutoFocus={(event) => {
        if (!splitting.current) return
        splitting.current = false
        event.preventDefault()
        document
          .querySelector<HTMLTextAreaElement>(
            '[data-sample-pane="active"] textarea[name="message"]'
          )
          ?.focus({ preventScroll: true })
      }}
      className="preview-menu min-w-44"
      align="end"
      sideOffset={6}
    >
      <DropdownMenuItem onSelect={() => selectChat(null)}>
        <Plus />
        New chat
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => split("right")}>
        <Columns2 />
        {active ? "New chat to the right" : "Open to the right"}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => split("bottom")}>
        <Rows2 />
        {active ? "New chat below" : "Open below"}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => togglePin(id)}>
        {pinned ? <PinOff /> : <Pin />}
        {pinned ? "Unpin chat" : "Pin chat"}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => toggleArchive(id)}>
        <Archive />
        Archive chat
      </DropdownMenuItem>
    </DropdownMenuContent>
  )
}

export function SampleHistory({ layout }: { layout: string }) {
  const { agents, startedAt } = useFleet()
  const {
    id,
    examples,
    pinned,
    archived,
    report,
    directory,
    statuses,
    runningSince,
    replays,
  } = useDemo()
  const showCurrent =
    useAppUiStore((s) => !s.settingsOpen) && !directory && !report
  const [folded, setFolded] = useState(false)
  // Mouse hover and keyboard focus can land on different chats at once.
  const [detailId, setDetailId] = useState<number | null>(null)
  const rows = examples
    .map((_, i) => i)
    .filter((i) => !archived.includes(i))
    .sort((a, b) => {
      const priority = (index: number) =>
        examples[index]?.draft
          ? 2
          : layout === "compact" && examples[index]?.orchestrator
            ? 1
            : 0
      return priority(b) - priority(a)
    })
  const groups = [
    { label: "Pinned", items: rows.filter((i) => pinned.includes(i)) },
    {
      label: layout === "folders" ? "Pulse" : "Recent chats",
      items: rows.filter((i) => !pinned.includes(i)),
    },
  ]
  return (
    <div data-sample-history={layout}>
      {groups.map(
        ({ label, items }) =>
          items.length > 0 && (
            <section key={label}>
              {label === "Pulse" ? (
                <button
                  className="history-project"
                  aria-expanded={!folded}
                  onClick={() => setFolded(!folded)}
                >
                  <FileGlyph name={label} root expanded={!folded} />
                  {label}
                  <ChevronDown />
                </button>
              ) : label === "Pinned" ? null : (
                <h3>{label}</h3>
              )}
              {!(label === "Pulse" && folded) &&
                items.map((i) => {
                  const entry = examples[i]!
                  const task = entry.fleetTask
                    ? findFleetAgent(agents, entry.fleetTask)
                    : undefined
                  const status = task
                    ? fleetSignal(task)
                    : (statuses[i] ?? "idle")
                  const Icon = pinned.includes(i) ? Pin : MessageSquare
                  const button: ComponentPropsWithoutRef<"button"> = {
                    draggable: true,
                    onDragStart: (event) => {
                      setDetailId(null)
                      event.dataTransfer.effectAllowed = "move"
                      event.dataTransfer.setData(
                        SAMPLE_DRAG_TYPE,
                        JSON.stringify({
                          threadId: sampleTab(i).id,
                          label: entry.title,
                        })
                      )
                    },
                    onClick: () => {
                      setDetailId(null)
                      selectChat(i)
                    },
                    "aria-current":
                      showCurrent && id === i ? "page" : undefined,
                  }

                  return (
                    <div
                      className="history-row"
                      key={i}
                      data-active={showCurrent && id === i}
                    >
                      {layout === "compact" ? (
                        <CompactSample
                          button={button}
                          details={{
                            open: detailId === i,
                            onOpenChange: (open) => {
                              if (open) setDetailId(i)
                              else
                                setDetailId((current) =>
                                  current === i ? null : current
                                )
                            },
                          }}
                          id={i}
                          entry={entry}
                          status={
                            replays[i] !== undefined
                              ? "working"
                              : status === "question"
                                ? "idle"
                                : status
                          }
                          start={
                            runningSince[i] ??
                            (task && "restartedAt" in task
                              ? task.restartedAt
                              : undefined) ??
                            startedAt - (task?.seconds ?? entry.seconds) * 1000
                          }
                        />
                      ) : (
                        <button {...button} title={entry.title}>
                          <Icon />
                          <span>
                            {entry.title}
                            {layout === "cards" && !entry.draft && (
                              <small>{entry.file}</small>
                            )}
                          </span>
                          <time>{entry.time}</time>
                        </button>
                      )}
                      <DropdownMenu
                        modal={false}
                        onOpenChange={(open) => {
                          if (open) setDetailId(null)
                        }}
                      >
                        <DropdownMenuTrigger asChild>
                          <button aria-label={"Options for " + entry.title}>
                            <Ellipsis />
                          </button>
                        </DropdownMenuTrigger>
                        <SampleMenu id={i} />
                      </DropdownMenu>
                    </div>
                  )
                })}
            </section>
          )
      )}
      {archived.length > 0 && (
        <button
          className="history-project"
          onClick={() => showOverlay("Archived")}
        >
          <Archive />
          Archived chats <span>{archived.length}</span>
        </button>
      )}
    </div>
  )
}

function Portrait() {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className="demo-portrait">
      <circle cx="32" cy="32" r="32" fill="#e6af7f" />
      <path d="M5 64q2-16 21-19l15-1q12 2 17 20" fill="#35302c" />
      <path d="M24 33l-1 14q10 9 16-2l-1-9" fill="#b46e49" />
      <path
        d="M18 22q3-14 18-12 14 2 13 19l2 5-4 1q-2 12-15 9l-10-8-4-10"
        fill="#f3c497"
      />
      <path
        d="M17 33q-7-10-1-17-1-4 7-6 7-7 14-3 9-2 12 4 7 9-5 10l-11-2q3 7-6 9l-2 8-6-4"
        fill="#2b2521"
      />
      <circle cx="21" cy="31" r="5" fill="#e6ab7b" />
      <path
        d="M26 27h24m-20 1q2 11 10 2v-3m3 0q1 9 7 4v-3"
        stroke="#28221d"
        strokeWidth="2"
        fill="#28221d"
      />
      <path
        d="M39 37q3 2 6 0"
        fill="none"
        stroke="#78483a"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function Account({
  name,
  user,
  settings,
  inStudio = false,
}: {
  inStudio?: boolean
  name: string
  user: string
  settings: () => void
}) {
  const enable = useDemo((s) => s.enabled)
  function action(callback: () => void) {
    return () => {
      if (inStudio) showStudio(null)
      callback()
    }
  }
  const display = name || user || (enable ? "Alex Morgan" : "Local profile")
  const profile = (
    <>
      <Avatar size="default">
        {user ? (
          <AvatarImage
            src={
              "https://github.com/" + encodeURIComponent(user) + ".png?size=64"
            }
            alt=""
          />
        ) : null}
        <AvatarFallback>
          {name || user ? display.slice(0, 2).toUpperCase() : <Portrait />}
        </AvatarFallback>
      </Avatar>
      <span className="menu-copy">
        {display}
        <small>
          {user ? "@" + user : enable ? "Pro · Demo" : "Local workspace"}
        </small>
      </span>
    </>
  )
  return (
    <>
      {!inStudio && (enable ? <Quota /> : <LiveQuota />)}
      <DropdownMenu modal={inStudio}>
        <DropdownMenuTrigger asChild>
          <button className="sample-account" aria-label="Profile menu">
            {profile}
            <ChevronsUpDown />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={10}
          className="preview-menu w-[242px]"
        >
          <div className="profile-summary">{profile}</div>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={action(settings)}>
            <Settings />
            Settings
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={action(() =>
              window.dispatchEvent(new CustomEvent("betterc0de:open-usage"))
            )}
          >
            <ChartNoAxesColumn />
            Usage
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={action(() =>
              enable ? showReport("cost") : openLiveUsage("cost")
            )}
          >
            <Coins />
            API costs
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={action(() =>
              window.dispatchEvent(new CustomEvent("betterc0de:open-limits"))
            )}
          >
            <Gauge />
            Limits
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={action(() =>
              enable ? showOverlay("Archived") : openArchivedChats()
            )}
          >
            <Archive />
            Archived chats
          </DropdownMenuItem>
          {demoAvailable && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={action(() =>
                  useDemo.setState({
                    enabled: !enable,
                    report: null,
                    directory: null,
                    mobile: "main",
                  })
                )}
              >
                <Box />
                {enable ? "Hide demo data" : "Show demo data"}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

export function SidebarRestore() {
  const open = usePreferencesStore((s) => s.sidebarOpen)
  return !open ? (
    <Button
      className="restore-sidebar"
      variant="ghost"
      size="icon-sm"
      aria-label="Open sidebar"
      onClick={() => usePreferencesStore.getState().set("sidebarOpen", true)}
    >
      <PanelLeft />
    </Button>
  ) : null
}
