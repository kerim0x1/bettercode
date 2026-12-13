import { memo, useMemo } from "react"
import { buildReasoningSummary } from "@/lib/reasoning-summary"
import { thinkingSearch } from "@/lib/thinking-sources"
import type { ToolCallData } from "./tool-call-item"
import type { ToolCallGroupWorkEntry } from "./tool-call-group"
import { ThinkingState, type ThinkingStep } from "./thinking-state"

// Saved turns join the provider's public reasoning segments with blank lines.
// Use the same boundaries while streaming so the trail survives finalization.
// Keep the original Markdown behind any shortened label.
function thinkingSteps(
  text: string,
  work: readonly ToolCallGroupWorkEntry[]
): ThinkingStep[] {
  const clean = text.trim()
  const paragraphs = clean
    ? clean.split(/\r?\n[ \t]*\r?\n|\r?\n(?=#{1,6} |[-*] )/)
    : work
        .filter(
          (entry) =>
            entry.tone === "thinking" ||
            entry.kind === "task.progress" ||
            entry.kind === "tool.summary"
        )
        .map((entry) => entry.label)
  const steps: ThinkingStep[] = []
  for (const paragraph of paragraphs) {
    const raw = paragraph.trim()
    if (!raw) continue
    const label =
      buildReasoningSummary(raw.slice(0, 2048)) ?? "Thinking details"
    if (!clean && steps.at(-1)?.label === label) continue
    steps.push({ label, detail: label === raw ? undefined : raw })
  }
  return steps
}

type TurnThinkingProps = {
  text: string
  tools: readonly ToolCallData[]
  work: readonly ToolCallGroupWorkEntry[]
  showSummary: boolean
  durationMs?: number | null
  startedAt?: number | null
  turnStartedAt?: number | null
  streaming?: boolean
  waiting?: boolean
  reasoning?: boolean
  answering?: boolean
  stopped?: boolean
}

export const TurnThinking = memo(function TurnThinking({
  text,
  tools,
  work,
  showSummary,
  durationMs,
  startedAt,
  turnStartedAt,
  streaming,
  waiting,
  reasoning,
  answering,
  stopped,
}: TurnThinkingProps) {
  const { status, sources } = useMemo(() => thinkingSearch(tools), [tools])
  const steps = useMemo(() => thinkingSteps(text, work), [text, work])
  if (!reasoning && !waiting && !status && !steps.length) return null
  const active = Boolean(
    streaming && (reasoning || status === "searching" || !answering)
  )
  const search = !active && status === "searching" ? "failed" : status
  // The turn clock already includes completed reasoning segments. Only add
  // those durations when the clock is anchored to a new segment.
  const wholeTurn = active && !startedAt && !!turnStartedAt
  return (
    <ThinkingState
      active={active}
      startedAt={wholeTurn ? turnStartedAt : startedAt}
      durationMs={wholeTurn ? 0 : durationMs}
      summary={showSummary ? steps[0]?.label : null}
      search={search}
      sources={sources}
      steps={steps}
      stopped={
        !active &&
        (stopped || (search === "failed" && !steps.length && !answering))
      }
    />
  )
})
