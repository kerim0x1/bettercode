import { useState } from "react"
import {
  ArrowUp,
  ChevronRight,
  LayoutGrid,
  List,
  MessageCircle,
  Pause,
  Play,
  Plus,
  UsersRound,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { DotMark, Mark } from "./marks"
import { AppBadge } from "./integrations"
import {
  useStudio,
  showStudio,
  showIntegrations,
  type Agent,
} from "./studio-store"

function Model({ name }: { name: string }) {
  const logo = name.startsWith("Gemini")
    ? "Gemini"
    : name.startsWith("GPT")
      ? "OpenAI"
      : name.startsWith("Grok")
        ? "X"
        : "Claude"
  return (
    <span className="agent-model">
      <Mark name={logo} />
      {name}
    </span>
  )
}
function AgentDetails({
  agent,
  index,
  close,
}: {
  agent: Agent
  index: number
  close: () => void
}) {
  const [compose, edit] = useState(false)
  const [more, expand] = useState(false)
  function update(change: Partial<Agent>) {
    useStudio.setState((s) => ({
      agents: s.agents.map((a, i) => (i === index ? { ...a, ...change } : a)),
    }))
  }
  const paused = agent.state === "Paused"
  const recent = [3, 1, 1, 4, 0, 2, 6, 0, 2, 4, 3, 7, 2, 3]
  const count = recent.reduce((a, b) => a + b, 0)
  const values = recent.map((n) => Math.floor((agent.runs * n) / count))
  for (
    let i = 0, extra = agent.runs - values.reduce((a, b) => a + b, 0);
    i < extra;
    i++
  )
    values[values.length - 1 - i]!++
  return (
    <aside className="agent-detail">
      <header>
        <UsersRound />
        {agent.name}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Close agent details"
          onClick={close}
        >
          <X />
        </Button>
      </header>
      <div>
        <div className="agent-identity">
          <span className="roster-dot">
            <DotMark tone={index} />
          </span>
          <span>
            <strong>{agent.name}</strong>
            <small>{agent.role}</small>
          </span>
          <Button size="xs" onClick={() => edit(!compose)}>
            <MessageCircle /> Message
          </Button>
          <Button
            variant="outline"
            size="icon-xs"
            title={paused ? "Resume agent" : "Pause agent"}
            aria-label={paused ? "Resume agent" : "Pause agent"}
            onClick={() => update({ state: paused ? "Working" : "Paused" })}
          >
            {paused ? <Play /> : <Pause />}
          </Button>
        </div>
        {compose && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const task = String(
                new FormData(e.currentTarget).get("task")
              ).trim()
              if (task) {
                update({ task, state: "Working", runs: agent.runs + 1 })
                edit(false)
              }
            }}
          >
            <input
              name="task"
              autoFocus
              aria-label="Agent task"
              placeholder={"Give " + agent.name + " a demo task…"}
              required
            />
            <Button size="icon-xs" aria-label="Assign task">
              <ArrowUp />
            </Button>
          </form>
        )}
        <dl>
          <dt>Status</dt>
          <dd>
            <i data-status={agent.state} />
            {paused ? "Paused" : agent.task}
          </dd>
          <dt>Model</dt>
          <dd>
            <Model name={agent.model} />
          </dd>
          <dt>Reports to</dt>
          <dd>
            <span className="mini-owner">AM</span>Alex Morgan
          </dd>
        </dl>
        <h3>
          Runs{" "}
          <small>
            {agent.runs} in 14 days · ${agent.cost.toFixed(2)}
          </small>
        </h3>
        <div className="agent-history">
          {values.map((n, i) => (
            <i
              key={i}
              title={n + " runs"}
              style={{
                height: Math.max(1, (100 * n) / Math.max(1, ...values)) + "%",
              }}
            />
          ))}
        </div>
        <div className="chart-labels">
          <span>2 weeks ago</span>
          <span>Today</span>
        </div>
        <h3>Instructions</h3>
        <div className="agent-instructions">
          You are the {agent.name} agent for Pulse. Keep changes small, document
          decisions and ask before publishing anything.
          {more &&
            " Include the source for every figure. Report blocked work immediately and summarize completed steps for the next agent."}
          <button onClick={() => expand(!more)}>
            {more ? "Show less" : "Show all"}
          </button>
        </div>
        <h3>
          Can use
          <button onClick={() => showIntegrations()}>
            Integrations <ChevronRight />
          </button>
        </h3>
        <div className="agent-tags">
          {agent.apps.length ? (
            agent.apps.map((n) => (
              <button key={n} onClick={() => showIntegrations(n)}>
                <AppBadge name={n} />
                {n}
              </button>
            ))
          ) : (
            <button onClick={() => showIntegrations()}>
              Connect apps <Plus />
            </button>
          )}
        </div>
        <h3>Recent tasks</h3>
        {agent.runs ? (
          [agent.task, "Review the weekly report", "Check the project brief"]
            .slice(0, agent.runs > 2 ? 3 : 1)
            .map((name, i) => (
              <button
                className="agent-task"
                key={i}
                onClick={() =>
                  showStudio(
                    i === 0
                      ? "agent-orchestration"
                      : i === 1
                        ? "ai-chat-agents"
                        : "ai-chat-workflow"
                  )
                }
              >
                <i data-status={i ? "Idle" : agent.state} />
                <span>{name}</span>
                <small>{["now", "yesterday", "2 days ago"][i]}</small>
              </button>
            ))
        ) : (
          <small>No runs yet</small>
        )}
      </div>
    </aside>
  )
}
const filters = ["All agents", "Working", "Idle", "Paused"]
export function AgentRoster() {
  const agents = useStudio((s) => s.agents)
  const [filter, select] = useState(filters[0]!)
  const [list, view] = useState(false)
  const [selected, inspect] = useState<number | null>(() =>
    window.innerWidth > 1000 ? 0 : null
  )
  const [creating, create] = useState(false)
  const [error, warn] = useState("")
  const visible = agents
    .map((a, i) => ({ ...a, i }))
    .filter((a) => filter === filters[0] || a.state === filter)
  return (
    <div className="agent-roster">
      <div className="roster-main">
        <header>
          <div>
            {filters.map((f) => (
              <button
                key={f}
                onClick={() => {
                  select(f)
                  inspect(null)
                }}
                aria-pressed={filter === f}
              >
                {f}
                <small>
                  {f === filters[0]
                    ? agents.length
                    : agents.filter((a) => a.state === f).length}
                </small>
              </button>
            ))}
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-pressed={!list}
            aria-label="Grid view"
            onClick={() => view(false)}
          >
            <LayoutGrid />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-pressed={list}
            aria-label="List view"
            onClick={() => view(true)}
          >
            <List />
          </Button>
          <Button
            size="sm"
            onClick={() => {
              create(true)
              warn("")
            }}
          >
            <Plus />
            New agent
          </Button>
        </header>
        <div className="roster-list" data-list={list}>
          {visible.map((a) => (
            <button
              key={a.name}
              aria-pressed={selected === a.i}
              onClick={() => inspect(a.i)}
            >
              <span className="agent-identity">
                <span className="roster-dot">
                  <DotMark tone={a.i} />
                </span>
                <span>
                  <strong>{a.name}</strong>
                  <small>{a.role}</small>
                </span>
                <span className="agent-status" data-status={a.state}>
                  {a.state}
                </span>
              </span>
              <span className="agent-tools">
                {a.apps.map((n) => (
                  <AppBadge key={n} name={n} />
                ))}
                <span>Access to {a.apps.length} apps</span>
              </span>
              <span className="agent-footer">
                <Model name={a.model} />
                <small>{a.runs} runs</small>
                <small>${Math.round(a.cost)}</small>
              </span>
            </button>
          ))}
          {!visible.length && <p>No agents in this group.</p>}
        </div>
      </div>
      {selected !== null && agents[selected] && (
        <AgentDetails
          key={selected}
          agent={agents[selected]}
          index={selected}
          close={() => inspect(null)}
        />
      )}
      <Dialog open={creating} onOpenChange={create}>
        <DialogContent className="preview-dialog">
          <DialogTitle>New agent</DialogTitle>
          <DialogDescription>
            Add a local agent to this preview.
          </DialogDescription>
          <form
            className="agent-add"
            onSubmit={(e) => {
              e.preventDefault()
              const info = new FormData(e.currentTarget),
                name = String(info.get("name")).trim(),
                role = String(info.get("role")).trim()
              if (
                !name ||
                !role ||
                agents.some((a) => a.name.toLowerCase() === name.toLowerCase())
              ) {
                warn("Choose a unique name and a role.")
                return
              }
              const agent: Agent = {
                name,
                role,
                model: String(info.get("model")),
                apps: [],
                skills: ["Task planning"],
                runs: 0,
                cost: 0,
                state: "Idle",
                task: "Ready for a task",
              }
              useStudio.setState({ agents: [...agents, agent] })
              inspect(agents.length)
              select(filters[0]!)
              create(false)
            }}
          >
            <label>
              Name
              <Input
                name="name"
                maxLength={32}
                placeholder="Designer"
                required
              />
            </label>
            <label>
              Role
              <Input
                name="role"
                maxLength={82}
                placeholder="Reviews layouts and accessibility"
                required
              />
            </label>
            <div className="grid gap-1.5">
              <label htmlFor="agent-model">Model</label>
              <Select name="model" defaultValue={agents[0]?.model}>
                <SelectTrigger id="agent-model" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[...new Set(agents.map((a) => a.model))].map((model) => (
                    <SelectItem key={model} value={model}>
                      <Model name={model} />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {error && <p role="alert">{error}</p>}
            <Button type="submit">Create agent</Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
