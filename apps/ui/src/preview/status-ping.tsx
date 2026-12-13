import { useMemo } from "react"
import type { ChatThread } from "@betterc0de/schema"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip"
import { useChatStore } from "@/lib/chat-store"
import { useThreadLimitLabel } from "@/lib/chat-resume-store"
import { useThreadAttention } from "@/lib/attention-store"
import { useSettingsStore } from "@/lib/settings-store"
import {
  compactStatus,
  lastTurnSignal,
  statusLabels,
  type CompactStatus,
} from "./compact-status"

export function useThreadStatus(thread: ChatThread) {
  const { id } = thread
  const attention = useThreadAttention(id)
  const badges = useSettingsStore((s) => s.attentionBadges)
  const question = useChatStore(
    (s) => !!s.streamingByThread[id]?.pendingQuestions.length
  )
  const activities = useChatStore((s) => s.activitiesByThread[id])
  const signal = useMemo(
    () => lastTurnSignal(activities, thread.lastTurn),
    [activities, thread.lastTurn]
  )
  const running = useChatStore((s) => !!s.streamingByThread[id]?.isStreaming)
  const start = useChatStore((s) => s.streamingByThread[id]?.turnStartedAt)
  const autonomy = useChatStore((s) => s.autonomyByThread[id])
  const limit = useThreadLimitLabel(id)
  const status = compactStatus({
    thread: autonomy ? { ...thread, autonomy } : thread,
    signal,
    running,
    limited: !!limit,
    attention: badges ? attention : null,
    question: badges && question,
  })
  return {
    status,
    label: status === "limited" && limit ? limit : statusLabels[status],
    startedAt:
      status === "working"
        ? (start ??
          (signal?.kind === "turn.started"
            ? Date.parse(signal.createdAt)
            : null))
        : null,
  }
}

export function StatusPing({
  status,
  label = statusLabels[status],
}: {
  status: CompactStatus
  label?: string
}) {
  return (
    <Tooltip delayDuration={260}>
      <TooltipTrigger asChild>
        <span role="img" aria-label={label} data-chat-ping={status} />
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={7}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

const legend = ["done", "working", "approval", "idle"] as const
export function CompactLegend() {
  return (
    <div className="compact-legend" role="group" aria-label="Chat status">
      {legend.map((status) => (
        <span key={status}>
          <span data-chat-ping={status} aria-hidden="true" />
          {status === "approval" ? "Needs action" : statusLabels[status]}
        </span>
      ))}
    </div>
  )
}
