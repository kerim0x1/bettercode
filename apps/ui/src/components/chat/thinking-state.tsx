import { memo, useState } from "react"
import { Check, ChevronDown, CircleAlert, Globe, Search } from "lucide-react"
import { ReasoningContent } from "@/components/ai-elements/reasoning"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { formatDuration } from "@/lib/format-duration"
import { useLiveElapsedMs } from "./live-elapsed-time"
import { ThinkingSources, type SourceChip } from "./thinking-sources"
import "./thinking-state.css"

export type ThinkingStep = {
  label: string
  detail?: string
}

type ThinkingStateProps = {
  active: boolean
  preparing?: boolean
  startedAt?: number | null
  durationMs?: number | null
  summary?: string | null
  search?: "searching" | "searched" | "failed" | null
  sources?: readonly SourceChip[]
  steps: readonly ThinkingStep[]
  stopped?: boolean
  failed?: boolean
}

function ThinkingTime({
  startedAt,
  elapsed,
}: {
  startedAt?: number | null
  elapsed: number
}) {
  const [mountedAt] = useState(Date.now)
  const ms = useLiveElapsedMs(startedAt || mountedAt, true, 500) ?? 0
  const seconds = Math.floor((ms + elapsed) / 1000)
  return seconds > 0 ? (
    <span className="thought-time">
      {seconds < 60 ? seconds + "s" : formatDuration(seconds * 1000)}
    </span>
  ) : null
}

export function ThinkingGrid({ active }: { active: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className="thought-grid"
      data-active={active || undefined}
      viewBox="0 0 12 12"
      fill="currentColor"
    >
      {Array.from({ length: 9 }, (_, i) => (
        <rect
          key={i}
          width="3"
          height="3"
          x={(i % 3) * 4.5}
          y={Math.floor(i / 3) * 4.5}
        />
      ))}
    </svg>
  )
}

function StepText({ step }: { step: ThinkingStep }) {
  if (!step.detail) return <span>{step.label}</span>
  return (
    <Collapsible className="thought-detail">
      <CollapsibleTrigger>
        <span>{step.label}</span>
        <ChevronDown aria-hidden="true" />
      </CollapsibleTrigger>
      <ReasoningContent>{step.detail}</ReasoningContent>
    </Collapsible>
  )
}

const VISIBLE_STEPS = 5

// The caller owns progress. A timer only counts elapsed time and never adds
// steps, guesses a source, or decides whether the provider has finished.
export const ThinkingState = memo(function ThinkingState({
  active,
  preparing,
  startedAt,
  durationMs,
  summary,
  search,
  sources = [],
  steps,
  stopped = false,
  failed = false,
}: ThinkingStateProps) {
  const [open, setOpen] = useState(true)
  const [allSteps, showAllSteps] = useState(false)
  const hidden = Math.max(0, steps.length - VISIBLE_STEPS)
  const first = allSteps ? 0 : hidden
  const timed = durationMs && durationMs > 0 && Number.isFinite(durationMs)
  const duration = timed
    ? formatDuration(durationMs).replace(/\.0s$/, "s")
    : null
  const pending = active && !search && !steps.length
  const sourceCount = sources.filter((s) => s.href).length
  const title = active
    ? preparing && pending
      ? "Preparing turn"
      : "Thinking"
    : failed
      ? "Failed"
      : stopped
        ? "Stopped"
        : duration
          ? "Worked for " + duration
          : "Worked"
  const header = (
    <>
      <ThinkingGrid active={active} />
      <span className="thought-title">
        <span>{title}</span>
        {active && (
          <ThinkingTime startedAt={startedAt} elapsed={durationMs ?? 0} />
        )}
        {(stopped || failed) && duration && (
          <span className="thought-time">{duration}</span>
        )}
        {summary && !open && <span className="thought-summary">{summary}</span>}
      </span>
    </>
  )
  return (
    <Collapsible
      data-slot="turn-reasoning"
      data-thinking-state={
        active ? "active" : failed ? "failed" : stopped ? "stopped" : "finished"
      }
      className="not-prose thought-trail"
      open={open}
      onOpenChange={setOpen}
    >
      {pending ? (
        <div className="thought-heading" role="status">
          {header}
        </div>
      ) : (
        <CollapsibleTrigger className="thought-heading">
          {header}
          <ChevronDown className="thought-caret" aria-hidden="true" />
        </CollapsibleTrigger>
      )}
      {!pending && (
        <CollapsibleContent className="thought-body">
          <div
            className="thought-list"
            role="list"
            aria-live="polite"
            aria-relevant="additions"
          >
            {search && (
              <div
                role="listitem"
                className="thought-row thought-search"
                data-search={search}
                aria-current={search === "searching" ? "step" : undefined}
              >
                <span className="thought-marker" aria-hidden="true">
                  <Globe />
                  <Search />
                </span>
                <div>
                  {search === "searching"
                    ? "Searching"
                    : search === "failed"
                      ? "Search failed"
                      : "Searched"}{" "}
                  {sourceCount > 0 && (
                    <span className="thought-count">
                      {sourceCount} {sourceCount === 1 ? "source" : "sources"}
                    </span>
                  )}
                  {sources.length > 0 && <ThinkingSources sources={sources} />}
                </div>
              </div>
            )}
            {hidden > 0 && (
              <div role="listitem" className="thought-row">
                <span className="thought-marker" aria-hidden="true" />
                <button
                  className="thought-earlier"
                  type="button"
                  aria-expanded={allSteps}
                  onClick={() => showAllSteps((visible) => !visible)}
                >
                  {allSteps
                    ? "Show fewer steps"
                    : "Show " +
                      hidden +
                      " earlier " +
                      (hidden === 1 ? "step" : "steps")}
                </button>
              </div>
            )}
            {steps.slice(first).map((step, index) => (
              <div
                role="listitem"
                key={first + index}
                className="thought-row"
                aria-current={
                  active &&
                  search !== "searching" &&
                  first + index === steps.length - 1
                    ? "step"
                    : undefined
                }
              >
                <span className="thought-marker" aria-hidden="true" />
                <StepText step={step} />
              </div>
            ))}
            {!active && (
              <div role="listitem" className="thought-row thought-finish">
                <span className="thought-marker" aria-hidden="true">
                  {stopped || failed ? <CircleAlert /> : <Check />}
                </span>
                {failed
                  ? "Turn failed"
                  : stopped
                    ? "Thinking stopped"
                    : "Finished thinking"}
              </div>
            )}
          </div>
        </CollapsibleContent>
      )}
    </Collapsible>
  )
})
