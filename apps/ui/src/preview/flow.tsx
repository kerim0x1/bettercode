import { useEffect, useState } from "react"
import {
  AlertTriangle,
  Bell,
  Braces,
  Calculator,
  Check,
  CheckCircle,
  ChevronDown,
  Clock3,
  Database,
  FileText,
  FileUp,
  Flag,
  GitBranch,
  Globe,
  ListFilter,
  Mail,
  Merge,
  MessageCircle,
  Network,
  PanelLeft,
  Pause,
  Play,
  Plus,
  Rocket,
  RotateCw,
  Square,
  UserPlus,
  Webhook,
  Workflow,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ThinkingLoader } from "./affect/thinking-loader"
import { connectionActive, useStudio, showStudio } from "./studio-store"
import {
  draftNode,
  flowStates,
  flows,
  graphFor,
  palette,
  removeLeaf,
  type FlowType,
  type RunPhase,
  type NodeInfo,
} from "./flow-data"
import { FlowCanvas } from "./flow-canvas"
import { FlowAssistant, ResolveHubSpot } from "./flow-assistant"
import { FlowLogs, TraceInspector } from "./flow-inspector"

const icons = [
  UserPlus,
  FileUp,
  Clock3,
  Webhook,
  Network,
  Globe,
  Calculator,
  FileText,
  CheckCircle,
  GitBranch,
  Merge,
  Pause,
  RotateCw,
  Database,
  Bell,
  Mail,
  Braces,
  Flag,
]
function Palette({
  after,
  add,
  close,
}: {
  after: string
  add: (label: string, category: string) => void
  close: () => void
}) {
  let i = 0
  return (
    <aside className="flow-palette">
      <h3>
        Nodes
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={close}
          aria-label="Close nodes"
        >
          <X />
        </Button>
      </h3>
      <small>After {after}</small>
      {Object.entries(palette).map(([group, labels]) => (
        <div key={group}>
          <h4>
            {group} <span>{labels.length}</span>
          </h4>
          {labels.map((label) => {
            const Icon = icons[i++]!
            return (
              <button key={label} onClick={() => add(label, group)}>
                <Icon />
                {label}
                <Plus />
              </button>
            )
          })}
        </div>
      ))}
    </aside>
  )
}

function NodeSettings({
  node,
  leaf,
  save,
  remove,
  close,
}: {
  node: NodeInfo
  leaf: boolean
  save: (next: NodeInfo) => void
  remove: () => void
  close: () => void
}) {
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <DialogContent className="preview-dialog">
        <DialogTitle>Edit step</DialogTitle>
        <DialogDescription>{node.group} · Sample workflow</DialogDescription>
        <form
          className="flow-settings"
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            const get = (name: string) => String(data.get(name) ?? "").trim()
            if (get("name") && get("detail") && get("model"))
              save({
                ...node,
                configured: true,
                name: get("name"),
                detail: get("detail"),
                model: get("model"),
              })
          }}
        >
          <label>
            Name
            <input
              name="name"
              required
              maxLength={54}
              defaultValue={node.name}
            />
          </label>
          <label>
            Instructions
            <input
              name="detail"
              required
              maxLength={120}
              defaultValue={node.detail}
            />
          </label>
          <label>
            Source or model
            <input
              name="model"
              required
              maxLength={60}
              defaultValue={node.model}
            />
          </label>
          <div>
            {leaf && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={remove}
              >
                Remove step
              </Button>
            )}
            <Button type="submit" size="sm">
              Save step
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function FlowSwitcher({ page }: { page: FlowType }) {
  const builder = page === "workflow-builder",
    trace = page === "agent-orchestration"
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flow-name">
          {builder ? (
            <>
              <span className="flow-team">Pulse</span>
              <small>/</small>
            </>
          ) : trace ? (
            <Network />
          ) : (
            <Workflow />
          )}
          <strong>{flows[page]}</strong>
          <small>{trace ? "run_8f3a2c" : "Demo"}</small>
          <ChevronDown />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="preview-menu" align="start">
        {Object.entries(flows).map(([key, title]) => (
          <DropdownMenuItem
            key={key}
            onSelect={() => showStudio(key as FlowType)}
          >
            {title}
            {page === key && <Check />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
function RunControl({ mode, pause }: { mode: RunPhase; pause: () => void }) {
  const running = mode === "running"
  const action = running
    ? "Pause run"
    : mode === "paused"
      ? "Resume run"
      : mode === "idle"
        ? "Test run"
        : "Run again"
  return (
    <Button
      variant={running ? "outline" : "default"}
      size="xs"
      title={action}
      aria-label={action}
      onClick={pause}
    >
      {running ? <Pause /> : <Play />}
      <span>{action}</span>
    </Button>
  )
}
const runLabels: Record<RunPhase, string> = {
  idle: "Ready",
  running: "Running",
  paused: "Paused",
  stopped: "Stopped",
  done: "Done",
}
export function Flow({ page }: { page: FlowType }) {
  const trace = page === "agent-orchestration",
    builder = page === "workflow-builder",
    board = page === "ai-chat-agents"
  const assistant = page.startsWith("ai-")
  const [items, setItems] = useState(() => graphFor(page))
  const [mode, setMode] = useState<RunPhase>(builder ? "idle" : "running")
  const [tick, advance] = useState(trace ? 11 : board ? 1 : 0)
  const [skip, omit] = useState(false)
  const [published, publish] = useState(false)
  const [paletteOpen, paletteVisible] = useState(
    builder && window.innerWidth > 790
  )
  const [drawer, openDrawer] = useState(trace || page === "ai-chat-workflow")
  const [showChat, toggleChat] = useState(assistant && window.innerWidth > 760)
  const [editing, configure] = useState<NodeInfo | null>(null)
  const adding = editing !== null && !items.includes(editing)
  const [selected, select] = useState(-1)
  const linked = useStudio((s) =>
    connectionActive(s, s.provider || "claude", "HubSpot")
  )
  const blocked = board && !linked && !skip && tick === 1
  const review = trace && tick === 11 && mode === "running"
  const states = flowStates(page, items, tick, mode, blocked)
  const running = mode === "running"
  const status = (blocked && running) || review ? "Needs you" : runLabels[mode]
  const current = selected === -1 ? Math.min(items.length - 1, tick) : selected
  const lastLeaf =
    items.length === 7 && !items.some((n) => n.parent === 4)
      ? 4
      : items.length - 1
  const parent =
    selected < 0 || items.some((n) => n.parent === selected)
      ? lastLeaf
      : selected
  useEffect(() => {
    if (!running || blocked || review) return
    const timeout = setTimeout(
      () => {
        if (tick === items.length - 1) setMode("done")
        else advance(tick + 1)
      },
      trace ? 1520 : 1900
    )
    return () => clearTimeout(timeout)
  }, [running, blocked, review, tick, items.length, trace])
  function start() {
    advance(board ? 1 : 0)
    select(-1)
    setMode("running")
    if (!board) openDrawer(true)
    if (builder) paletteVisible(false)
  }
  function pause() {
    if (running) setMode("paused")
    else if (mode === "paused") setMode("running")
    else start()
  }
  function change(next: NodeInfo[], chosen: number) {
    setItems(next)
    select(chosen)
    configure(null)
    setMode("idle")
    advance(0)
    publish(false)
    openDrawer(false)
  }
  function pick(i: number) {
    select(i)
    if (builder && !running) configure(items[i]!)
    else openDrawer(true)
    if (window.innerWidth <= 760) toggleChat(false)
  }
  const toggle = <RunControl mode={mode} pause={pause} />
  return (
    <main data-flow={page}>
      {assistant && (
        <FlowAssistant
          open={showChat}
          close={() => toggleChat(false)}
          page={page}
          items={items}
          blocked={blocked}
          skipped={skip}
          skip={() => omit(true)}
          status={status}
          focus={pick}
          restart={start}
          next={() => showStudio(board ? "ai-chat-workflow" : "ai-chat-agents")}
        />
      )}
      <div className="flow-viewport">
        <header className="flow-bar">
          {assistant && (
            <Button
              variant="ghost"
              size="icon-xs"
              title="Toggle assistant"
              aria-label="Toggle assistant"
              onClick={() => toggleChat(!showChat)}
            >
              <MessageCircle />
            </Button>
          )}
          <FlowSwitcher page={page} />
          {builder && !paletteOpen && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => paletteVisible(true)}
            >
              <PanelLeft /> Nodes
            </Button>
          )}
          <span />
          {board && (
            <>
              <small>
                {states.slice(1).filter((s) => s === "Done").length}/4 done
              </small>
              <span className="flow-state" data-state={status}>
                {blocked && <AlertTriangle />}
                {status}
              </span>
            </>
          )}
          {trace && (
            <>
              {review && (
                <Button variant="outline" size="xs" onClick={() => advance(12)}>
                  Approve draft
                </Button>
              )}
              {toggle}
              <Button
                variant="outline"
                size="xs"
                disabled={mode === "done" || mode === "stopped"}
                onClick={() => setMode("stopped")}
              >
                <Square /> Stop
              </Button>
            </>
          )}
          {!board && !trace && (
            <Button
              size="xs"
              title="Preview only. No external actions."
              aria-pressed={published}
              onClick={() => publish(!published)}
            >
              {published ? <Check /> : <Rocket />}
              {published ? "Published · Demo" : "Publish"}
            </Button>
          )}
          <Button
            size="icon-xs"
            variant="ghost"
            title="Back to chat"
            aria-label="Close workflow"
            onClick={() => showStudio(null)}
          >
            <X />
          </Button>
        </header>
        <div className="flow-stage" data-palette={paletteOpen}>
          {paletteOpen && (
            <Palette
              after={items[parent]!.name}
              close={() => paletteVisible(false)}
              add={(label, group) => {
                configure(draftNode(items, parent, label, group))
                if (window.innerWidth < 900) paletteVisible(false)
              }}
            />
          )}
          <FlowCanvas
            skipped={skip}
            page={page}
            items={items}
            states={states}
            selected={selected}
            select={pick}
            insert={(i) => {
              select(i)
              paletteVisible(true)
            }}
            blocker={
              blocked ? (
                <div className="blocker-card">
                  <strong>
                    <AlertTriangle />
                    HubSpot isn’t connected
                  </strong>
                  <span>Needed for the forecast slide</span>
                  <ResolveHubSpot compact skip={() => omit(true)} />
                </div>
              ) : undefined
            }
          >
            {builder && (
              <button
                aria-label="Toggle node palette"
                onClick={() => paletteVisible(!paletteOpen)}
              >
                <Plus />
              </button>
            )}
            {!trace && toggle}
            {!drawer && (
              <button
                onClick={() => openDrawer(true)}
                aria-label={trace ? "Open trace" : "Open logs"}
              >
                <ListFilter /> {trace ? "Trace" : "Logs"}
              </button>
            )}
          </FlowCanvas>
        </div>
        {page === "ai-chat-workflow" && (
          <span className="workflow-status" role="status">
            {running ? (
              <ThinkingLoader phases={["Running…"]} size="sm" variant="plain" />
            ) : (
              status
            )}
          </span>
        )}
        {drawer &&
          (trace ? (
            <TraceInspector
              items={items}
              states={states}
              selected={current}
              select={select}
              close={() => openDrawer(false)}
            />
          ) : (
            <FlowLogs
              items={items}
              states={states}
              selected={current}
              select={select}
              close={() => openDrawer(false)}
            />
          ))}
        {editing && (
          <NodeSettings
            node={editing}
            leaf={
              !adding && current > 0 && !items.some((n) => n.parent === current)
            }
            close={() => configure(null)}
            save={(node) =>
              adding
                ? change([...items, node], items.length)
                : change(
                    items.map((n, i) => (i === current ? node : n)),
                    current
                  )
            }
            remove={() => change(removeLeaf(items, current), -1)}
          />
        )}
      </div>
    </main>
  )
}
