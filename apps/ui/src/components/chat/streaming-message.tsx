import { memo, useMemo } from "react"
import { BrainIcon, CheckIcon, WrenchIcon } from "lucide-react"
import { Message, MessageContent } from "@/components/ai-elements/message"
import {
  LiveThinkingTimer,
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from "@/components/ai-elements/reasoning"
import { LiveElapsedTime } from "@/components/chat/live-elapsed-time"
import { formatDuration } from "@/lib/format-duration"
import { ChatFileChanges } from "@/components/chat/chat-file-changes"
import {
  Queue,
  QueueItem,
  QueueItemContent,
  QueueItemIndicator,
  QueueList,
  QueueSection,
  QueueSectionContent,
  QueueSectionLabel,
  QueueSectionTrigger,
} from "@/components/ai-elements/queue"
import { AgentActivity } from "@/components/ai-elements/agent-activity"
import { AnswerHeading, turnProvider } from "./answer-heading"
import { AssistantResponse } from "./assistant-response"
import { turnTeam } from "@/lib/team-activity"
import { ThinkingGrid } from "./thinking-state"
import { TurnThinking } from "./turn-thinking"
import { affectUI } from "@/lib/ui-preview"
import type { ReasoningSegment } from "@/lib/chat/types"
import { PlanImplementationCard } from "@/components/chat/plan-implementation-card"
import type { SetPlanModalContent } from "@/lib/plan-modal"
import type { ToolCallGroupWorkEntry } from "./tool-call-group"
import { layoutTurnTools, TurnToolSequence } from "./turn-tool-sequence"
import type { ToolCallData } from "./tool-call-item"
import { ChatImageGallery } from "@/components/chat/chat-image-gallery"
import {
  extractImagesFromTools,
  extractMarkdownImageKeys,
} from "@/lib/chat-images"
import { buildReasoningSummary } from "@/lib/reasoning-summary"
import { combineStreamingReasoning } from "@/lib/streaming-reasoning"

const NO_WORK: ToolCallGroupWorkEntry[] = []

type StreamingDiff = {
  path: string
  additions: number
  deletions: number
  oldText: string
  newText: string
  isNew: boolean
}

type StreamingTask = {
  text: string
  completed: boolean
}

function useStreamingToolLayout(
  streamingText: string,
  streamingTools: ToolCallData[],
  streamingWork: ToolCallGroupWorkEntry[],
  allowSplit: boolean
) {
  // Only the prefix through the last tool boundary (and four characters
  // of paragraph lookahead) can change the layout of interleaved calls.
  const prefixLength = useMemo(() => {
    if (!allowSplit) return 0
    let end = 0
    for (const tool of streamingTools) {
      const offset = tool.assistantTextOffset
      if (offset && Number.isSafeInteger(offset)) end = Math.max(end, offset)
    }
    return end > 0 ? end + 4 : 0
  }, [allowSplit, streamingTools])
  const prefix = streamingText.slice(0, prefixLength)
  const { sections, remaining: tail } = useMemo(
    () => layoutTurnTools(prefix, streamingTools, streamingWork, allowSplit),
    [prefix, streamingTools, streamingWork, allowSplit]
  )
  const remaining = streamingText.slice(prefix.length - tail.length)
  return { sections, remaining }
}

function LiveWorkingBar({
  preparing,
  isReasoning,
  turnStartedAt,
  toolCount,
  reasoningDurationSeconds,
}: {
  preparing: boolean
  isReasoning: boolean
  turnStartedAt: number | null
  toolCount: number
  reasoningDurationSeconds: number
}) {
  return (
    <div
      data-slot="live-working-timer"
      className="not-prose mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-muted-foreground tabular-nums"
    >
      <span className="inline-flex items-center gap-1.5">
        <span
          role="status"
          className="inline-flex items-center gap-2.5 font-medium"
        >
          <ThinkingGrid active />
          {preparing ? "Preparing turn" : isReasoning ? "Thinking" : "Working"}
        </span>
        <LiveElapsedTime startedAt={turnStartedAt} />
      </span>
      {toolCount > 0 && (
        <span
          data-slot="live-working-tools"
          className="inline-flex items-center gap-1"
          title={`${toolCount} ${toolCount === 1 ? "tool call" : "tool calls"}`}
        >
          <WrenchIcon className="size-3" aria-hidden="true" />
          <span>{toolCount}</span>
        </span>
      )}
      {!isReasoning && reasoningDurationSeconds > 0 && (
        <span className="inline-flex items-center gap-1">
          <BrainIcon className="size-3" aria-hidden="true" />
          <span>Thought {formatDuration(reasoningDurationSeconds * 1000)}</span>
        </span>
      )}
    </div>
  )
}

function waitingLabel(preparing: boolean, phase: number, affectUI: boolean) {
  if (preparing) return "Preparing turn..."
  if (phase >= 2) return "Still working..."
  return affectUI ? "Working..." : "Thinking..."
}

/**
 * The assistant "bubble" shown while a streaming turn is in progress.
 *
 * Layers (shown top-to-bottom as they become available):
 *  - The same agent and model heading as the finished answer.
 *  - One reasoning disclosure for the turn, followed by the tool timeline.
 *  - Streaming body — one of three views based on content:
 *      * If we're in plan mode and the partial text already parses as a
 *        structured plan, render a clickable "Generating plan..." card
 *        that opens the live preview.
 *      * Show diffs and task progress as soon as they arrive, even before prose.
 *      * Before content arrives, show a quiet animated activity pill.
 */
function StreamingMessageInner({
  leadId,
  modelId,
  providerKind: turnProviderKind,
  preparing = false,
  streamingWork = NO_WORK,
  streamingText,
  streamingPlanText,
  streamingTools,
  streamingDiffs,
  streamingTasks,
  reasoningText,
  reasoningSegments = [],
  reasoningStartedAt = null,
  turnStartedAt = null,
  isReasoning,
  isPlanStreaming,
  shimmerPhase,
  onOpenPlanModal,
  workspaceRoot,
  compact = false,
  showThinking = true,
  showReasoningSummaries = false,
  showToolDetails = false,
  shellToolPartsExpanded = false,
  editToolPartsExpanded = false,
  showGenericToolOutput = false,
  concealCodeBlocks = false,
}: {
  leadId?: string | null
  modelId?: string | null
  providerKind?: string
  preparing?: boolean
  streamingWork?: ToolCallGroupWorkEntry[]
  streamingText: string
  streamingPlanText: string
  streamingTools: ToolCallData[]
  streamingDiffs: StreamingDiff[]
  streamingTasks: StreamingTask[]
  reasoningText: string
  reasoningSegments?: ReadonlyArray<ReasoningSegment>
  reasoningStartedAt?: number | null
  turnStartedAt?: number | null
  isReasoning: boolean
  isPlanStreaming: boolean
  chatMode: string
  shimmerPhase: number
  onOpenPlanModal: SetPlanModalContent
  workspaceRoot?: string | null
  compact?: boolean
  showThinking?: boolean
  showReasoningSummaries?: boolean
  showToolDetails?: boolean
  shellToolPartsExpanded?: boolean
  editToolPartsExpanded?: boolean
  showGenericToolOutput?: boolean
  concealCodeBlocks?: boolean
}) {
  const reasoning = useMemo(
    () => combineStreamingReasoning(reasoningSegments, reasoningText),
    [reasoningSegments, reasoningText]
  )
  const candidates = useMemo(
    () =>
      extractImagesFromTools(streamingTools, workspaceRoot, {
        streaming: true,
        onlyCreatedOrEdited: true,
      }),
    [streamingTools, workspaceRoot]
  )
  const streamingImages = useMemo(() => {
    if (candidates.length === 0) return candidates
    const mdKeys = extractMarkdownImageKeys(streamingText, workspaceRoot)
    return mdKeys.size > 0
      ? candidates.filter((img) => !mdKeys.has(img.id))
      : candidates
  }, [candidates, streamingText, workspaceRoot])
  const hasReasoning = showThinking && Boolean(reasoning.text || isReasoning)
  const providerKind =
    turnProviderKind ?? turnProvider(streamingTools, streamingWork)
  const team = useMemo(
    () =>
      streamingTools.length
        ? turnTeam(streamingTools, { providerKind, modelId })
        : undefined,
    [streamingTools, providerKind, modelId]
  )
  const { sections, remaining } = useStreamingToolLayout(
    streamingText,
    streamingTools,
    streamingWork,
    !isPlanStreaming && !streamingPlanText
  )
  const hasVisibleBody = Boolean(
    hasReasoning ||
    streamingWork.length > 0 ||
    streamingTools.length > 0 ||
    streamingDiffs.length > 0 ||
    streamingTasks.length > 0 ||
    streamingImages.length > 0 ||
    streamingText ||
    isPlanStreaming ||
    streamingPlanText
  )
  return (
    <Message from="assistant" data-streaming-answer="">
      {affectUI && (
        <AnswerHeading modelId={modelId} providerKind={providerKind} />
      )}
      <MessageContent
        className={
          compact
            ? "text-[length:calc(var(--message-font-size)_-_1px)]"
            : undefined
        }
      >
        {affectUI && showThinking && (
          <TurnThinking
            text={reasoning.text}
            tools={streamingTools}
            work={streamingWork}
            streaming
            waiting={!hasVisibleBody}
            preparing={preparing && !hasVisibleBody}
            reasoning={isReasoning}
            answering={Boolean(streamingText || streamingPlanText)}
            startedAt={reasoningStartedAt}
            turnStartedAt={turnStartedAt}
            durationMs={reasoning.durationSeconds * 1000}
            showSummary={showReasoningSummaries}
          />
        )}
        {!affectUI && hasReasoning && (
          <Reasoning
            data-slot="turn-reasoning"
            isStreaming={isReasoning}
            duration={reasoning.durationSeconds}
            startedAt={reasoningStartedAt}
            defaultOpen={false}
          >
            <ReasoningTrigger
              getThinkingMessage={
                showReasoningSummaries && reasoning.text
                  ? (live, duration, started) => (
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <span className="truncate">
                          {buildReasoningSummary(reasoning.text) ?? "Thought"}
                        </span>
                        {live ? (
                          <span className="shrink-0 text-muted-foreground/60">
                            {" · "}
                            <LiveThinkingTimer
                              completedSeconds={duration}
                              startedAt={started}
                            />
                          </span>
                        ) : typeof duration === "number" && duration > 0 ? (
                          <span className="shrink-0 text-muted-foreground/60 tabular-nums">
                            {" · "}
                            {formatDuration(duration * 1000)}
                          </span>
                        ) : null}
                      </span>
                    )
                  : undefined
              }
            />
            <ReasoningContent>{reasoning.text}</ReasoningContent>
          </Reasoning>
        )}

        {(streamingTools.length > 0 || streamingWork.length > 0) && (
          <TurnToolSequence
            key={turnStartedAt}
            sections={sections}
            response={{
              team,
              leadId,
              modelId,
              providerKind,
              concealCodeBlocks,
              workspaceRoot,
            }}
            streaming
            showToolDetails={showToolDetails}
            shellToolPartsExpanded={shellToolPartsExpanded}
            editToolPartsExpanded={editToolPartsExpanded}
            showGenericOutput={showGenericToolOutput}
            workspaceRoot={workspaceRoot}
          />
        )}

        {streamingImages.length > 0 && (
          <ChatImageGallery
            images={streamingImages}
            workspaceRoot={workspaceRoot}
            compact={compact}
            className="my-2"
          />
        )}

        {/* Streaming text / Plan / Activity */}
        {isPlanStreaming || streamingPlanText ? (
          <PlanImplementationCard
            content={streamingPlanText || streamingText}
            onOpenPlanModal={onOpenPlanModal}
            streaming
            workspaceRoot={workspaceRoot}
          />
        ) : hasVisibleBody || (affectUI && showThinking) ? (
          <>
            {streamingDiffs.length > 0 && (
              <ChatFileChanges
                diffs={streamingDiffs}
                workspaceRoot={workspaceRoot}
              />
            )}
            {streamingTasks.length > 0 && (
              <Queue className="not-prose mb-3" data-turn-tasks="">
                <QueueSection>
                  <QueueSectionTrigger>
                    <QueueSectionLabel
                      label={`${streamingTasks.filter((task) => task.completed).length} of ${streamingTasks.length} tasks completed`}
                      icon={<CheckIcon className="size-3.5" />}
                    />
                  </QueueSectionTrigger>
                  <QueueSectionContent>
                    <QueueList>
                      {streamingTasks.map((task, i) => (
                        <QueueItem key={i}>
                          <div className="flex items-center gap-2.5">
                            {task.completed ? (
                              <CheckIcon
                                className="size-3.5 shrink-0 text-success"
                                aria-hidden="true"
                              />
                            ) : (
                              <QueueItemIndicator />
                            )}
                            <QueueItemContent
                              completed={task.completed}
                              className="line-clamp-none wrap-anywhere"
                            >
                              <span className="sr-only">
                                {task.completed ? "Completed " : "Pending "}
                              </span>
                              {task.text}
                            </QueueItemContent>
                          </div>
                        </QueueItem>
                      ))}
                    </QueueList>
                  </QueueSectionContent>
                </QueueSection>
              </Queue>
            )}
            {/* Not `isAnimating`: the answer should land as text, not
                type itself out. The per-token fade made a finished reply feel
                slower than it was and fought with the shimmer above it. */}
            {remaining && (
              <AssistantResponse
                team={team}
                leadId={leadId}
                modelId={modelId}
                providerKind={providerKind}
                concealCodeBlocks={concealCodeBlocks}
                workspaceRoot={workspaceRoot}
                streaming
              >
                {remaining}
              </AssistantResponse>
            )}
          </>
        ) : (
          <AgentActivity
            state="breathing"
            label={waitingLabel(preparing, shimmerPhase, affectUI)}
            startedAt={turnStartedAt}
            className="turn-waiting"
          />
        )}

        {hasVisibleBody &&
          (!affectUI ||
            !showThinking ||
            streamingText ||
            streamingPlanText ||
            streamingTools.length > 0 ||
            !hasReasoning) && (
            <LiveWorkingBar
              preparing={preparing}
              isReasoning={isReasoning}
              turnStartedAt={turnStartedAt}
              toolCount={streamingTools.length}
              reasoningDurationSeconds={reasoning.durationSeconds}
            />
          )}
      </MessageContent>
    </Message>
  )
}

// [PERF] Memoized so unrelated parent re-renders (e.g. sidebar resize, theme
// toggle) don't redundantly re-render the streaming body. The props that
// actually change per token — streamingText, streamingTools, etc. — still
// trigger a re-render via shallow equality, which is exactly what we want.
export const StreamingMessage = memo(StreamingMessageInner)
