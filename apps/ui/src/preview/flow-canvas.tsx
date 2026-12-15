import { useRef, useState, useEffect, type ReactNode } from "react"
import {
  AlertTriangle,
  Check,
  CircleDashed,
  Clock3,
  Code2,
  Database,
  Expand,
  FileUp,
  GitBranch,
  Minus,
  Plus,
  UserPlus,
} from "lucide-react"
import { DotMark } from "./marks"
import { AppBadge } from "./integrations"
import {
  demoTiming,
  layout,
  wire,
  type NodeInfo,
  type FlowType,
} from "./flow-data"

export function NodeIcon({ item, index }: { item: NodeInfo; index: number }) {
  const Icon =
    item.name === "Document upload"
      ? FileUp
      : item.name === "New signup"
        ? UserPlus
        : item.group === "Logic"
          ? GitBranch
          : item.model === "Database"
            ? Database
            : item.model === "Schedule"
              ? Clock3
              : item.model === "Validation" || item.model === "HTTP request"
                ? Code2
                : null
  const app = ["Slack", "Google Sheets", "Gmail"].includes(item.model)
  return app ? (
    <AppBadge name={item.model} />
  ) : (
    <span className="node-glyph">
      {Icon ? <Icon /> : <DotMark tone={index % 4} />}
    </span>
  )
}
function NodeBody({
  page,
  item,
  index,
  state,
  skipped,
}: {
  page: FlowType
  item: NodeInfo
  index: number
  state: string
  skipped: boolean
}) {
  const report = page === "ai-chat-agents",
    trace = page === "agent-orchestration",
    weekly = page === "ai-chat-workflow"
  const timing = trace ? demoTiming(index) : null
  return (
    <>
      {!report && item.group && (
        <span className="node-tag" data-group={item.group}>
          {item.group}
        </span>
      )}
      <span className="node-title">
        <NodeIcon item={item} index={index} />
        <strong>{item.name}</strong>
        {!weekly && (
          <span className="flow-state" data-state={state}>
            {state === "Needs you" && <AlertTriangle />}
            {state === "Done" && <Check />}
            {state}
          </span>
        )}
      </span>
      {weekly && <small className="node-source">{item.model}</small>}
      <span className="node-desc">
        {item.detail}
        {report ? " · " + item.model : ""}
      </span>
      {report ? (
        <span className="node-checks">
          {index === 0 ? (
            <>
              <span>
                <Check />
                Reading the request
              </span>
              <span>
                <Check />
                Assigning four agents
              </span>
              <span>
                {state === "Done" ? <Check /> : <CircleDashed />}
                {state === "Done" ? "Report complete" : "Monitoring progress"}
              </span>
            </>
          ) : index === 1 ? (
            <>
              <span>
                <Check />
                Reading revenue from Stripe
              </span>
              <span>
                {skipped ? (
                  <Minus />
                ) : state === "Needs you" ? (
                  <AlertTriangle />
                ) : state === "Done" ? (
                  <Check />
                ) : (
                  <CircleDashed />
                )}
                {skipped ? "Pipeline skipped" : "Pipeline from HubSpot"}
              </span>
            </>
          ) : (
            <span>
              {state === "Queued"
                ? "Waiting for its turn"
                : state === "Done"
                  ? "Finished this step"
                  : item.detail}
            </span>
          )}
        </span>
      ) : weekly ? (
        <span className="node-run">
          {state === "Queued" ? "Not run yet" : state}
        </span>
      ) : (
        <span className="node-meta">
          {timing ? (
            <>
              <Code2 />
              {item.model}
              <b>
                {state === "Queued"
                  ? "—"
                  : "$" + timing.cost.toFixed(2) + " · " + timing.time + "s"}
              </b>
            </>
          ) : (
            <>
              <Code2 />
              {item.model}
            </>
          )}
        </span>
      )}
    </>
  )
}

type CanvasProps = {
  page: FlowType
  items: NodeInfo[]
  /** Single-chain live workflows can run top to bottom on small screens. */
  stackNarrow?: boolean
  states: readonly string[]
  selected: number
  select: (i: number) => void
  insert?: (i: number) => void
  blocker?: ReactNode
  skipped: boolean
  children: ReactNode
}
export function FlowCanvas({
  page,
  items: source,
  stackNarrow = false,
  states,
  selected,
  select,
  insert,
  blocker,
  skipped,
  children,
}: CanvasProps) {
  const holder = useRef<HTMLDivElement>(null)
  const [size, measure] = useState({ w: 1080, h: 650 })
  const [zoom, set] = useState(1)
  const [offset, pan] = useState({ x: 0, y: 0 })
  const anchor = useRef<{ x: number; y: number } | null>(null)
  const { w, h } = layout(page)
  const stacked = stackNarrow && size.w < (w + 44) * source.length * 0.81
  const items = stacked
    ? source.map((node, i) => ({ ...node, x: 0, y: 30 + i * (h + 44) }))
    : source
  const width = Math.max(...items.map((n) => n.x + w))
  const bottom = blocker ? 109 : page === "workflow-builder" ? 33 : 0
  const height = Math.max(...items.map((n) => n.y + h)) + bottom
  const fit = Math.min(
    1,
    Math.max(0.17, (size.w - (stacked ? 28 : 48)) / width),
    stacked ? 1 : Math.max(0.17, (size.h - 120) / height)
  )
  const scale = fit * zoom
  const left = (size.w - width * scale) / 2 + offset.x,
    top = (size.h - height * scale) / 2 + offset.y - 14
  function openNode(index: number) {
    const node = items[index]!
    if (size.w < 680 && scale < 0.8 && page !== "workflow-builder") {
      set(1 / fit)
      pan({
        x: (width - w) / 2 - node.x,
        y: (height - h) / 2 - node.y - (index === 1 && blocker ? 55 : 0),
      })
    }
    select(index)
  }
  useEffect(() => {
    const el = holder.current!
    const observer = new ResizeObserver(() =>
      measure({ w: el.clientWidth, h: el.clientHeight })
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const adjust = (factor: number) =>
    set((z) => Math.max(0.55, Math.min(7, z * factor)))
  return (
    <div
      className="flow-canvas"
      data-stacked={stacked || undefined}
      style={stacked ? { height: height + 104 } : undefined}
      ref={holder}
      tabIndex={0}
      role="region"
      aria-label="Workflow canvas"
      onPointerDown={(e) => {
        if (
          (e.target as Element).closest("button,input,textarea,select") ||
          e.button !== 0
        )
          return
        e.currentTarget.setPointerCapture(e.pointerId)
        anchor.current = { x: e.clientX - offset.x, y: e.clientY - offset.y }
      }}
      onPointerMove={(e) => {
        if (anchor.current)
          pan({
            x: e.clientX - anchor.current.x,
            y: e.clientY - anchor.current.y,
          })
      }}
      onLostPointerCapture={() => {
        anchor.current = null
      }}
      onWheel={(e) => {
        if (!stacked && !e.ctrlKey && !e.metaKey)
          adjust(e.deltaY < 0 ? 1.09 : 1 / 1.09)
      }}
      onKeyDown={(e) => {
        const v = e.key
        if ((e.target as Element).closest("button")) return
        if (v === "+" || v === "=") adjust(1.2)
        if (v === "-") adjust(1 / 1.2)
        if (v.startsWith("Arrow")) {
          e.preventDefault()
          pan({
            x:
              offset.x +
              (v === "ArrowRight" ? -44 : v === "ArrowLeft" ? 44 : 0),
            y: offset.y + (v === "ArrowDown" ? -44 : v === "ArrowUp" ? 44 : 0),
          })
        }
      }}
    >
      <div
        className="flow-plane"
        style={{
          width,
          height,
          transform:
            "translate(" + left + "px," + top + "px) scale(" + scale + ")",
        }}
      >
        <svg aria-hidden className="flow-wires" width={width} height={height}>
          {items.map((item, i) => {
            const parent = items[item.parent]
            if (!parent) return null
            const edge = wire(page, parent, item, stacked)
            return (
              <g data-state={states[i]} key={i}>
                <path d={edge.path} />
                <circle cx={edge.x} cy={edge.y} r="3.5" />
                <circle cx={edge.endX} cy={edge.endY} r="3.5" />
              </g>
            )
          })}
        </svg>
        {items.map((item, i) => (
          <div
            className="flow-position"
            key={i}
            style={{ width: w, height: h, left: item.x, top: item.y }}
          >
            {item.via && <span className="flow-via">{item.via}</span>}
            <button
              className="flow-node"
              data-state={states[i]}
              aria-label={item.name + " · " + states[i]}
              aria-pressed={i === selected}
              onClick={() => openNode(i)}
            >
              <NodeBody
                page={page}
                item={item}
                index={i}
                state={states[i]!}
                skipped={skipped}
              />
            </button>
            {i === 1 && blocker}
            {page === "workflow-builder" &&
              insert &&
              !items.some((n) => n.parent === i) && (
                <button
                  aria-label={"Add after " + item.name}
                  className="node-append"
                  onClick={() => insert(i)}
                >
                  <Plus />
                </button>
              )}
          </div>
        ))}
      </div>
      <div className="flow-zoom">
        <button aria-label="Zoom out" onClick={() => adjust(1 / 1.25)}>
          <Minus />
        </button>
        <button
          aria-label="Fit workflow"
          title="Fit workflow"
          onClick={() => {
            set(1)
            pan({ x: 0, y: 0 })
          }}
        >
          <Expand />
          {Math.round(scale * 100)}%
        </button>
        <button aria-label="Zoom in" onClick={() => adjust(1.25)}>
          <Plus />
        </button>
        {children}
      </div>
    </div>
  )
}
