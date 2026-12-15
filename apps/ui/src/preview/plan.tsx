import { useEffect, useRef, useState, type FormEvent } from "react"
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Clock3,
  GripVertical,
  ListOrdered,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { showAgents, showOverlay } from "./demo"

export interface Step {
  id: number
  label: string
  detail: string
  tool: string
}
const board: Step[] = [
  {
    id: 1,
    label: "Pull Q3 revenue and ARR",
    detail: "Monthly revenue, ARR and net retention",
    tool: "stripe.query",
  },
  {
    id: 2,
    label: "Summarize product launches",
    detail: "Shipped projects and adoption",
    tool: "linear.search",
  },
  {
    id: 3,
    label: "Build the KPI slides",
    detail: "Six charts in the board template",
    tool: "slides.create",
  },
  {
    id: 4,
    label: "Draft the board memo",
    detail: "One page, risks and asks",
    tool: "docs.write",
  },
  {
    id: 5,
    label: "Send the draft to Maya for review",
    detail: "",
    tool: "gmail.draft",
  },
]
const migration = [
  "Read schema and 14 migrations",
  "Plan the split into accounts and profiles",
  "Write migration 0042_split_users",
  "Dry run on staging",
  "Open a pull request for review",
]

export function moveStep(steps: Step[], from: number, to: number) {
  if (from === to || !steps[from] || !steps[to]) return steps
  const next = steps.slice()
  const removed = next.splice(from, 1)[0]!
  next.splice(to, 0, removed)
  return next
}

export function Planner({
  onRun,
  initialSteps = board,
  title = "Prepare the Q3 board update",
}: {
  initialSteps?: Step[]
  title?: string
  onRun: (labels: string[]) => void
}) {
  const [steps, setSteps] = useState(initialSteps)
  const [editing, edit] = useState<number | null>(null)
  const [draft, setDraft] = useState("")
  const [target, aim] = useState<number | null>(null)
  const drag = useRef<number | null>(null)
  function save() {
    const label = draft.trim()
    if (editing === null) return
    if (label)
      setSteps((rows) =>
        rows.map((row) => (row.id === editing ? { ...row, label } : row))
      )
    else setSteps((rows) => rows.filter((r) => r.id !== editing || r.label))
    edit(null)
  }
  function rename(step: Step) {
    setDraft(step.label)
    edit(step.id)
  }
  function add() {
    const step = {
      id: Math.max(0, ...steps.map((s) => s.id)) + 1,
      label: "",
      detail: "",
      tool: "",
    }
    setSteps([...steps, step])
    rename(step)
  }
  return (
    <div className="work-slab planner">
      <section>
        <div className="plan-meta">
          <ListOrdered />
          Plan · {steps.length} steps
          <span />
          <Clock3 />~{Math.ceil(steps.length * 0.4)} min
        </div>
        <h3>{title}</h3>
        <ol>
          {steps.map((step, i) => (
            <li
              key={step.id}
              data-drop={target === i}
              draggable={editing === null}
              onDragStart={(e) => {
                drag.current = i
                e.dataTransfer.setData("text/plain", step.label)
                e.dataTransfer.effectAllowed = "move"
              }}
              onDragOver={(e) => {
                if (drag.current !== null) {
                  e.preventDefault()
                  aim(i)
                }
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (drag.current !== null)
                  setSteps(moveStep(steps, drag.current, i))
                aim(null)
                drag.current = null
              }}
              onDragEnd={() => {
                aim(null)
                drag.current = null
              }}
            >
              <button
                className="step-number"
                title="Drag to reorder · Alt + ↑ or ↓"
                aria-label={"Move step " + (i + 1)}
                onKeyDown={(e) => {
                  if (
                    e.altKey &&
                    (e.key === "ArrowUp" || e.key === "ArrowDown")
                  ) {
                    e.preventDefault()
                    setSteps(
                      moveStep(steps, i, i + (e.key === "ArrowUp" ? -1 : 1))
                    )
                  }
                }}
                onClick={() => rename(step)}
              >
                <span>{i + 1}</span>
                <GripVertical />
              </button>
              <div>
                {editing === step.id ? (
                  <input
                    aria-label="Step title"
                    autoFocus
                    placeholder="Describe this step"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={save}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur()
                      if (e.key === "Escape") {
                        e.preventDefault()
                        e.stopPropagation()
                        edit(null)
                        setSteps(steps.filter((s) => s.label))
                      }
                    }}
                  />
                ) : (
                  <button
                    className="step-label"
                    onDoubleClick={() => rename(step)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === "F2") {
                        e.preventDefault()
                        rename(step)
                      }
                    }}
                    onClick={(e) => {
                      if (e.detail === 0) rename(step)
                    }}
                  >
                    {step.label}
                  </button>
                )}
                {step.tool && (
                  <p>
                    {step.detail} <code>{step.tool}</code>
                  </p>
                )}
              </div>
              <div className="step-edits">
                <button
                  disabled={!i}
                  aria-label={"Move up " + (i + 1)}
                  onClick={() => setSteps(moveStep(steps, i, i - 1))}
                >
                  <ChevronUp />
                </button>
                <button
                  disabled={i === steps.length - 1}
                  aria-label={"Move down " + (i + 1)}
                  onClick={() => setSteps(moveStep(steps, i, i + 1))}
                >
                  <ChevronDown />
                </button>
                <button
                  aria-label={"Remove step " + (i + 1)}
                  onClick={() =>
                    setSteps(steps.filter((s) => s.id !== step.id))
                  }
                >
                  <X />
                </button>
              </div>
            </li>
          ))}
        </ol>
        <button className="add-step" onClick={add}>
          <span>
            <Plus />
          </span>
          Add step
        </button>
      </section>
      <footer>
        <small>Drag to reorder · double-click to rename</small>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setSteps(initialSteps)
            showOverlay(null)
          }}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={!steps.length || steps.some((step) => !step.label)}
          onClick={() => {
            onRun(steps.map((step) => step.label))
            showAgents("Run")
          }}
        >
          Run plan <Play fill="currentColor" />
        </Button>
      </footer>
    </div>
  )
}

export function RunCard({
  title = "Prepare the Q3 board update",
  plan,
  visible,
}: {
  title?: string
  plan: string[] | null
  visible: boolean
}) {
  const steps = plan ?? migration
  const [inProgress, restore] = useState(!plan)
  const [seconds, tick] = useState(0)
  const index = Math.floor(seconds / 7) + (inProgress ? 1 : 0)
  const elapsed = seconds + (inProgress ? 127 : 0)
  const [paused, pause] = useState(false)
  const [input, write] = useState("")
  const [notes, annotate] = useState<Record<number, string>>({})
  const done = index >= steps.length
  const locked = paused || done || !visible
  useEffect(() => {
    if (locked) return
    const id = setInterval(() => tick((t) => t + 1), 1000)
    return () => clearInterval(id)
  }, [locked])
  function steer(event: FormEvent, now: boolean) {
    event.preventDefault()
    if (!input.trim() || done) return
    const at = now ? index : Math.min(index + 1, steps.length - 1)
    annotate({ ...notes, [at]: input.trim() })
    write("")
    if (now) pause(false)
  }
  return (
    <div className="work-slab run-card">
      <section>
        <header>
          <Sparkles />
          <div>
            <h3>{plan ? title : "Migrate users table"}</h3>
            <p>
              Opus 5.5 · Step {Math.min(index + 1, steps.length)} of{" "}
              {steps.length}
            </p>
          </div>
          <span className="stage-state" data-paused={paused || done}>
            {done ? "Done" : paused ? "Paused" : "Running"} ·{" "}
            {Math.floor(elapsed / 60)}m {String(elapsed % 60).padStart(2, "0")}s
          </span>
          <Button
            variant="outline"
            size="icon-xs"
            aria-label={
              done ? "Restart run" : paused ? "Resume run" : "Pause run"
            }
            onClick={() => {
              if (done) {
                restore(false)
                tick(0)
                annotate({})
              }
              pause(done ? false : !paused)
            }}
          >
            {done ? (
              <RotateCcw />
            ) : paused ? (
              <Play />
            ) : (
              <Pause fill="currentColor" />
            )}
          </Button>
        </header>
        <ol>
          {steps.map((step, i) => (
            <li
              key={i}
              data-status={
                i < index ? "done" : i === index ? "current" : "waiting"
              }
              aria-current={index === i ? "step" : undefined}
            >
              <span>{i < index && <Check />}</span>
              <div>
                {step}
                {notes[i] && <small>↳ {notes[i]}</small>}
              </div>
              {i <= index && (
                <time>
                  {i < index
                    ? i === 0 && !plan
                      ? "1.4s"
                      : "7s"
                    : (seconds % 7) + ".0s"}
                </time>
              )}
            </li>
          ))}
        </ol>
      </section>
      {done ? (
        <footer>
          <small>Demo complete · No external actions</small>
          <Button
            variant="outline"
            size="sm"
            onClick={() => showAgents("Plan")}
          >
            Edit plan
          </Button>
        </footer>
      ) : (
        <>
          <form onSubmit={(e) => steer(e, false)}>
            <input
              aria-label="Steer agent"
              value={input}
              placeholder="Guide the next step…"
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter")
                  steer(e, true)
              }}
            />
            <Button
              disabled={!input.trim()}
              size="icon-xs"
              aria-label="Add instruction"
            >
              <ArrowUp />
            </Button>
          </form>
          <footer>
            <small>
              <kbd>↵</kbd> next step
            </small>
            <small>
              <kbd>Ctrl</kbd> <kbd>↵</kbd> interrupt now
            </small>
          </footer>
        </>
      )}
    </div>
  )
}
