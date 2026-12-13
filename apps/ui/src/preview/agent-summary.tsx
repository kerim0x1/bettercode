import { useEffect, useState } from "react"
import {
  ArrowUpRight,
  ChevronRight,
  CircleCheck,
  Clock3,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Workflow,
  Wrench,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Changes } from "./changes"
import {
  examples,
  openPanel,
  showAgents,
  showOverlay,
  useDemo,
  type Example,
} from "./demo"
import { DotMark } from "./marks"
import { compact } from "./metering"
import { agentRun } from "./workspace-data"

function seconds(ticks: number) {
  return (ticks / 10).toFixed(1).replace(/\.0$/, "") + "s"
}

export function Agents() {
  const chat = useDemo((s) => s.examples[s.id ?? 0])
  const task = chat && !chat.research && !chat.draft ? chat : examples[0]!
  return <RunSummary key={task.test} chat={task} />
}
function RunSummary({ chat }: { chat: Example }) {
  const agents = agentRun(chat)
  const end = chat.seconds * 10
  const [tick, seek] = useState(end)
  const [paused, pause] = useState(false)
  const [tokens, setTokens] = useState(false)
  const done = tick >= end
  const total = agents.reduce((sum, a) => sum + a.tokens, 0)
  const action = done ? "Replay run" : paused ? "Resume replay" : "Pause replay"
  const progress = (agent: (typeof agents)[number]) =>
    Math.max(0, Math.min(1, (tick - agent.start) / (agent.end - agent.start)))
  const tools = agents.reduce(
    (sum, a) => sum + Math.floor(a.tools * progress(a)),
    0
  )
  useEffect(() => {
    if (done || paused) return
    const id = setInterval(() => seek((t) => Math.min(t + 1, end)), 100)
    return () => clearInterval(id)
  }, [done, paused, end])
  return (
    <section className="sample-agents">
      <div className="run-top">
        <span className="run-symbol">
          <Workflow />
        </span>
        <div>
          <strong>{chat.title}</strong>
          <small>
            Pulse <span>·</span> feat/{chat.test}
          </small>
        </div>
        <span className="run-state" data-done={done}>
          {done ? <CircleCheck /> : null}
          {done ? "Done" : paused ? "Paused" : "Replaying"}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={action}
          title={action}
          onClick={() => {
            if (done) seek(0)
            pause(!done && !paused)
          }}
        >
          {done ? <RotateCcw /> : paused ? <Play /> : <Pause />}
        </Button>
      </div>
      <div className="run-core">
        <div className="run-metrics">
          <div>
            <span>
              <Layers />
              Agents
            </span>
            <strong>{agents.length}</strong>
          </div>
          <div>
            <span>
              <Wrench />
              Tool calls
            </span>
            <strong>{tools}</strong>
          </div>
          <div>
            <span>
              <Clock3 />
              Run time
            </span>
            <strong>{seconds(tick)}</strong>
          </div>
        </div>
        <div className="run-chart">
          <div className="run-chart-title">
            <span>{tokens ? "Tokens by agent" : "Execution timeline"}</span>
            <div role="group" aria-label="Agent metric">
              <button aria-pressed={!tokens} onClick={() => setTokens(false)}>
                Time
              </button>
              <button aria-pressed={tokens} onClick={() => setTokens(true)}>
                Tokens
              </button>
            </div>
          </div>
          <div className="run-lanes">
            {agents.map((a, i) => {
              const fraction = progress(a)
              const label = tokens
                ? compact(Math.round(a.tokens * fraction))
                : seconds(
                    Math.min(Math.max(0, tick - a.start), a.end - a.start)
                  )
              return (
                <button
                  key={a.name}
                  title={
                    a.task +
                    " · " +
                    a.tools +
                    " calls · " +
                    compact(a.tokens) +
                    " tokens"
                  }
                  onClick={() => openPanel(a.view)}
                  data-worker={i}
                >
                  <span className="run-role">
                    <span>
                      <DotMark tone={[2, 0, 1][i]} />
                    </span>
                    <span>
                      {a.name}
                      <small>{a.task}</small>
                    </span>
                  </span>
                  <span className="run-track" aria-hidden="true">
                    <span
                      style={{
                        left: tokens ? 0 : (a.start / end) * 100 + "%",
                        width:
                          (tokens
                            ? a.tokens / total
                            : (a.end - a.start) / end) *
                            100 +
                          "%",
                      }}
                    >
                      {fraction > 0 && (
                        <i style={{ width: fraction * 100 + "%" }}>
                          {fraction === 1 && !tokens && (
                            <span>{a.tools} calls</span>
                          )}
                        </i>
                      )}
                    </span>
                    {!done && !tokens && (
                      <b style={{ left: (tick / end) * 100 + "%" }} />
                    )}
                  </span>
                  <span className="run-value">
                    {fraction === 0 ? "—" : label}
                  </span>
                  <ChevronRight />
                </button>
              )
            })}
            <div className="run-ticks" aria-hidden="true">
              <div>
                {[0, 0.25, 0.5, 0.75, 1].map((n) => (
                  <span key={n}>
                    {tokens ? compact(total * n) : seconds(end * n)}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

export function WorkspaceOverview({ chat }: { chat: Example }) {
  return (
    <>
      <div className="desk-heading">
        <h3>Agent overview</h3>
        <button onClick={() => showAgents("Loop")}>
          Dev loop <ArrowUpRight />
        </button>
      </div>
      <Agents />
      <div className="desk-heading">
        <h3>
          Latest changes <small>2</small>
        </h3>
        <button onClick={() => showOverlay("Review")}>
          Review <ArrowUpRight />
        </button>
      </div>
      <div className="run-changes">
        <Changes chat={chat} />
        <button className="run-check" onClick={() => openPanel("Terminal")}>
          <CircleCheck />
          12 tests passed <span>1.84s</span>
          <ChevronRight />
        </button>
      </div>
    </>
  )
}
