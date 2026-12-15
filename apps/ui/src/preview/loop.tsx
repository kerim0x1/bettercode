import { useEffect, useState } from "react"
import { Check, ChevronRight, Pause, Play, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DotMark, Mark } from "./marks"

const stages = [
  ["Plan", "Split the coupon feature", "Claude", "15K", "Notion", "GitHub"],
  ["Build", "Write coupon logic", "OpenAI", "21K", "GitHub", "Vercel"],
  ["QA", "Check both breakpoints", "Claude", "7K", "Pulse", "Vercel"],
  ["Review", "Review the changes", "Claude", "4K", "GitHub", "Notion"],
  ["Security", "Check input validation", "OpenAI", "5K", "GitHub", "Vercel"],
] as const
const outputs = [
  [
    "Checkout · 375px",
    "Pulse",
    2,
    "Mobile checkout stacks the order summary above the discount field.",
  ],
  [
    "Checkout · 1440px",
    "Pulse",
    2,
    "The desktop layout keeps the cart and payment form side by side.",
  ],
  [
    "Coupon applied",
    "Pulse",
    2,
    "WELCOME10 saves $12 on a $120 order. New total $108.",
  ],
  [
    "Build log",
    "Vercel",
    1,
    "Compiled 18 modules. The checkout route is ready for QA.",
  ],
  [
    "Security scan",
    "GitHub",
    4,
    "Discount validation runs on the server. No issues in the demo scan.",
  ],
] as const
function MiniArtifact({ index }: { index: number }) {
  return (
    <span aria-hidden="true" className="artifact-thumb" data-index={index}>
      {index < 3 ? (
        <>
          <span>
            <i />
            <i />
            <i />
          </span>
          <span>
            <i />
            <i />
            <i />
          </span>
        </>
      ) : index === 3 ? (
        <span>
          {[70, 50, 80, 30, 62].map((w) => (
            <i style={{ width: w + "%" }} key={w} />
          ))}
        </span>
      ) : (
        <Check />
      )}
    </span>
  )
}
export function AgentLoop() {
  const [count, tick] = useState(15)
  const [paused, pause] = useState(false)
  const [selected, inspect] = useState<number | null>(null)
  const [tries, retry] = useState([0, 0, 0])
  const current = Math.floor(count / 10)
  const done = current >= 5
  useEffect(() => {
    if (done || paused) return
    const id = setInterval(() => tick((v) => Math.min(v + 1, 50)), 1000)
    return () => clearInterval(id)
  }, [done, paused])
  const tokens = [0, 15, 36, 43, 47, 52][current]
  const iteration = 1 + tries.reduce((a, b) => a + b, 0)
  const status = done
    ? "Complete"
    : (paused ? "Paused" : "Running") + " · " + stages[current]?.[0]
  return (
    <section className="agent-loop">
      <header>
        <b>Dev loop</b>
        <Mark name="GitHub" /> shop · feat/coupons
        <span />
        <small>Iteration {iteration}</small>
        <small>
          {Math.floor((91 + count) / 60)}m {(91 + count) % 60}s
        </small>
        <small>{tokens}K tokens</small>
        <span className="stage-state" data-paused={done || paused}>
          {status}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={
            done ? "Replay loop" : paused ? "Resume loop" : "Pause loop"
          }
          onClick={() => {
            if (done) {
              tick(0)
              retry([0, 0, 0])
              pause(false)
              inspect(null)
            } else pause(!paused)
          }}
        >
          {done ? <RotateCcw /> : paused ? <Play /> : <Pause />}
        </Button>
      </header>
      <div className="flow-scroll">
        <div className="flow-map">
          <div className="flow-cards">
            {stages.map(([label, action, provider, tokens, a, b], i) => (
              <button
                key={label}
                aria-label={"Inspect " + label}
                aria-pressed={selected === i}
                data-state={
                  i === current ? "current" : i < current ? "done" : "waiting"
                }
                onClick={() => inspect(selected === i ? null : i)}
              >
                <strong>
                  <DotMark tone={i} />
                  {label}
                  <Mark name={provider} />
                  {i < current ? <Check /> : <i />}
                </strong>
                <span>{i > current ? "Waiting for its turn" : action}</span>
                <small>
                  {i > current ? "–" : tokens + " tokens"}
                  <Mark name={a} />
                  <Mark name={b} />
                </small>
                {i === current && (
                  <em style={{ width: (count % 10) * 10 + "%" }} />
                )}
                {i < 4 && <ChevronRight />}
              </button>
            ))}
          </div>
          <div className="return-paths">
            {["checks failed", "changes requested", "vulnerability"].map(
              (label, i) => (
                <div
                  key={label}
                  style={{
                    width: 20.4 * (i + 1) + i * 1.1 + "%",
                    height: 1.55 + i * 1.65 + "rem",
                    left: 30.2 - i * 1.1 + "%",
                  }}
                >
                  <button
                    title={"Simulate " + label + " and return to Build"}
                    onClick={() => {
                      retry(tries.map((n, j) => (j === i ? n + 1 : n)))
                      tick(10)
                      inspect(null)
                      pause(false)
                    }}
                  >
                    {label} <b>{tries[i]}×</b>
                  </button>
                </div>
              )
            )}
          </div>
        </div>
      </div>
      <h4>
        Artifacts <span>{outputs.length}</span>
      </h4>
      <div className="loop-artifacts">
        {outputs.map(([name, mark, stage], i) => (
          <button
            key={name}
            onClick={() => inspect(selected === 5 + i ? null : 5 + i)}
            aria-pressed={selected === 5 + i}
          >
            <MiniArtifact index={i} />
            <strong>
              <Mark name={mark} />
              {name}
            </strong>
            <small>
              {current > stage
                ? "Ready"
                : current === stage
                  ? "Building"
                  : "Pending"}{" "}
              · {stages[stage][0]}
            </small>
          </button>
        ))}
      </div>
      {selected !== null && (
        <div className="artifact-detail">
          {selected < 5
            ? stages[selected]![0] +
              " · " +
              stages[selected]![1] +
              " · " +
              stages[selected]![2]
            : outputs[selected - 5]![3]}
        </div>
      )}
    </section>
  )
}
