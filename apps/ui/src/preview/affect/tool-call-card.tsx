"use client"

// Adapted from affectUI Tool Call Card (MIT).
// https://www.affectui.com/r/tool-call-card.json
// The transcript owns disclosure, live clocks and specialized result views.
// Only mount details when requested, even when a running call fails.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { copyText } from "@/lib/clipboard"
import { cn } from "@/lib/utils"
import "./tool-call-card.css"

type ToolCallStatus = "running" | "success" | "error" | "incomplete"

type ToolCallCardProps = {
  name: string
  nameAs?: "span" | "code"
  title?: string
  summary?: ReactNode
  icon: ReactNode
  status: ToolCallStatus
  args?: unknown
  time?: ReactNode
  open: boolean
  onOpenChange?: (open: boolean) => void
  action?: ReactNode
  badge?: ReactNode
  preview?: ReactNode
  children?: ReactNode
}

export function ToolCallCard({
  name,
  nameAs: Name = "code",
  title,
  summary,
  icon,
  status,
  args,
  time,
  open,
  onOpenChange,
  badge,
  action,
  preview,
  children,
}: ToolCallCardProps) {
  const id = useId()
  const stateLabel =
    status === "running"
      ? "Running"
      : status === "success"
        ? "Completed"
        : status === "error"
          ? "Failed"
          : "Incomplete"
  return (
    <div
      className="ui-tcl"
      data-status={status}
      data-open={open || undefined}
      data-tool-step={
        status === "success"
          ? "complete"
          : status === "error"
            ? "failed"
            : status === "incomplete"
              ? "pending"
              : "running"
      }
    >
      <div className="ui-tcl__row">
        <button
          type="button"
          className="ui-tcl__head"
          data-step-trigger=""
          disabled={!onOpenChange}
          title={title}
          aria-expanded={onOpenChange ? open : undefined}
          aria-controls={onOpenChange ? id : undefined}
          onClick={() => onOpenChange?.(!open)}
        >
          <span className="ui-tcl__icon" aria-hidden="true">
            {icon}
          </span>
          {badge}
          <span className="ui-tcl__main">
            <Name className="ui-tcl__name" data-step-name="" title={name}>
              {name}
            </Name>
            {summary != null && (
              <span className="ui-tcl__summary" data-step-detail="" dir="auto">
                {summary}
              </span>
            )}
          </span>
          <span className="ui-tcl__status" data-step-status="" key={status}>
            {status === "running" && <Spinner />}
            {status === "success" && (
              <svg
                className="ui-tcl__ok"
                viewBox="0 0 16 16"
                aria-hidden="true"
              >
                <path d="M3.5 8.4 6.6 11.3 12.5 4.9" pathLength={1} />
              </svg>
            )}
            {status === "error" && <ErrorIcon />}
            <span
              className={
                status === "error" || status === "incomplete"
                  ? "ui-tcl__state"
                  : "sr-only"
              }
            >
              {stateLabel}
            </span>
            {time}
          </span>
          {onOpenChange && <Chevron />}
        </button>
        {action}
      </div>
      {preview}
      {onOpenChange && (
        <div id={id} hidden={!open}>
          {open && (
            <div className="ui-tcl__sections">
              {args !== undefined && (
                <ToolCodeSection label="Arguments" value={args} />
              )}
              {children}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

type GroupProps = {
  icons: ReactNode[]
  label: string
  title: string
  time?: ReactNode
  badge?: ReactNode
  provider?: ReactNode
  running: boolean
  failed: number
  open: boolean
  onOpenChange: (open: boolean) => void
  className?: string
  children: ReactNode
}

/** Pass the actual activity summary rather than inspecting child props.
 * A child may represent a whole folded run or an agent with nested tools. */
export function ToolCallGroup({
  icons,
  label,
  title,
  time,
  badge,
  provider,
  running,
  failed,
  open,
  onOpenChange,
  className,
  children,
}: GroupProps) {
  return (
    <Collapsible
      data-turn-steps=""
      className={cn("not-prose ui-tcl-group", className)}
      data-running={running || undefined}
      data-open={open || undefined}
      open={open}
      onOpenChange={onOpenChange}
    >
      <CollapsibleTrigger className="ui-tcl-group__head" title={title}>
        <span className="ui-tcl-group__stack" aria-hidden="true">
          {icons.map((icon, i) => (
            <span className="ui-tcl__icon" key={i}>
              {icon}
            </span>
          ))}
        </span>
        <span className="ui-tcl-group__title" key={running ? "busy" : "done"}>
          <span
            className={cn("ui-tcl-group__label", running && "ui-tcl__shine")}
            data-text={label}
          >
            {label}
          </span>
          {failed > 0 && (
            <span className="ui-tcl-group__failed">· {failed} failed</span>
          )}
          {time != null && <span className="ui-tcl-group__time">· {time}</span>}
        </span>
        {badge}
        <Chevron />
        {provider}
      </CollapsibleTrigger>
      <CollapsibleContent className="betterc0de-collapsible-content">
        <div data-step-list="" className="ui-tcl-group__list">
          {children}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

const OPEN_MAX = 640

export function ToolCodeSection({
  label,
  value,
}: {
  label: "Arguments" | "Result"
  value: unknown
}) {
  const { text, json } = useMemo(() => toText(value), [value])
  const cap = 220
  const pre = useRef<HTMLPreElement>(null)
  const [full, setFull] = useState(false)
  const [height, setHeight] = useState(0)

  // Natural height of the block – decides whether it needs the cap and how far "Show all" opens
  useLayoutEffect(() => {
    const el = pre.current
    const inner = el?.firstElementChild
    if (!el || !inner) return
    const measure = () => setHeight(el.scrollHeight)
    measure()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(measure)
    ro.observe(inner)
    return () => ro.disconnect()
  }, [text])

  const capped = height > cap + 24

  return (
    <div className="ui-tcl__section">
      <div className="ui-tcl__section-head">
        <span className="ui-tcl__label">{label}</span>
        <ToolCopyButton text={text} label={label.toLowerCase()} />
      </div>
      <pre
        ref={pre}
        className="ui-tcl__code"
        tabIndex={capped && full && height > OPEN_MAX ? 0 : undefined}
        data-capped={(capped && !full) || undefined}
        data-scroll={(capped && full && height > OPEN_MAX) || undefined}
        // Open, a very long block stops at a few screens and scrolls inside – no 200,000px card
        style={
          capped
            ? { maxHeight: full ? Math.min(height, OPEN_MAX) : cap }
            : undefined
        }
      >
        <code>{json && text.length <= 16000 ? highlight(text) : text}</code>
      </pre>
      {capped && (
        <button
          type="button"
          className="ui-tcl__more"
          aria-expanded={full}
          onClick={() => setFull(!full)}
        >
          {full ? "Show less" : "Show all"}
        </button>
      )}
    </div>
  )
}

export function ToolCopyButton({
  text,
  label,
}: {
  text: string
  label: string
}) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = window.setTimeout(() => setCopied(false), 1400)
    return () => window.clearTimeout(t)
  }, [copied])

  return (
    <button
      type="button"
      className="ui-tcl__copy"
      data-copied={copied || undefined}
      aria-label={copied ? "Copied" : `Copy ${label}`}
      title={copied ? "Copied" : `Copy ${label}`}
      onClick={() => copyText(text).then((ok) => ok && setCopied(true))}
    >
      <svg className="ui-tcl__copy-icon" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="5.25" y="5.25" width="8" height="8" rx="2" />
        <path d="M10.75 5.25v-1a1.5 1.5 0 0 0-1.5-1.5h-4.5a2 2 0 0 0-2 2v4.5a1.5 1.5 0 0 0 1.5 1.5h1" />
      </svg>
      <svg className="ui-tcl__copy-done" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3.5 8.4 6.6 11.3 12.5 4.9" pathLength={1} />
      </svg>
    </button>
  )
}

function Spinner() {
  return (
    <svg className="ui-tcl__spinner" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 2.25a5.75 5.75 0 0 1 5.75 5.75" />
    </svg>
  )
}

function ErrorIcon() {
  return (
    <svg className="ui-tcl__err" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6" />
      <path d="M8 5v3.4M8 10.9v.1" />
    </svg>
  )
}

function Chevron() {
  return (
    <svg className="ui-tcl__chevron" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.5 6.25 8 9.75l3.5-3.5" />
    </svg>
  )
}

function toText(value: unknown): { text: string; json: boolean } {
  if (typeof value === "string") {
    const t = value.trim()
    if (t.startsWith("{") || t.startsWith("[")) {
      try {
        return { text: JSON.stringify(JSON.parse(t), null, 2), json: true }
      } catch {
        /* not JSON – shown as plain text */
      }
    }
    return { text: value, json: false }
  }
  try {
    const s = JSON.stringify(value, null, 2)
    return s === undefined
      ? { text: String(value), json: false }
      : { text: s, json: true }
  } catch {
    return { text: String(value), json: false }
  }
}

// Strings (keys when followed by a colon), literals and numbers – everything else stays punctuation
const TOKEN =
  /("(?:[^"\\]|\\.)*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g

function highlight(text: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = new RegExp(TOKEN.source, "g")
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    if (m[1] && m[2]) {
      out.push(
        <span key={m.index} className="ui-tcl__t-key">
          {m[1]}
        </span>,
        m[2]
      )
    } else {
      const kind = m[1] ? "str" : /^[tfn]/.test(m[0]) ? "lit" : "num"
      out.push(
        <span key={m.index} className={`ui-tcl__t-${kind}`}>
          {m[0]}
        </span>
      )
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}
