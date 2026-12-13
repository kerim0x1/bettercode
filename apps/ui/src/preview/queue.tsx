import { useEffect, useId, useState } from "react"
import { Check, Layers3, Minus, Pause, Play, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Mark } from "./marks"

const workers = [
  ["Claude", "Sonnet 5.5", "Notion", "Update roadmap page"],
  ["OpenAI", "GPT-6 Sol", "Report", "Embed 240 docs"],
  ["Pulse", "Gemini Flash", "GitHub", "Open PR #50"],
  ["Claude", "Haiku 5", "Worker", "Draft a reply"],
] as const
const jobs = [
  ["Worker", "Score lead – Tailspin"],
  ["Slack", "Post digest to #support"],
  ["Worker", "Classify 12 tickets"],
  ["Notion", "Refresh launch notes"],
  ["GitHub", "Check review status"],
] as const
const seed = [
  4, 6, 9, 13, 16, 18, 19, 16, 15, 12, 10, 7, 9, 6, 5, 4, 3, 1, 3, 2, 1, 0, 1,
  0, 0, 1, 2, 3, 7, 11, 14, 15, 16, 17, 15, 13, 11, 9, 7, 5, 3, 1, 0, 1, 0, 0,
  0, 3, 1, 2, 2, 1, 2, 7, 10, 12, 14, 16, 18, 20, 19, 20, 22, 18, 17, 15, 12,
  13, 12, 10, 11, 9, 7, 6, 3, 3, 5, 4, 2, 3, 4, 4, 4, 6, 4, 2, 3,
]
function Depth({ data }: { data: number[] }) {
  const gradient = useId()
  const [index, focus] = useState<number | null>(null)
  const points = data.map(
    (v, i) => [(i * 720) / (data.length - 1), 100 - v * 4] as const
  )
  const path = points
    .map(([x, y], i) => {
      const previous = points[i - 1]
      if (!previous) return "M" + x + "," + y
      const mid = (previous[0] + x) / 2
      return (
        " C" + mid + "," + previous[1] + " " + mid + "," + y + " " + x + "," + y
      )
    })
    .join("")
  const [x, y] = points[index ?? points.length - 1]!
  return (
    <div className="queue-graph">
      <h4>
        Queue depth <span>{index !== null && data[index] + " waiting"}</span>
      </h4>
      <div>
        <aside>
          <span>24</span>
          <span>0</span>
        </aside>
        <svg
          role="img"
          aria-label={"Queue depth, " + data.at(-1) + " waiting now"}
          viewBox="0 0 720 100"
          preserveAspectRatio="none"
          onPointerLeave={() => focus(null)}
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect()
            focus(
              Math.max(
                0,
                Math.min(
                  points.length - 1,
                  Math.round(
                    ((e.clientX - box.left) / box.width) * (points.length - 1)
                  )
                )
              )
            )
          }}
        >
          <defs>
            <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".02" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".28" />
            </linearGradient>
          </defs>
          {[
            [40, 80],
            [250, 312],
            [510, 615],
          ].map(([start, end]) => (
            <rect
              key={start}
              x={start}
              width={end! - start!}
              height="100"
              fill="var(--sample-amber)"
              opacity=".07"
            />
          ))}
          <path d="M0 50H720" stroke="var(--ui-line)" strokeDasharray="4 4" />
          <path d={path + " V100 H0 Z"} fill={"url(#" + gradient + ")"} />
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.65"
            vectorEffect="non-scaling-stroke"
          />
          {index !== null && (
            <path d={"M" + x + " 0V100"} stroke="currentColor" opacity=".45" />
          )}
          <circle
            cx={x}
            cy={y}
            r={4.5}
            fill="currentColor"
            stroke="var(--demo-tile)"
            strokeWidth={2}
          />
        </svg>
      </div>
      <div className="chart-labels">
        <span>86s ago</span>
        <span>now</span>
      </div>
    </div>
  )
}
export function AgentQueue() {
  const [capacity, resize] = useState(4)
  const [paused, pause] = useState(false)
  const [tick, advance] = useState(0)
  const [depth, update] = useState(seed)
  const waiting = depth.at(-1)!
  useEffect(() => {
    if (paused) return
    const timer = setInterval(() => {
      advance((t) => t + 1)
      const delta = Math.round(Math.random() * 4) - Math.ceil(capacity / 2)
      update((data) => [
        ...data.slice(1),
        Math.min(24, Math.max(1, data.at(-1)! + delta)),
      ])
    }, 1000)
    return () => clearInterval(timer)
  }, [capacity, paused])
  const progress = workers
    .slice(0, capacity)
    .map((_, i) => (tick * 8 + 133 - i * 28) % 139)
  const running = progress.filter((n) => n < 100).length
  return (
    <section className="work-slab queue">
      <header>
        <Layers3 />
        <b>Queue</b>
        <span className="queue-name">agent-jobs</span>
        <span className="stage-state" data-paused={paused}>
          {paused ? "Paused" : "Live"}
        </span>
        <Button variant="outline" size="xs" onClick={() => pause(!paused)}>
          {paused ? <Play /> : <Pause />}
          {paused ? "Resume" : "Pause"}
        </Button>
        <div>
          <button
            aria-label="Remove worker"
            disabled={capacity === 1}
            onClick={() => resize(capacity - 1)}
          >
            <Minus />
          </button>
          {capacity}
          <button
            aria-label="Add worker"
            disabled={capacity === workers.length}
            onClick={() => resize(capacity + 1)}
          >
            <Plus />
          </button>
        </div>
      </header>
      <section>
        <div className="queue-metrics">
          {[
            ["Waiting", waiting],
            ["Running", paused ? 0 : running],
            ["Throughput", paused ? 0 : capacity * 20],
            ["Wait p95", 10 + waiting + "s"],
          ].map(([label, n], i) => (
            <div key={label}>
              {label}
              <strong>
                {n}
                {i === 1 ? (
                  <small>/{capacity}</small>
                ) : i === 2 ? (
                  <small>/min</small>
                ) : null}
              </strong>
            </div>
          ))}
        </div>
        <div className="queue-grid">
          <div>
            <h4>
              Queue <b>{waiting}</b>
            </h4>
            {jobs.slice(0, Math.min(waiting, 3)).map(([service, title], i) => (
              <div className="waiting-job" key={title}>
                <Mark name={service} />
                <span>{title}</span>
                <small>{(2.2 - i * 0.6).toFixed(1)}s</small>
              </div>
            ))}
          </div>
          <div>
            <h4>
              Workers{" "}
              <b>
                {paused ? 0 : running}/{capacity}
              </b>
            </h4>
            {progress.map((amount, i) => {
              const [model, name, service, job] = workers[i]!
              return (
                <div className="queue-worker" key={name}>
                  <Mark name={model} />
                  <strong>{name}</strong>
                  <div
                    style={
                      {
                        "--completed": Math.min(amount, 100) + "%",
                      } as React.CSSProperties
                    }
                    data-alt={i === 3}
                  >
                    <Mark name={service} />
                    <span>{job}</span>
                    <small>
                      {amount >= 100
                        ? "Done"
                        : paused
                          ? "Paused"
                          : ((100 - amount) / 8).toFixed(1) + "s"}
                    </small>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="queue-totals">
            <div>
              <Check />
              Done<b>{134 + Math.floor((tick * capacity) / 3)}</b>
            </div>
            <div>
              <X />
              Failed<b>3</b>
            </div>
          </div>
        </div>
        <Depth data={depth} />
      </section>
    </section>
  )
}
