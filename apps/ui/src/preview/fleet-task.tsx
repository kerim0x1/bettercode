import {
  Check,
  ChevronRight,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CirclePause,
  CircleX,
  LoaderCircle,
  RotateCw,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { openFleetChat } from "./demo"
import { Mark } from "./marks"
import {
  decisions,
  findFleetAgent,
  fleetProgress,
  fleetProvider,
  resolveFleetTask,
  useFleet,
  type FleetBranch,
  type FleetStatus,
  type FleetTask,
} from "./fleet-data"
import "./fleet.css"

const statuses = {
  running: [LoaderCircle, "Running"],
  waiting: [CircleAlert, "Needs you"],
  failed: [CircleX, "Failed"],
  queued: [CircleDashed, "Queued"],
  done: [Check, "Done"],
  stopped: [CirclePause, "Stopped"],
} as const

export function cost(cents: number) {
  return "$" + (cents / 100).toFixed(2)
}

function Status({ status }: { status: FleetStatus }) {
  const [Icon, label] = statuses[status]
  return (
    <span className="fleet-status" data-status={status}>
      <Icon aria-hidden="true" />
      {label}
    </span>
  )
}

export function Identity({
  agent,
  showRole = false,
}: {
  agent: FleetTask | FleetBranch
  showRole?: boolean
}) {
  return (
    <span className="fleet-identity">
      <Mark name={fleetProvider(agent.model)} />
      <span>
        <strong>{agent.name}</strong>
        <small>
          {showRole &&
            ("children" in agent ? "Orchestrator · " : "Sub-agent · ")}
          {agent.model}
        </small>
      </span>
      <Status status={agent.status} />
    </span>
  )
}

function DecisionActions({
  task,
  onResolve,
}: {
  task: FleetTask
  onResolve?: () => void
}) {
  const actions =
    task.status === "waiting" || task.status === "failed"
      ? decisions[task.status]
      : null

  if (!actions) return null
  return (
    <div className="fleet-actions">
      {actions.map((action, index) => (
        <Button
          key={action}
          size="sm"
          variant={index === 0 ? "default" : "outline"}
          onClick={() => {
            resolveFleetTask(task.id, action)
            onResolve?.()
          }}
        >
          {action === "Retry" && <RotateCw />}
          {action === "Approve" && <Check />}
          {action}
        </Button>
      ))}
    </div>
  )
}

export function TaskDetails({
  task,
  onResolve,
}: {
  task: FleetTask
  onResolve?: () => void
}) {
  return (
    <>
      {task.message && (
        <div className="fleet-decision" data-status={task.status}>
          <p>{task.message}</p>
          <DecisionActions task={task} onResolve={onResolve} />
        </div>
      )}
      <ol aria-label="Task steps">
        {task.steps.map((step, index) => {
          const status =
            index < task.completed
              ? "done"
              : index === task.completed
                ? task.status
                : "queued"
          const [Icon, label] = statuses[status]
          const StepIcon =
            status === "done"
              ? CircleCheck
              : status === "queued"
                ? Circle
                : Icon
          return (
            <li key={step} data-status={status}>
              <StepIcon aria-hidden="true" />
              <span className="sr-only">{label} </span>
              {step}
            </li>
          )
        })}
      </ol>
      <footer>
        {task.tools.map((tool) => (
          <span key={tool}>
            <Mark name={tool} />
            {tool}
          </span>
        ))}
        <span>
          {task.completed}/{task.steps.length} done · {cost(task.cents)}
        </span>
      </footer>
    </>
  )
}

function OrchestratorReport({ lead }: { lead: FleetBranch }) {
  return (
    <>
      <p>{fleetProgress(lead)}</p>
      {lead.attention && <DecisionActions task={lead.attention} />}
      <section className="fleet-delegations" aria-label="Sub-agents">
        <div>
          <strong>Sub-agents</strong>
          <span>
            {lead.done}/{lead.children.length} done · {cost(lead.cents)} total
          </span>
        </div>
        {lead.children.map((child) => (
          <button
            key={child.id}
            onClick={() => openFleetChat(child.id)}
            title={child.work}
          >
            <Mark name={fleetProvider(child.model)} />
            <span>
              <strong>{child.name}</strong>
              <small>{child.work}</small>
            </span>
            <Status status={child.status} />
            <ChevronRight aria-hidden="true" />
          </button>
        ))}
      </section>
    </>
  )
}

export default function FleetThread({ taskId }: { taskId: string }) {
  const agents = useFleet((s) => s.agents)
  const task = findFleetAgent(agents, taskId)
  if (!task) return null
  return (
    <>
      <div className="sample-question">{task.work}</div>
      <article className="fleet-detail fleet-thread">
        <Identity agent={task} showRole />
        {"children" in task ? (
          <OrchestratorReport lead={task} />
        ) : (
          <>
            {!task.message && <p>{task.update ?? fleetProgress(task)}</p>}
            <TaskDetails task={task} />
          </>
        )}
      </article>
    </>
  )
}
