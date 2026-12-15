import { useLayoutEffect, useRef } from "react"
import { ChevronDown, Columns2, Network } from "lucide-react"
import { SAMPLE_DRAG_TYPE } from "@/components/layout/panes/pane-drop-zone"
import { useAppUiStore } from "@/lib/app-ui-store"
import { openFleetChat, showDirectory, useDemo } from "./demo"
import {
  fleetProvider,
  fleetSignal,
  type FleetBranch,
  summarizeFleet,
  useFleet,
  type FleetTask,
} from "./fleet-data"
import { Mark } from "./marks"
import { StatusPing } from "./status-ping"
import "./fleet-sidebar.css"

function FleetChatRow({
  task,
  current,
}: {
  task: FleetTask | FleetBranch
  current: boolean
}) {
  const main = "children" in task
  return (
    <div className={main ? "fleet-main-row" : "fleet-sub-row"}>
      <button
        draggable
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move"
          event.dataTransfer.setData(
            SAMPLE_DRAG_TYPE,
            JSON.stringify({
              threadId: "fleet:" + task.id,
              label: task.name,
            })
          )
        }}
        title={main ? "Orchestrator · " + task.work : task.work}
        aria-current={current ? "page" : undefined}
        onClick={() => openFleetChat(task.id)}
      >
        <Mark name={fleetProvider(task.model)} />
        <span>
          {task.name}
          {main && (
            <small>
              {task.summary} · ${(task.cents / 100).toFixed(2)}
            </small>
          )}
        </span>
        <StatusPing status={fleetSignal(task)} />
      </button>
      {!current && (
        <button
          aria-label={"Open " + task.name + " to the right"}
          title="Open to the right"
          onClick={() => openFleetChat(task.id, "right")}
        >
          <Columns2 />
        </button>
      )}
    </div>
  )
}

export default function FleetSidebar() {
  const { agents, expanded } = useFleet()
  const { branches, cents } = summarizeFleet(agents)
  const overview = useDemo((s) => s.directory === "fleet")
  const active = useDemo((s) =>
    s.id !== null && !s.directory && !s.report
      ? s.examples[s.id]?.fleetTask
      : undefined
  )
  const settings = useAppUiStore((s) => s.settingsOpen)
  const mobile = useDemo((s) => s.mobile)
  const team = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    team.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
  }, [expanded, mobile])
  return (
    <nav data-sample-history="fleet" aria-label="Fleet chats">
      <div className="fleet-overview-row">
        <button
          className="fleet-overview"
          onClick={() => showDirectory("fleet")}
          aria-current={overview ? "page" : undefined}
        >
          <Network />
          Fleet overview
          <span>${(cents / 100).toFixed(2)}</span>
        </button>
      </div>
      {branches.map((lead) => {
        const open = expanded === lead.id
        return (
          <div className="fleet-team" key={lead.id} ref={open ? team : null}>
            <div className="fleet-team-heading">
              <button
                className="fleet-toggle"
                aria-label={
                  (open ? "Collapse " : "Expand ") + lead.name + " sub-agents"
                }
                aria-expanded={open}
                aria-controls={open ? "fleet-team-" + lead.id : undefined}
                onClick={() =>
                  useFleet.setState({ expanded: open ? null : lead.id })
                }
              >
                <ChevronDown />
              </button>
              <FleetChatRow
                task={lead}
                current={!settings && lead.id === active}
              />
            </div>
            {open && (
              <div
                id={"fleet-team-" + lead.id}
                role="group"
                aria-label={lead.name}
              >
                {lead.children.map((task) => (
                  <FleetChatRow
                    key={task.id}
                    task={task}
                    current={!settings && task.id === active}
                  />
                ))}
              </div>
            )}
          </div>
        )
      })}
    </nav>
  )
}
