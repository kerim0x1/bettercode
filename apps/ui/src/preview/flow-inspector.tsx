import { useState } from "react"
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock3,
  Coins,
  Layers,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { CodeBlock } from "./affect/code-block-clean"
import { demoTiming, type FlowState, type NodeInfo } from "./flow-data"
import { NodeIcon } from "./flow-canvas"

type Props = {
  items: NodeInfo[]
  states: FlowState[]
  selected: number
  select: (i: number) => void
  close: () => void
}
const steps = [
  "Monday 09:00",
  "Three sample ideas found in the calendar",
  "One email drafted",
  "Two posts written",
  "One passed, one needs review",
  "One post scheduled in the preview",
  "One Slack draft prepared",
]
export function FlowLogs({ items, states, selected, select, close }: Props) {
  const [input, showInput] = useState(false)
  const item = items[selected]!
  const state = states[selected]!
  const result = items[0]?.model === "Schedule" ? steps[selected] : null
  const payload = input
    ? {
        step: item.name,
        source: items[item.parent]?.name ?? "Manual trigger",
        instructions: item.detail,
      }
    : {
        status: state,
        step: item.name,
        result: state === "Done" ? (result ?? "Sample step complete") : null,
      }
  return (
    <div className="flow-inspector flow-logs">
      <header>
        <Button variant="ghost" size="xs" onClick={close}>
          <ChevronDown /> Logs
        </Button>
        <small>Sample data</small>
        <strong>{item.name}</strong>
        <button aria-pressed={input} onClick={() => showInput(true)}>
          Input
        </button>
        <button aria-pressed={!input} onClick={() => showInput(false)}>
          Output
        </button>
      </header>
      <div>
        <div className="log-list">
          {items.map((n, i) => (
            <button
              key={i}
              aria-pressed={selected === i}
              onClick={() => select(i)}
            >
              <NodeIcon index={i} item={n} />
              <span>{n.name}</span>
              <small data-state={states[i]}>{states[i]}</small>
            </button>
          ))}
        </div>
        <div className="log-content">
          <CodeBlock
            code={JSON.stringify(payload, null, 2)}
            language="json"
            wrap
            showLineNumbers={false}
            filename={input ? "input.json" : "output.json"}
          />
        </div>
      </div>
    </div>
  )
}

const metrics = [
  ["Trace", Layers],
  ["Tokens & cost", Coins],
  ["Events", Activity],
] as const
const offset = [0, 1.3, 15, 2, 11, 15, 38, 5, 8, 66, 34, 32, 55, 82, 82, 87, 95]
const active = (state: FlowState) =>
  !["Queued", "Ready", "Set up"].includes(state)
const tokenCount = (i: number) => Math.round(1000 * demoTiming(i).cost * 213)
function k(value: number) {
  return (value / 1000).toFixed(1) + "k"
}
export function TraceInspector({
  items,
  states,
  selected,
  select,
  close,
}: Props) {
  const [tab, view] = useState("Trace")
  const [expanded, enlarge] = useState(false)
  const total = states.reduce(
    (sum, s, i) => sum + (active(s) ? demoTiming(i).cost : 0),
    0
  )
  const tokens = states.reduce(
    (sum, s, i) => sum + (active(s) ? tokenCount(i) : 0),
    0
  )
  const done = states.filter((s) => s === "Done" || s === "Failed").length
  return (
    <div className="flow-inspector flow-trace" data-expanded={expanded}>
      <header>
        {metrics.map(([label, Icon]) => (
          <button
            key={label}
            aria-pressed={tab === label}
            onClick={() => view(label)}
          >
            <Icon />
            {label}
            {label === "Events" && states.includes("Failed") && (
              <small>1</small>
            )}
          </button>
        ))}
        <span />
        <small>
          {done}/{items.length}
        </small>
        <small>
          <Clock3 />
          01:35
        </small>
        <small>{k(tokens)}</small>
        <b>${total.toFixed(2)}</b>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Resize trace"
          onClick={() => enlarge(!expanded)}
        >
          {expanded ? <ChevronDown /> : <ChevronUp />}
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Close trace"
          onClick={close}
        >
          <X />
        </Button>
      </header>
      <div className="trace-table">
        <div className="trace-scale">
          <span>Agent · call</span>
          {tab === "Trace" ? (
            <>
              <div>
                {[0, 15, 30, 45, 60, 75, 90, 105].map((v) => (
                  <small key={v}>{v}s</small>
                ))}
              </div>
              <span>Time</span>
            </>
          ) : tab === "Events" ? (
            <>
              <span>Event</span>
              <span>Status</span>
            </>
          ) : (
            <>
              <span>Tokens</span>
              <span>Cost</span>
            </>
          )}
        </div>
        {items.map((item, i) => {
          const state = states[i]!
          const time = demoTiming(i)
          const event =
            state === "Failed"
              ? "Could not validate 17 claims. Retrying."
              : state === "Needs you"
                ? "Waiting for approval of the draft."
                : item.detail
          return (
            <button
              key={i}
              aria-pressed={selected === i}
              onClick={() => select(i)}
              data-state={state}
            >
              <span
                style={{
                  paddingLeft:
                    item.parent === 0 ? 16 : item.parent > 0 ? 29 : 3,
                }}
              >
                <NodeIcon item={item} index={i} />
                {item.name}
              </span>
              {tab === "Trace" ? (
                <>
                  <span className="trace-line">
                    {active(state) && (
                      <i
                        style={{
                          left: ((offset[i] ?? 0) / 120) * 100 + "%",
                          width: (time.time / 120) * 100 + "%",
                        }}
                      />
                    )}
                  </span>
                  <small>{active(state) ? time.time + "s" : "—"}</small>
                </>
              ) : tab === "Events" ? (
                <>
                  <span>
                    {state === "Failed" && <AlertTriangle />}
                    {event}
                  </span>
                  <small>{state}</small>
                </>
              ) : (
                <>
                  <span>
                    {active(state) ? k(tokenCount(i)) : "—"}
                    <i
                      className="trace-cost"
                      style={{
                        width: active(state) ? time.cost * 100 + "%" : 0,
                      }}
                    />
                  </span>
                  <small>
                    {active(state) ? "$" + time.cost.toFixed(2) : "—"}
                  </small>
                </>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
