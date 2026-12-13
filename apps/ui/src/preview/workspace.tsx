import { useRef, useState } from "react"
import { Terminal } from "./terminal"
import {
  AppWindow,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  FileDiff,
  Files,
  FolderOpen,
  GitBranch,
  Globe,
  LayoutDashboard,
  PanelsTopLeft,
  ListChecks,
  Monitor,
  PanelRight,
  RotateCw,
  Smartphone,
  SquareTerminal,
  Triangle,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { WorkspaceRightPanelProps } from "@/hooks/use-app-shell-bundles"
import { usePreferencesStore } from "@/lib/preferences-store"
import { Agents, WorkspaceOverview } from "./agent-summary"
import { WorkspaceFiles } from "./project-files"
import { projectFiles } from "./workspace-data"
import { RepoMapPanel } from "./repo-map-panel"
import { WorkspacePlan, WorkspaceGit } from "./project-status"
import { UsageChart } from "./usage-widgets"
import { Changes, Review } from "./changes"
import {
  examples,
  openPanel,
  reviewFile,
  workspaceViews,
  useDemo,
  type Example,
  type View,
} from "./demo"

const icons: Record<View, LucideIcon> = {
  Overview: LayoutDashboard,
  Files,
  "Repo Map": PanelsTopLeft,
  Changes: FileDiff,
  Plan: ListChecks,
  Git: GitBranch,
  Browser: Globe,
  Terminal: SquareTerminal,
}
const pages = ["Usage", "Agents", "Changes"]
const paths = [
  "localhost:3000/usage",
  "localhost:3000/agents",
  "localhost:3000/changes",
]
function Browser({
  chat,
  openBrowser,
}: {
  chat: Example
  openBrowser: () => void
}) {
  const [index, go] = useState(0)
  const [mobile, resize] = useState(false)
  const [refresh, tick] = useState(0)
  const [history, push] = useState([0])
  const current = history[index] ?? 0
  function navigate(to: number) {
    if (to === current) return
    push([...history.slice(0, index + 1), to])
    go(index + 1)
  }
  return (
    <div data-sample-browser="">
      <div className="browser-line">
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Back"
          disabled={!index}
          onClick={() => go(index - 1)}
        >
          <ArrowLeft />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Forward"
          disabled={index >= history.length - 1}
          onClick={() => go(index + 1)}
        >
          <ArrowRight />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Reload preview"
          onClick={() => tick(refresh + 1)}
        >
          <RotateCw />
        </Button>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button className="address" aria-label="Choose browser page">
              <Globe />
              <span>{paths[current]}</span>
              <ChevronDown />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="preview-menu w-[245px]">
            <DropdownMenuLabel>Preview pages</DropdownMenuLabel>
            {paths.map((path, i) => (
              <DropdownMenuItem key={path} onSelect={() => navigate(i)}>
                <Globe />
                <span className="desk-url">
                  {pages[i]}
                  <small>{path}</small>
                </span>
                {current === i && <Check />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={openBrowser}>
              <AppWindow />
              Open browser start page
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Mobile preview"
          aria-pressed={mobile}
          onClick={() => resize(!mobile)}
        >
          {mobile ? <Monitor /> : <Smartphone />}
        </Button>
      </div>
      <div className="browser-content" data-mobile={mobile}>
        <section key={refresh}>
          <header>
            <span className="pulse-brand">
              <Triangle /> Pulse
            </span>
            <button
              className="desk-online"
              title="Show server output"
              onClick={() => openPanel("Terminal")}
            >
              Local <ArrowUpRight />
            </button>
          </header>
          {current === 0 ? (
            <UsageChart />
          ) : current === 1 ? (
            <Agents />
          ) : (
            <Changes chat={chat} />
          )}
        </section>
      </div>
    </div>
  )
}

function SampleRepoMap({ chat }: { chat: Example }) {
  const staged = useDemo((s) => s.staged)
  const files = projectFiles(chat)
  const changed = files.filter((file) => file.patch)
  const name = (path: string) =>
    files.find((file) => file.path === path)?.name ?? path
  return (
    <RepoMapPanel
      title="Pulse"
      branch={"feat/" + chat.test}
      changedFiles={changed.length}
      files={files.map((file) => ({
        path: file.path,
        lines: file.start - 1 + file.lines.length,
        ...(file.patch
          ? {
              status: staged.includes(file.path)
                ? ("staged" as const)
                : ("unstaged" as const),
              added: file.patch.added,
              removed: file.patch.removed,
              agentIds: ["developer"],
            }
          : {}),
      }))}
      agents={[
        { id: "developer", name: "Developer" },
        {
          id: "explorer",
          name: "Explorer",
          file: "src/" + chat.read,
          action: "read",
        },
        {
          id: "reviewer",
          name: "Reviewer",
          file: "tests/" + chat.test + ".test.ts",
          action: "read",
        },
      ]}
      onOpenFile={(path) => openPanel("Files", name(path))}
      onReviewFile={(path) => reviewFile(name(path))}
    />
  )
}

function Details({ view, chat }: { view: View; chat: Example }) {
  return (
    <div
      className="inspect-panel"
      data-workspace-files={view === "Files" ? "" : undefined}
    >
      {view === "Overview" ? (
        <WorkspaceOverview chat={chat} />
      ) : view === "Repo Map" ? (
        <SampleRepoMap chat={chat} />
      ) : view === "Files" ? (
        <WorkspaceFiles chat={chat} />
      ) : view === "Plan" ? (
        <WorkspacePlan chat={chat} />
      ) : (
        <WorkspaceGit chat={chat} />
      )}
    </div>
  )
}

export function SampleWorkspace({
  rightSidebarOpen: open,
  rightSidebarWidth,
  onResizeStart,
  setRightSidebarOpen,
  setWorkspaceTab,
}: WorkspaceRightPanelProps) {
  const {
    id,
    examples: list,
    panel,
    previousPanel,
    logs,
    focusedFile,
  } = useDemo()
  const selected = list[id ?? 0]
  const chat =
    !selected || selected.research || selected.draft ? examples[0]! : selected
  const inlineTerminal = usePreferencesStore((s) => s.terminalOpen)
  const pointerSelection = useRef(false)
  const Icon = icons[panel]
  const toggle = () => useDemo.setState({ logs: !logs })
  function realBrowser() {
    useDemo.setState({ enabled: false })
    setWorkspaceTab("browser")
  }
  return (
    <aside
      data-workspace-panel=""
      data-sample-workspace=""
      hidden={!open}
      inert={!open}
      style={{ width: open ? rightSidebarWidth : 0 }}
      className="relative flex min-w-0 shrink-0 flex-col overflow-hidden rounded-xl border"
    >
      <div
        aria-hidden="true"
        onMouseDown={onResizeStart}
        className="absolute inset-y-0 left-0 z-10 w-1 cursor-ew-resize"
      />
      <header data-workspace-header="">
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button className="view-trigger" aria-label="Change workspace view">
              <Icon />
              {panel}
              <ChevronDown />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="preview-menu workspace-menu min-w-56"
            onPointerDownCapture={() => {
              pointerSelection.current = true
            }}
            onKeyDownCapture={() => {
              pointerSelection.current = false
            }}
            onCloseAutoFocus={(event) => {
              if (pointerSelection.current) event.preventDefault()
              pointerSelection.current = false
            }}
            align="start"
          >
            <DropdownMenuLabel>Workspace</DropdownMenuLabel>
            {workspaceViews.map((label) => {
              const Symbol = icons[label]
              return (
                <DropdownMenuItem key={label} onSelect={() => openPanel(label)}>
                  <Symbol />
                  {label}
                  {label === panel ? (
                    <Check />
                  ) : label === "Changes" ? (
                    <small>2 files</small>
                  ) : label === "Git" ? (
                    <small>feat/{chat.test}</small>
                  ) : label === "Plan" ? (
                    <small>4 / 4</small>
                  ) : label === "Browser" ? (
                    <small className="desk-online">Local</small>
                  ) : null}
                </DropdownMenuItem>
              )
            })}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={realBrowser}>
              <AppWindow />
              Open browser start page
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                useDemo.setState({ enabled: false })
                setWorkspaceTab("overview")
              }}
            >
              <FolderOpen />
              Connect a folder
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span />
        {([panel === "Files" ? "Repo Map" : "Files", "Changes"] as const).map(
          (name) => {
            const Shortcut = icons[name]
            return panel === name ? null : (
              <Button
                className="desk-shortcut"
                key={name}
                size="icon-xs"
                variant="ghost"
                title={name}
                aria-label={"Show " + name.toLowerCase()}
                onClick={() => openPanel(name)}
              >
                <Shortcut />
              </Button>
            )
          }
        )}
        {panel !== "Browser" && (
          <Button
            size="icon-xs"
            variant="ghost"
            title="Browser"
            aria-label="Show browser"
            onClick={() => openPanel("Browser")}
          >
            <Globe />
          </Button>
        )}
        {panel !== "Terminal" && !inlineTerminal && (
          <Button
            variant="ghost"
            size="icon-xs"
            title="Toggle terminal"
            aria-label="Toggle terminal"
            aria-pressed={logs}
            onClick={toggle}
          >
            <SquareTerminal />
          </Button>
        )}
        <i aria-hidden className="desk-rule" />
        <Button
          variant="ghost"
          size="icon-xs"
          title="Close workspace"
          aria-label="Close workspace"
          onClick={() => {
            setRightSidebarOpen(false)
            useDemo.setState({ mobile: "main" })
          }}
        >
          <PanelRight />
        </Button>
      </header>
      {panel === "Browser" ? (
        <Browser chat={chat} openBrowser={realBrowser} />
      ) : panel === "Changes" ? (
        <Review key={(focusedFile ?? "all") + chat.test} chat={chat} />
      ) : panel === "Terminal" ? null : (
        <Details
          key={panel + chat.test + (focusedFile ?? "")}
          view={panel}
          chat={chat}
        />
      )}
      {(panel === "Terminal" || (logs && !inlineTerminal)) && (
        <Terminal
          key={id}
          chat={chat}
          full={panel === "Terminal"}
          close={panel === "Terminal" ? () => openPanel(previousPanel) : toggle}
        />
      )}
    </aside>
  )
}
