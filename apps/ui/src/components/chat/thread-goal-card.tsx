import { useEffect, useId, useRef, useState } from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleHelpIcon,
  CirclePauseIcon,
  Clock3Icon,
  EllipsisIcon,
  GaugeIcon,
  LayersIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  Repeat2Icon,
  TargetIcon,
  Trash2Icon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useChatStore } from "@/lib/chat-store"
import {
  useThreadIsRunning,
  useThreadRunningElapsed,
} from "@/lib/chat/running-selectors"
import type { ThreadGoal, ThreadGoalStatus } from "@/lib/chat/types"
import type { ChatSubmitPayload } from "@/hooks/use-chat-submit"
import "./thread-goal-card.css"

const GOAL_STATUS = {
  active: { label: "Goal in progress", Icon: TargetIcon },
  paused: { label: "Goal paused", Icon: CirclePauseIcon },
  achieved: { label: "Goal achieved", Icon: CircleCheckIcon },
  blocked: { label: "Goal blocked", Icon: CircleAlertIcon },
  usageLimited: { label: "Usage limit reached", Icon: Clock3Icon },
  budgetLimited: { label: "Token budget reached", Icon: GaugeIcon },
  unknown: { label: "Goal status unavailable", Icon: CircleHelpIcon },
} satisfies Record<ThreadGoalStatus, { label: string; Icon: typeof TargetIcon }>

export function ThreadGoalCard({
  threadId,
  handleSubmit,
}: {
  threadId: string | null
  handleSubmit: (payload: ChatSubmitPayload) => void
}) {
  const goal = useChatStore((state) =>
    threadId ? state.settingsByThread[threadId]?.goal : null
  )
  const running = useThreadIsRunning(threadId)
  const runningFor = useThreadRunningElapsed(threadId)
  if (!goal) return null

  return (
    <ThreadGoalView
      key={threadId}
      goal={goal}
      running={running}
      runningFor={runningFor}
      onCommand={(text) => handleSubmit({ text, files: [], threadId })}
    />
  )
}

export function ThreadGoalView({
  goal,
  onCommand,
  running = false,
  runningFor,
}: {
  goal: ThreadGoal
  onCommand: (text: string) => void
  running?: boolean
  runningFor?: string | null
}) {
  const [open, setOpen] = useState(true)
  const [draft, setDraft] = useState<string | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const statusId = useId()
  const managed = goal.source === "betterc0de"
  const editing = managed && draft !== null
  const active = goal.status === "active"
  const ControlIcon = active ? PauseIcon : PlayIcon
  const { Icon, label } = GOAL_STATUS[goal.status] ?? GOAL_STATUS.unknown

  useEffect(() => {
    setDraft(null)
  }, [goal.id, goal.objective, managed])

  const closeEditor = () => {
    setDraft(null)
    trigger.current?.focus()
  }
  const saveEdit = () => {
    if (!draft?.trim()) return
    onCommand(`/goal edit ${draft.trim()}`)
    closeEditor()
  }

  // The backend only publishes a report once a cycle settles. Replace the
  // stale "Waiting to start" while the first turn runs, then keep real reports.
  const working = active && running
  const note =
    working && !goal.turns ? "Working on the first turn." : goal.lastReason

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section
        data-thread-goal={goal.status}
        aria-label="Thread goal"
        className="mx-auto mb-2 w-full max-w-[1080px] min-w-0 rounded-2xl border border-border/50 bg-sidebar text-foreground"
      >
        <div className="goal-header">
          <CollapsibleTrigger asChild>
            <Button
              ref={trigger}
              type="button"
              variant="ghost"
              size="xs"
              aria-label={open ? "Collapse goal" : "Expand goal"}
              aria-describedby={statusId}
              className="goal-toggle h-auto min-h-7 min-w-0 justify-start gap-1.5 rounded-lg px-1.5 py-1 text-left whitespace-normal aria-expanded:bg-transparent"
            >
              <Icon className="size-4" aria-hidden />
              <span id={statusId} aria-live="polite">
                {label}
              </span>
              <ChevronDownIcon
                className="goal-chevron size-3.5 text-muted-foreground motion-safe:transition-transform"
                aria-hidden
              />
            </Button>
          </CollapsibleTrigger>
          {!open ? (
            <span className="goal-preview truncate" title={goal.objective}>
              {goal.objective}
            </span>
          ) : !editing ? (
            <GoalUsage goal={goal} working={working} runningFor={runningFor} />
          ) : null}
          {managed && !editing && (
            <div className="goal-actions flex items-center gap-1.5">
              {goal.status !== "unknown" && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  aria-label={active ? "Pause goal" : "Resume goal"}
                  className="h-7 gap-1.5 rounded-lg border-foreground/15 bg-foreground/10 px-2.5 text-foreground hover:bg-foreground/15 dark:bg-foreground/10 dark:hover:bg-foreground/15"
                  onClick={() =>
                    onCommand(active ? "/goal pause" : "/goal resume")
                  }
                >
                  <ControlIcon
                    className="size-3.5"
                    fill="currentColor"
                    strokeWidth={0}
                    aria-hidden
                  />
                  {active ? "Pause" : "Resume"}
                </Button>
              )}
              <DropdownMenu key={goal.id ?? goal.objective}>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Goal actions"
                    title="Goal actions"
                    className="size-7 rounded-lg border-foreground/10 bg-foreground/6 text-foreground/80 hover:text-foreground"
                  >
                    <EllipsisIcon className="size-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="end">
                  <DropdownMenuItem
                    onSelect={() => {
                      setOpen(true)
                      setDraft(goal.objective)
                    }}
                  >
                    <PencilIcon aria-hidden />
                    Edit goal
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => onCommand("/goal clear")}
                  >
                    <Trash2Icon aria-hidden />
                    Clear goal
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </div>
        <CollapsibleContent className="betterc0de-collapsible-content">
          {editing ? (
            <div className="space-y-2 px-3 pt-1 pb-3">
              <Textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return
                  if (
                    event.key === "Enter" &&
                    (event.ctrlKey || event.metaKey)
                  ) {
                    event.preventDefault()
                    saveEdit()
                  }
                  if (event.key === "Escape") {
                    event.stopPropagation()
                    closeEditor()
                  }
                }}
                autoFocus
                aria-label="Goal objective"
                rows={3}
                className="max-h-40 min-h-20 resize-y rounded-xl border-border/50 bg-background px-2.5 py-2 text-[13px] leading-5 md:text-[13px]"
              />
              <div className="flex flex-wrap items-center justify-end gap-1">
                <span className="mr-auto text-[11px] text-muted-foreground">
                  Ctrl / Cmd Enter to save
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label="Cancel editing"
                  className="h-7"
                  onClick={closeEditor}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="xs"
                  aria-label="Save goal"
                  disabled={!draft.trim()}
                  className="h-7"
                  onClick={saveEdit}
                >
                  <CheckIcon className="size-3.5" aria-hidden />
                  Save
                </Button>
              </div>
            </div>
          ) : (
            <div className="goal-details">
              <p>{goal.objective}</p>
              {note && <p className="goal-report">{note}</p>}
            </div>
          )}
        </CollapsibleContent>
      </section>
    </Collapsible>
  )
}

function GoalUsage({
  goal,
  working,
  runningFor,
}: {
  goal: ThreadGoal
  working: boolean
  runningFor?: string | null
}) {
  const { turns, tokens, tokenBudget, timeUsedSeconds } = goal
  return (
    <div className="goal-usage">
      {working ? (
        <span className="font-medium text-foreground">
          <Repeat2Icon aria-hidden />
          <strong aria-live="polite" className="font-medium">
            Turn {(turns ?? 0) + 1}
          </strong>
          {runningFor ? ` · ${runningFor}` : ""}
        </span>
      ) : turns !== undefined ? (
        <span>
          <Repeat2Icon aria-hidden />
          {turns} {turns === 1 ? "turn" : "turns"}
        </span>
      ) : null}
      {timeUsedSeconds !== undefined && (!working || timeUsedSeconds > 0) && (
        <span title="Time spent working">
          <Clock3Icon aria-hidden />
          {formatElapsed(timeUsedSeconds)}
          {working ? " total" : ""}
        </span>
      )}
      {tokens !== undefined ? (
        <span>
          <LayersIcon aria-hidden />
          {tokens.toLocaleString()}
          {tokenBudget != null ? ` / ${tokenBudget.toLocaleString()}` : ""}{" "}
          tokens
        </span>
      ) : tokenBudget != null ? (
        <span>
          <LayersIcon aria-hidden />
          Budget: {tokenBudget.toLocaleString()} tokens
        </span>
      ) : null}
    </div>
  )
}

function formatElapsed(timeUsedSeconds: number): string {
  const seconds = Math.floor(timeUsedSeconds)
  const days = Math.floor(seconds / 86_400)
  const hours = Math.floor((seconds % 86_400) / 3_600)
  const minutes = Math.floor((seconds % 3_600) / 60)
  const remainder = seconds % 60
  if (days > 0) return `${days}d ${hours}h ${minutes}m ${remainder}s`
  if (hours > 0) return `${hours}h ${minutes}m ${remainder}s`
  if (minutes > 0) return `${minutes}m ${remainder}s`
  return `${remainder}s`
}
