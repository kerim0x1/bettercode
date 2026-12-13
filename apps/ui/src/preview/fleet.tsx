import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react"
import { Clock3, MessageSquare, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Mark } from "./marks"
import {
  summarizeFleet,
  useFleet,
  type FleetTask,
  type FleetBranch,
} from "./fleet-data"
import { cost, Identity, TaskDetails } from "./fleet-task"
import { openFleetChat } from "./demo"

function duration(agent: FleetTask | FleetBranch, now: number, start: number) {
  const started = "restartedAt" in agent ? (agent.restartedAt ?? start) : start
  const elapsed =
    agent.status === "running"
      ? Math.max(0, Math.floor((now - started) / 1000))
      : 0
  const time = agent.seconds + elapsed
  return time
    ? Math.floor(time / 60) + "m " + String(time % 60).padStart(2, "0") + "s"
    : null
}

function CardContent({
  agent,
  time,
}: {
  agent: FleetTask | FleetBranch
  time: string | null
}) {
  const isLead = "children" in agent
  const needsAction = agent.status === "waiting" || agent.status === "failed"
  return (
    <>
      <Identity agent={agent} showRole={isLead} />
      <span className="fleet-assignment">
        <span className="fleet-tools" title={agent.tools.join(", ")}>
          {agent.tools.map((tool) => (
            <Mark key={tool} name={tool} />
          ))}
        </span>
        <span>{agent.work}</span>
      </span>
      <span className="fleet-meta">
        {isLead && (
          <span>
            <Clock3 aria-hidden="true" />
            {agent.summary}
          </span>
        )}
        <span>
          <b>{cost(agent.cents)}</b>
          {time && <time> · {time}</time>}
        </span>
        {!isLead &&
          (needsAction ? (
            <span className="fleet-respond">
              {agent.status === "waiting" ? "Answer" : "Resolve"}
            </span>
          ) : (
            <span>
              {agent.steps.length} {agent.steps.length === 1 ? "task" : "tasks"}
            </span>
          ))}
      </span>
    </>
  )
}

// The SVG shares the two stacks' height, including half a gap at either end.
// This keeps the endpoints on the card centers even with a shorter child list.
function Connections({
  index,
  count,
  tasks,
}: {
  index: number
  count: number
  tasks: FleetTask[]
}) {
  const height = count * 120
  const start = (index + 0.5) * 120
  return (
    <svg
      className="fleet-wires"
      aria-hidden="true"
      viewBox={"0 0 64 " + height}
      preserveAspectRatio="none"
    >
      {tasks.map((task, i) => {
        const end = height / 2 + (i - (tasks.length - 1) / 2) * 120
        const bend = Math.sign(end - start) * 9
        const d =
          start === end
            ? "M0 " + start + "H64"
            : "M0 " +
              start +
              "H23 q9 0 9 " +
              bend +
              " V" +
              (end - bend) +
              " q0 " +
              bend +
              " 9 " +
              bend +
              " H64"
        return (
          <path
            key={task.id}
            data-status={task.status}
            d={d}
            pathLength={1}
            vectorEffect="non-scaling-stroke"
          />
        )
      })}
    </svg>
  )
}

function TaskDialog({
  task,
  close,
  restore,
}: {
  task: FleetTask
  close: () => void
  restore: () => void
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        className="fleet-detail"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restore()
        }}
      >
        <DialogTitle>
          <Identity agent={task} />
        </DialogTitle>
        <DialogDescription>{task.work}</DialogDescription>
        <TaskDetails task={task} onResolve={close} />
        <Button
          size="sm"
          variant="secondary"
          onClick={() => openFleetChat(task.id)}
        >
          <MessageSquare /> Open chat
        </Button>
      </DialogContent>
    </Dialog>
  )
}

export default function FleetPage() {
  const { agents, expanded, startedAt } = useFleet()
  const fleet = useMemo(() => summarizeFleet(agents), [agents])
  const [task, inspect] = useState<FleetTask | null>(null)
  const [now, setNow] = useState(Date.now)
  const leads = useRef<Array<HTMLButtonElement | null>>([])
  const origin = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  function openTask(item: FleetTask, trigger: HTMLButtonElement) {
    origin.current = trigger
    const lead = agents.find((agent) => agent.children.includes(item))
    if (lead) useFleet.setState({ expanded: lead.id })
    inspect(item)
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = agents.length - 1
    const target = {
      ArrowDown: index === last ? 0 : index + 1,
      ArrowUp: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }
    if (!Object.hasOwn(target, event.key)) return
    event.preventDefault()
    leads.current[target[event.key as keyof typeof target]]?.focus()
  }

  return (
    <main className="fleet-page" aria-label="Agent fleet">
      <div className="fleet-content">
        <div className="fleet-heading">
          <h1>
            <Sparkles aria-hidden="true" />
            Fleet
          </h1>
          <span className="fleet-count">
            {agents.length} agents / {fleet.count} sub-agents
          </span>
          <div className="fleet-stats" aria-live="polite">
            <span>{fleet.running} running</span>
            {(["waiting", "failed"] as const).map((status) => {
              const items = fleet[status]
              const first = items[0]
              return (
                first && (
                  <button
                    key={status}
                    data-status={status}
                    onClick={(event) => openTask(first, event.currentTarget)}
                  >
                    {items.length}{" "}
                    {status === "waiting" ? "needs you" : "failed"}
                  </button>
                )
              )
            })}
          </div>
          <strong aria-label={"Total cost " + cost(fleet.cents)}>
            {cost(fleet.cents)}
          </strong>
        </div>
        <div
          className="fleet-board"
          data-folded={!expanded}
          style={{ "--fleet-count": agents.length } as CSSProperties}
        >
          {fleet.branches.map((lead, index) => {
            const active = lead.id === expanded
            return (
              <Fragment key={lead.id}>
                <div className="fleet-root">
                  <button
                    className="fleet-card fleet-lead"
                    ref={(node) => {
                      leads.current[index] = node
                    }}
                    aria-expanded={active}
                    aria-controls={active ? "fleet-children" : undefined}
                    onKeyDown={(event) => navigate(event, index)}
                    onClick={() =>
                      useFleet.setState({ expanded: active ? null : lead.id })
                    }
                    title={lead.work}
                  >
                    <CardContent
                      agent={lead}
                      time={duration(lead, now, startedAt)}
                    />
                  </button>
                  <button
                    className="fleet-open-chat"
                    title="Open orchestrator chat"
                    aria-label={"Open " + lead.name + " chat"}
                    onClick={() => openFleetChat(lead.id)}
                  >
                    <MessageSquare aria-hidden="true" />
                  </button>
                </div>
                {active && (
                  <>
                    <Connections
                      index={index}
                      count={agents.length}
                      tasks={lead.children}
                    />
                    <section
                      id="fleet-children"
                      aria-label={lead.name + " sub-agents"}
                    >
                      {lead.children.map((item) => (
                        <button
                          key={item.id}
                          className="fleet-card fleet-child"
                          data-status={item.status}
                          aria-haspopup="dialog"
                          title={item.work}
                          onClick={(event) =>
                            openTask(item, event.currentTarget)
                          }
                        >
                          <CardContent
                            agent={item}
                            time={duration(item, now, startedAt)}
                          />
                        </button>
                      ))}
                    </section>
                  </>
                )}
              </Fragment>
            )
          })}
        </div>
      </div>
      {task && (
        <TaskDialog
          task={task}
          close={() => inspect(null)}
          restore={() => {
            const parent = leads.current.find(
              (button) => button?.getAttribute("aria-expanded") === "true"
            )
            const target = origin.current?.isConnected ? origin.current : parent
            target?.focus()
          }}
        />
      )}
    </main>
  )
}
