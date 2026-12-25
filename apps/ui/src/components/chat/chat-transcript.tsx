import { nonEmptyString } from "@betterc0de/schema/json-read"
import { asRecord } from "@betterc0de/schema"
import { cn } from "@/lib/utils"
import { hiddenTranscriptMessageIds } from "@/lib/chat-context"
import { parseCrossChatMessage } from "@/lib/cross-chat-message"
import {
  deriveProviderHandoffs,
  type ProviderHandoffEntry,
} from "@/lib/provider-handoff"
import { ProviderHandoffStatus } from "@/components/chat/provider-handoff-status"
import { OrchestratorTeamStatus } from "@/components/chat/orchestrator-team-status"
import { useLiveTeams } from "@/preview/live-orchestration"
import { teamAnchorId } from "@/lib/worker-chats"
import { ImportedThreadNote } from "@/components/chat/imported-thread-note"
import { AutomaticResumeNote } from "@/components/chat/automatic-resume-note"
import { runtimeFailurePresentation } from "@/lib/execution-diagnostics"
import { withActivityOutputBounds } from "@/lib/tool-full-output"
import {
  activityCorrelationFields,
  buildActivityTools,
  compareActivities,
  groupToolActivitiesByTurn,
  providerInstanceIdFromActivityPayload,
  providerKindFromActivityPayload,
  type ActivityTool,
} from "@betterc0de/schema/activity-tools"
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useId,
} from "react"
import { useStickToBottomContext } from "use-stick-to-bottom"
import { getModelInfo } from "@/lib/get-model-info"
import { logoNeedsDarkInvert } from "@/lib/logo-invert"
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation"
import { ChatMessageItem } from "@/components/chat/chat-message-item"
import { PlanImplementationCard } from "@/components/chat/plan-implementation-card"
import { StreamingMessage } from "@/components/chat/streaming-message"
import { ErrorBoundary } from "@/components/error-boundary"
import { ToolCallGroup } from "@/components/chat/tool-call-group"
import type { ToolCallData } from "./tool-call-item"
import "@/preview/live-chat.css"
import type { ReasoningSegment } from "@/lib/chat/types"
import { Button } from "@/components/ui/button"
import { ArrowRightIcon, CheckIcon, ShieldAlertIcon, XIcon } from "lucide-react"
import { EmptyStateHero } from "@/components/chat/empty-state-hero"
import { chatContentWidth } from "./chat-layout"
import {
  useChatStore,
  type ChatMessage,
  type ThreadActivity,
} from "@/lib/chat-store"
import { useSettingsStore } from "@/lib/settings-store"
import type { ConfirmAction } from "@/components/dialogs/confirm-action-dialog"
import type { UiProvider } from "@/lib/provider-types"
import {
  derivePendingApprovals,
  derivePendingPlanApprovals,
  type PendingApproval,
} from "@/lib/pending-approvals"
import {
  ALWAYS_ALLOW_DESTINATIONS,
  ApprovalRequestContext,
  alwaysAllowRules,
  buildAlwaysAllowUpdate,
  describeAlwaysAllowRules,
  submitApprovalDecision,
  useApprovalIsReadOnly,
} from "@/components/chat/approval-request-context"
import { PlanApprovalCard } from "@/components/chat/plan-approval-card"
import { isStructuredPlanMarkdown } from "@/lib/message-utils"
import { stripProposedPlanWrapper } from "@/lib/plan-content"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Textarea } from "@/components/ui/textarea"
import { formatProviderActivityLabel } from "@/lib/provider-label"
import type {
  SetPlanModalContent,
  SourceProposedPlanReference,
} from "@/lib/plan-modal"
import type { ChatSubmitPayload } from "@/hooks/use-chat-submit"
import {
  TRANSCRIPT_WINDOW_SIZE,
  growTranscriptWindow,
  revealWholeTranscript,
  transcriptWindowStart,
  windowTranscriptEntries,
  type TranscriptHistoryAnchor,
} from "@/components/chat/transcript-window"
import {
  TRANSCRIPT_ENTRY_ID_ATTRIBUTE,
  TranscriptHistoryControl,
} from "@/components/chat/transcript-history-control"
import { ChatFindBar } from "@/components/chat/chat-find-bar"
import { chatFindTargets, type ChatFindTarget } from "@/lib/chat-find"

const EMPTY_FIND_TARGETS: ReadonlyArray<ChatFindTarget> = []
const TIMELINE_KIND_ORDER = {
  "model-switch": 0,
  message: 1,
  "context-handoff": 2,
  "proposed-plan": 3,
} as const

function TranscriptScrollBridge({
  threadId,
  isVisible,
}: {
  threadId: string | null
  isVisible: boolean
}) {
  const { scrollRef, scrollToBottom, isAtBottom } = useStickToBottomContext()
  const savedScrollRef = useRef<{
    scrollTop: number
    wasAtBottom: boolean
  } | null>(null)
  const prevVisibleRef = useRef(isVisible)
  const prevThreadIdRef = useRef(threadId)

  useLayoutEffect(() => {
    const scrollEl = scrollRef.current
    if (prevThreadIdRef.current !== threadId) {
      prevThreadIdRef.current = threadId
      savedScrollRef.current = null
      if (isVisible) {
        void scrollToBottom("instant")
      }
      prevVisibleRef.current = isVisible
      return
    }
    if (prevVisibleRef.current && !isVisible) {
      if (scrollEl) {
        savedScrollRef.current = {
          scrollTop: scrollEl.scrollTop,
          wasAtBottom: isAtBottom,
        }
      }
    } else if (!prevVisibleRef.current && isVisible) {
      const saved = savedScrollRef.current
      if (!saved || saved.wasAtBottom) {
        void scrollToBottom("instant")
      } else if (scrollEl) {
        scrollEl.scrollTop = saved.scrollTop
      }
    }
    prevVisibleRef.current = isVisible
  }, [threadId, isVisible, scrollRef, scrollToBottom, isAtBottom])

  return null
}
import { turnDurationMs } from "@/lib/turn-duration"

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

/**
 * Scrollable chat transcript: loops over persisted messages via
 * {@link ChatMessageItem}, then optionally appends {@link StreamingMessage}
 * for the in-flight assistant turn.
 *
 * The outer `<Conversation>` primitive handles auto-scroll / keep-bottom
 * behavior; this component just owns the content + layout width
 * constraint (900 px in Simple UI mode, wider otherwise).
 *
 * Rendered in single-conversation mode; the swarm-grid view swaps in a
 * different component at the parent level.
 */
export function ChatTranscript({
  messages,
  activities,
  isStreaming,
  minimalChat,
  activeThreadId,
  activeProjectPath,
  handleSubmit: submitNow,
  setConfirmAction,
  setPlanModalContent,
  streamingText,
  streamingPlanText,
  streamingTools,
  streamingDiffs,
  streamingTasks,
  reasoningText,
  reasoningSegments,
  reasoningStartedAt,
  turnStartedAt,
  isReasoning,
  isPlanStreaming,
  chatMode,
  shimmerPhase,
  selectedProvider,
  appMode = "agent",
  isVisible = true,
}: {
  messages: ChatMessage[]
  activities: ThreadActivity[]
  isStreaming: boolean
  minimalChat: boolean
  activeThreadId: string | null
  activeProjectPath?: string | null
  handleSubmit: (args: ChatSubmitPayload) => void
  setConfirmAction: (a: ConfirmAction) => void
  setPlanModalContent: SetPlanModalContent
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
  selectedProvider: UiProvider | undefined
  appMode?: "agent" | "editor" | "design"
  /** False when kept warm in the column's hidden keep-alive pool. */
  isVisible?: boolean
}) {
  // A settled message keeps the callbacks of its last render, so they must
  // reach the submit handler that knows the current providers.
  const submitRef = useRef(submitNow)
  useLayoutEffect(() => {
    submitRef.current = submitNow
  })
  const handleSubmit = useCallback(
    (payload: ChatSubmitPayload) => submitRef.current(payload),
    []
  )
  const editorCompact = false
  const showMessageTimestamps = useSettingsStore(
    (state) => state.showMessageTimestamps
  )
  const showThinkingBlocks = useSettingsStore(
    (state) => state.showThinkingBlocks
  )
  const showReasoningSummaries = useSettingsStore(
    (state) => state.showReasoningSummaries
  )
  const showToolDetails = useSettingsStore((state) => state.showToolDetails)
  const showSessionProgressBar = useSettingsStore(
    (state) => state.showSessionProgressBar
  )
  const shellToolPartsExpanded = useSettingsStore(
    (state) => state.shellToolPartsExpanded
  )
  const editToolPartsExpanded = useSettingsStore(
    (state) => state.editToolPartsExpanded
  )
  const showChatScrollbar = useSettingsStore((state) => state.showChatScrollbar)
  const showGenericToolOutput = useSettingsStore(
    (state) => state.showGenericToolOutput
  )
  const concealCodeBlocks = useSettingsStore((state) => state.concealCodeBlocks)
  const hasProviderOutput = Boolean(
    streamingText ||
    streamingPlanText ||
    reasoningText ||
    reasoningSegments?.length ||
    streamingTools.length
  )
  const pendingApprovals = useMemo(
    () => derivePendingApprovals(activities),
    [activities]
  )
  const pendingPlanApprovals = useMemo(
    () => derivePendingPlanApprovals(activities),
    [activities]
  )
  // Provider work events can arrive long before there is an answer to own
  // them. Read only the live turn identity here, never a hidden tab's stream.
  const activeTurnId = useChatStore((state) =>
    isVisible && isStreaming && activeThreadId
      ? state.streamingByThread[activeThreadId]?.activeTurnId
      : undefined
  )
  const streamingModelId = useChatStore((state) =>
    isVisible && isStreaming && activeThreadId
      ? state.streamingByThread[activeThreadId]?.streamingModelId
      : undefined
  )
  const streamingProviderKind = useChatStore((state) =>
    isVisible && isStreaming && activeThreadId
      ? state.streamingByThread[activeThreadId]?.streamingProviderKind
      : undefined
  )
  const toolLookup = useMemo(() => createTranscriptToolLookup(), [])
  const { timeline, activeTools, activeWork } = useMemo(
    () =>
      deriveTranscript(
        messages,
        activities,
        {
          activeTurnId,
          showSessionProgressBar,
          isStreaming,
          hasProviderOutput,
          pendingPlanApprovals,
        },
        toolLookup
      ),
    [
      toolLookup,
      activeTurnId,
      messages,
      activities,
      showSessionProgressBar,
      isStreaming,
      hasProviderOutput,
      pendingPlanApprovals,
    ]
  )
  const liveTools = useMemo(
    () => mergeLiveTools(streamingTools, activeTools),
    [streamingTools, activeTools]
  )
  const isCompactingPreviousContext = timeline.some(
    (entry) => entry.kind === "context-handoff" && entry.status === "compacting"
  )
  const activeThreadSession = useChatStore((state) =>
    activeThreadId
      ? state.threads.find((thread) => thread.id === activeThreadId)?.session
      : null
  )
  // Messages from before this time came from another CLI's session.
  const importedAt = useChatStore((state) =>
    activeThreadId
      ? (state.threads.find((thread) => thread.id === activeThreadId)
          ?.importedFrom?.importedAt ?? null)
      : null
  )
  const hasOlderOnServer = useChatStore((state) =>
    activeThreadId
      ? state.olderMessagesCursorByThread[activeThreadId] !== undefined
      : false
  )
  const loadingOlder = useChatStore((state) =>
    activeThreadId
      ? state.olderMessagesLoadingByThread[activeThreadId] === true
      : false
  )
  // Avoid flashing EmptyStateHero while an existing persisted thread with
  // stored messages is finishing its initial atomic hydration.
  const isHydratingExistingThread = useChatStore((state) => {
    if (!activeThreadId || state.messagesLoadedByThread[activeThreadId]) {
      return false
    }
    const thread = state.threads.find(
      (candidate) => candidate.id === activeThreadId
    )
    return (thread?.messageCount ?? 0) > 0
  })
  const transcriptId = useId()

  // Mounted window: the newest TRANSCRIPT_WINDOW_SIZE entries until the user
  // asks for more. The anchor belongs to one thread, so switching threads
  // falls back to the tail window.
  const [historyAnchor, setHistoryAnchor] =
    useState<TranscriptHistoryAnchor | null>(null)
  const windowStart = transcriptWindowStart(
    timeline,
    historyAnchor,
    activeThreadId
  )
  const windowedTimeline = useMemo(
    () =>
      windowTranscriptEntries(
        timeline,
        windowStart === undefined ? {} : { startIndex: windowStart }
      ),
    [timeline, windowStart]
  )
  // Keep the team beside the request that launched it in long-running chats.
  // Subscribe only to its anchor, never to per-worker status changes.
  const teamMessageId = useLiveTeams((state) =>
    isVisible && activeThreadId
      ? teamAnchorId(state.teams.get(activeThreadId)?.session)
      : undefined
  )
  const teamPanel = isVisible && activeThreadId && (
    <OrchestratorTeamStatus threadId={activeThreadId} />
  )
  const teamInWindow =
    teamMessageId &&
    windowedTimeline.visible.some(
      (entry) =>
        entry.kind === "message" &&
        !entry.msg.automatic &&
        entry.msg.id === teamMessageId
    )
  const firstMountedMessageId =
    windowedTimeline.visible.find((entry) => entry.kind === "message")?.id ??
    null

  const showEarlier = useCallback(() => {
    const start = windowedTimeline.startIndex
    const anchor = growTranscriptWindow(timeline, start, activeThreadId)
    if (anchor) setHistoryAnchor(anchor)
    // The window now reaches the first loaded entry: read the next older
    // page. The anchor above already makes room for it.
    const reachesFirstLoaded = start - TRANSCRIPT_WINDOW_SIZE <= 0
    if (reachesFirstLoaded && hasOlderOnServer && activeThreadId) {
      void useChatStore.getState().loadOlderThreadMessages(activeThreadId)
    }
  }, [activeThreadId, hasOlderOnServer, timeline, windowedTimeline.startIndex])

  const revealAll = useCallback(() => {
    const anchor = revealWholeTranscript(timeline, activeThreadId)
    if (anchor) setHistoryAnchor(anchor)
    if (hasOlderOnServer && activeThreadId) {
      // Only the rows: diffs and attachments load when they are shown.
      void useChatStore
        .getState()
        .ensureFullThreadMessages(activeThreadId, { payloads: false })
    }
  }, [activeThreadId, hasOlderOnServer, timeline])

  // The scroll command listener is registered once per thread; it reads the
  // current window through this ref.
  const historyRef = useRef({
    canShowEarlier: false,
    showEarlier,
    revealAll,
  })
  useEffect(() => {
    historyRef.current = {
      canShowEarlier: windowedTimeline.hiddenBefore > 0 || hasOlderOnServer,
      showEarlier,
      revealAll,
    }
  })
  // Find in chat (Ctrl/Cmd+F) searches every loaded entry, not just the
  // mounted window, and asks to mount the entry it goes to. A page loaded
  // for a match may not be in the timeline yet, so the request waits for it.
  // Indexing is deferred until the find bar is open so ordinary message and
  // streaming updates do not scan the entire timeline on every change.
  const [findOpen, setFindOpen] = useState(false)
  const findTargets = useMemo(
    () => (findOpen ? chatFindTargets(timeline) : EMPTY_FIND_TARGETS),
    [findOpen, timeline]
  )
  const [findReveal, setFindReveal] = useState<string | null>(null)
  useEffect(() => {
    if (!findReveal) return
    const index = timeline.findIndex((entry) => entry.id === findReveal)
    if (index < 0) return
    setFindReveal(null)
    // One entry of context above it; one already mounted stays as it is.
    if (index < windowedTimeline.startIndex) {
      setHistoryAnchor({
        threadId: activeThreadId,
        entryId: findReveal,
        extra: 1,
      })
    }
  }, [activeThreadId, findReveal, timeline, windowedTimeline.startIndex])

  // A scroll command that first had to mount (or load) older entries.
  const pendingScrollRef = useRef<
    { kind: "first" } | { kind: "before"; entryId: string } | null
  >(null)

  useEffect(() => {
    if (!isVisible) return
    const handler = (event: Event) => {
      const detail = (
        event as CustomEvent<{ target?: string; threadId?: string | null }>
      ).detail
      const owner =
        detail?.threadId === undefined
          ? useChatStore.getState().activeThreadId
          : detail.threadId
      if (owner !== activeThreadId) return
      const scope = document.getElementById(transcriptId)
      if (!scope) return
      const target = detail?.target
      const history = historyRef.current
      if (history.canShowEarlier && target === "first") {
        pendingScrollRef.current = { kind: "first" }
        history.revealAll()
        return
      }
      if (history.canShowEarlier && target === "previous") {
        const nodes = chatMessageNodes(scope)
        const first = nodes[0]
        const firstId = first?.getAttribute(TRANSCRIPT_ENTRY_ID_ATTRIBUTE)
        if (first && firstId && nearestVisibleChatMessageIndex(nodes) === 0) {
          pendingScrollRef.current = { kind: "before", entryId: firstId }
          history.showEarlier()
          return
        }
      }
      scrollChatMessageTarget(scope, target)
    }
    window.addEventListener("betterc0de:chat-scroll-message", handler)
    return () =>
      window.removeEventListener("betterc0de:chat-scroll-message", handler)
  }, [activeThreadId, isVisible, transcriptId])

  // Finish a pending scroll command once the entries it needs are mounted.
  useEffect(() => {
    const pending = pendingScrollRef.current
    if (!pending || loadingOlder) return
    if (
      pending.kind === "first" &&
      (windowedTimeline.startIndex > 0 || hasOlderOnServer)
    ) {
      return
    }
    pendingScrollRef.current = null
    const scope = document.getElementById(transcriptId)
    if (!scope) return
    if (pending.kind === "first") {
      scrollChatMessageTarget(scope, "first")
      return
    }
    const nodes = chatMessageNodes(scope)
    const index = nodes.findIndex(
      (node) =>
        node.getAttribute(TRANSCRIPT_ENTRY_ID_ATTRIBUTE) === pending.entryId
    )
    nodes[Math.max(0, index - 1)]?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    })
  }, [
    hasOlderOnServer,
    loadingOlder,
    transcriptId,
    windowedTimeline.startIndex,
  ])
  const isEmptyThread =
    timeline.length === 0 &&
    !isStreaming &&
    !isHydratingExistingThread &&
    pendingApprovals.length === 0 &&
    pendingPlanApprovals.length === 0

  return (
    <Conversation
      id={transcriptId}
      initial="instant"
      resize="instant"
      data-betterc0de-chat-find-scope={isVisible ? "true" : undefined}
      data-betterc0de-chat-find-thread={
        isVisible ? (activeThreadId ?? "") : undefined
      }
      className={cn(
        "min-h-0 flex-1",
        showChatScrollbar ? "chat-scrollbar-visible" : "chat-scrollbar-hidden"
      )}
    >
      <TranscriptScrollBridge threadId={activeThreadId} isVisible={isVisible} />
      <ConversationContent
        scrollClassName={cn(
          "chat-scroll-viewport",
          isEmptyThread && "flex flex-col [scrollbar-gutter:auto]!"
        )}
        data-betterc0de-chat-transcript-content="true"
        data-live-transcript={isEmptyThread ? undefined : ""}
        className={cn(
          "chat-prose mx-auto",
          editorCompact
            ? "chat-prose--editor max-w-none gap-3 px-2.5 py-3"
            : cn(
                "gap-4 px-4 py-4",
                minimalChat && "chat-prose--compact",
                chatContentWidth(minimalChat)
              ),
          // Fill the scroll parent's flex column; short panes still scroll.
          isEmptyThread && "min-h-full w-full flex-1"
        )}
      >
        {!teamInWindow && teamPanel}
        {isEmptyThread ? (
          <EmptyStateHero variant={appMode} threadId={activeThreadId} />
        ) : isHydratingExistingThread && timeline.length === 0 ? null : (
          <>
            {/* Only at the true start of the chat, above its first message. */}
            {activeThreadId &&
            !hasOlderOnServer &&
            windowedTimeline.hiddenBefore === 0 ? (
              <ImportedThreadNote threadId={activeThreadId} />
            ) : null}
            <TranscriptHistoryControl
              hiddenCount={windowedTimeline.hiddenBefore}
              hasOlderOnServer={hasOlderOnServer}
              loading={loadingOlder}
              firstEntryId={firstMountedMessageId}
              onShowEarlier={showEarlier}
            />
            {windowedTimeline.visible.map((entry) =>
              entry.kind === "message" && entry.msg.automatic ? (
                // A message BetterC0de sent by itself to resume the chat.
                <div
                  key={entry.id}
                  data-betterc0de-chat-message="true"
                  data-chat-message-role={entry.msg.role}
                  data-chat-message-index={entry.idx}
                  data-transcript-entry-id={entry.id}
                  // Find in chat counts its text; the note is marked whole.
                  data-chat-find-entry={entry.id}
                >
                  <AutomaticResumeNote message={entry.msg} />
                </div>
              ) : entry.kind === "message" ? (
                <Fragment key={entry.id}>
                  <div
                    data-betterc0de-chat-message="true"
                    data-chat-message-role={entry.msg.role}
                    data-chat-message-index={entry.idx}
                    data-transcript-entry-id={entry.id}
                    data-chat-find-entry={entry.id}
                  >
                    <ErrorBoundary label={`Message ${entry.msg.id}`}>
                      <ChatMessageItem
                        msg={entry.msg}
                        idx={entry.idx}
                        messages={messages}
                        isLastMessage={entry.idx === messages.length - 1}
                        imported={
                          importedAt !== null &&
                          entry.msg.createdAt <= importedAt
                        }
                        turnDuration={
                          entry.msg.role === "assistant"
                            ? turnDurationMs(messages, entry.idx)
                            : null
                        }
                        activeThreadId={activeThreadId}
                        providerSkills={selectedProvider?.skills}
                        providerInstanceId={
                          activeThreadSession?.providerInstanceId ??
                          selectedProvider?.providerInstanceId ??
                          null
                        }
                        workspaceRoot={activeProjectPath}
                        activityTools={entry.tools}
                        activityWork={entry.work}
                        hidePlanCard={entry.hidePlanCard}
                        compact={editorCompact}
                        showTimestamp={showMessageTimestamps}
                        showThinking={showThinkingBlocks}
                        showReasoningSummaries={showReasoningSummaries}
                        showToolDetails={showToolDetails}
                        shellToolPartsExpanded={shellToolPartsExpanded}
                        editToolPartsExpanded={editToolPartsExpanded}
                        showGenericToolOutput={showGenericToolOutput}
                        concealCodeBlocks={concealCodeBlocks}
                        onRetry={(content) =>
                          handleSubmit({ text: content, files: [] })
                        }
                        onResend={handleSubmit}
                        onOpenConfirm={setConfirmAction}
                        onOpenPlanModal={setPlanModalContent}
                      />
                    </ErrorBoundary>
                  </div>
                  {teamInWindow && entry.msg.id === teamMessageId && teamPanel}
                </Fragment>
              ) : entry.kind === "context-handoff" ? (
                <ProviderHandoffStatus
                  key={entry.id}
                  entry={entry}
                  workspaceRoot={activeProjectPath}
                />
              ) : entry.kind === "model-switch" ? (
                <ModelSwitchNotice
                  key={entry.id}
                  from={entry.from}
                  to={entry.to}
                />
              ) : (
                <ErrorBoundary
                  key={entry.id}
                  label={`Proposed plan ${entry.id}`}
                >
                  {(entry.tools.length > 0 || entry.work.length > 0) && (
                    <ToolCallGroup
                      tools={entry.tools}
                      work={entry.work}
                      workspaceRoot={activeProjectPath}
                      showToolDetails={showToolDetails}
                      showGenericOutput={showGenericToolOutput}
                      shellToolPartsExpanded={shellToolPartsExpanded}
                      editToolPartsExpanded={editToolPartsExpanded}
                      treeKey={`${activeThreadId ?? "thread"}:${entry.id}`}
                    />
                  )}
                  {/* While the approval is open, PlanApprovalCard in the
                      pending slot owns this plan — it's the only card with
                      approve/feedback. The tool group above stays either way,
                      so it doesn't flicker across the decision. */}
                  {!entry.awaitingApproval && (
                    // Find in chat outlines the collapsed card as a whole.
                    <div
                      data-chat-find-entry={entry.id}
                      data-chat-find-frame="child"
                    >
                      <PlanImplementationCard
                        content={entry.content}
                        sourceProposedPlan={entry.sourceProposedPlan}
                        implemented={entry.implemented}
                        implementedAt={entry.implementedAt}
                        implementationThreadId={entry.implementationThreadId}
                        onOpenPlanModal={setPlanModalContent}
                        workspaceRoot={activeProjectPath}
                      />
                    </div>
                  )}
                </ErrorBoundary>
              )
            )}
            {isStreaming && !isCompactingPreviousContext && (
              <ErrorBoundary label="Streaming message">
                <StreamingMessage
                  key={activeThreadId}
                  leadId={activeThreadId}
                  modelId={streamingModelId}
                  providerKind={streamingProviderKind}
                  preparing={!activeTurnId && !streamingProviderKind}
                  streamingText={streamingText}
                  streamingPlanText={streamingPlanText}
                  streamingTools={liveTools}
                  streamingWork={activeWork}
                  streamingDiffs={streamingDiffs}
                  streamingTasks={streamingTasks}
                  reasoningText={reasoningText}
                  reasoningSegments={reasoningSegments}
                  reasoningStartedAt={reasoningStartedAt}
                  turnStartedAt={turnStartedAt}
                  isReasoning={isReasoning}
                  isPlanStreaming={isPlanStreaming}
                  chatMode={chatMode}
                  shimmerPhase={shimmerPhase}
                  onOpenPlanModal={setPlanModalContent}
                  workspaceRoot={activeProjectPath}
                  compact={editorCompact}
                  showThinking={showThinkingBlocks}
                  showReasoningSummaries={showReasoningSummaries}
                  showToolDetails={showToolDetails}
                  shellToolPartsExpanded={shellToolPartsExpanded}
                  editToolPartsExpanded={editToolPartsExpanded}
                  showGenericToolOutput={showGenericToolOutput}
                  concealCodeBlocks={concealCodeBlocks}
                />
              </ErrorBoundary>
            )}
            {(pendingApprovals.length > 0 || pendingPlanApprovals.length > 0) &&
            activeThreadId ? (
              <div className="flex flex-col gap-2">
                {pendingPlanApprovals.map((planApproval) => (
                  <PlanApprovalCard
                    key={planApproval.requestId}
                    threadId={activeThreadId}
                    planApproval={planApproval}
                    onReviewFullPlan={(planMarkdown) =>
                      setPlanModalContent(planMarkdown)
                    }
                  />
                ))}
                {pendingApprovals.map((approval) => (
                  <PendingApprovalRow
                    key={approval.requestId}
                    threadId={activeThreadId}
                    approval={approval}
                  />
                ))}
              </div>
            ) : null}
          </>
        )}
      </ConversationContent>
      {isVisible && <ConversationScrollButton />}
      {isVisible && (
        <ChatFindBar
          scopeId={transcriptId}
          threadId={activeThreadId}
          targets={findTargets}
          revealEntry={setFindReveal}
          onOpenChange={setFindOpen}
        />
      )}
    </Conversation>
  )
}

function scrollChatMessageTarget(
  scope: HTMLElement,
  target: string | undefined
): void {
  if (isChatTranscriptStepScrollTarget(target)) {
    scrollChatTranscriptBy(scope, target)
    return
  }

  const nodes = chatMessageNodes(scope)
  if (nodes.length === 0) return

  const targetNode = resolveChatMessageScrollNode(nodes, target)
  targetNode?.scrollIntoView({ behavior: "smooth", block: "center" })
}

/** Mounted message rows, oldest first. */
function chatMessageNodes(scope: HTMLElement): HTMLElement[] {
  return Array.from(
    scope.querySelectorAll<HTMLElement>("[data-betterc0de-chat-message]")
  )
}

function resolveChatMessageScrollNode(
  nodes: readonly HTMLElement[],
  target: string | undefined
): HTMLElement | null {
  if (target === "first") return nodes[0] ?? null
  if (target === "last") return nodes.at(-1) ?? null
  if (target === "last-user") {
    return (
      [...nodes]
        .reverse()
        .find((node) => node.dataset.chatMessageRole === "user") ?? null
    )
  }

  const currentIndex = nearestVisibleChatMessageIndex(nodes)
  if (target === "next") {
    return nodes[Math.min(currentIndex + 1, nodes.length - 1)] ?? null
  }
  if (target === "previous") {
    return nodes[Math.max(currentIndex - 1, 0)] ?? null
  }
  return null
}

type ChatTranscriptStepScrollTarget =
  | "page-up"
  | "page-down"
  | "half-page-up"
  | "half-page-down"
  | "line-up"
  | "line-down"

function isChatTranscriptStepScrollTarget(
  target: string | undefined
): target is ChatTranscriptStepScrollTarget {
  return (
    target === "page-up" ||
    target === "page-down" ||
    target === "half-page-up" ||
    target === "half-page-down" ||
    target === "line-up" ||
    target === "line-down"
  )
}

function scrollChatTranscriptBy(
  scope: HTMLElement,
  target: ChatTranscriptStepScrollTarget
): void {
  const container = findChatTranscriptScrollContainer(scope)
  const direction = target.endsWith("up") ? -1 : 1
  const viewportHeight =
    container?.clientHeight || window.innerHeight || document.body.clientHeight
  const amount = target.startsWith("page")
    ? Math.max(320, viewportHeight * 0.82)
    : target.startsWith("half-page")
      ? Math.max(160, viewportHeight * 0.41)
      : 56
  const top = direction * amount

  if (container) {
    container.scrollBy({ top, behavior: "smooth" })
  }
}

function findChatTranscriptScrollContainer(
  scope: HTMLElement
): HTMLElement | null {
  const content = scope.querySelector<HTMLElement>(
    "[data-betterc0de-chat-transcript-content]"
  )
  let node = content?.parentElement ?? null
  while (node && scope.contains(node)) {
    if (node.scrollHeight > node.clientHeight) return node
    node = node.parentElement
  }
  return scope.scrollHeight > scope.clientHeight ? scope : null
}

function nearestVisibleChatMessageIndex(nodes: readonly HTMLElement[]): number {
  const viewportCenter = window.innerHeight / 2
  let bestIndex = 0
  let bestDistance = Number.POSITIVE_INFINITY
  nodes.forEach((node, index) => {
    const rect = node.getBoundingClientRect()
    const center = rect.top + rect.height / 2
    const distance = Math.abs(center - viewportCenter)
    if (distance < bestDistance) {
      bestDistance = distance
      bestIndex = index
    }
  })
  return bestIndex
}

// Re-export for existing importers/tests; the implementation lives in the
// shared lib so the attention system uses the same pairing rules.
export { derivePendingApprovals, type PendingApproval }

export type ActivityWorkEntry = {
  id: string
  label: string
  detail?: string
  providerKind?: string
  providerInstanceId?: string
  providerLabel?: string
  kind: string
  tone: "thinking" | "tool" | "info" | "approval" | "error"
  createdAt: string
  sessionId?: string
  taskId?: string
  parentTaskId?: string
  agentId?: string
  parentAgentId?: string
  parentToolId?: string
}

type TranscriptTimelineEntry =
  | ProviderHandoffEntry
  | {
      kind: "message"
      id: string
      createdAt: string
      msg: ChatMessage
      idx: number
      /** The plan card is already rendered by a `proposed-plan` entry. */
      hidePlanCard: boolean
      tools: ActivityTool[]
      work: ActivityWorkEntry[]
    }
  | {
      kind: "proposed-plan"
      id: string
      createdAt: string
      turnId?: string | null
      content: string
      /** A `plan_approval` request for this plan is still open. */
      awaitingApproval: boolean
      sourceProposedPlan: SourceProposedPlanReference
      implemented: boolean
      implementedAt?: string | null
      implementationThreadId?: string | null
      tools: ActivityTool[]
      work: ActivityWorkEntry[]
    }
  | {
      kind: "model-switch"
      id: string
      createdAt: string
      from: string
      to: string
    }

interface TranscriptOptions {
  showSessionProgressBar?: boolean
  isStreaming?: boolean
  hasProviderOutput?: boolean
  activeTurnId?: string | null
  /** Precomputed `derivePendingPlanApprovals(activities)`, when the caller has it. */
  pendingPlanApprovals?: ReturnType<typeof derivePendingPlanApprovals>
}

export function deriveTranscriptTimeline(
  messages: ChatMessage[],
  activities: ThreadActivity[],
  options: TranscriptOptions = {}
) {
  return deriveTranscript(messages, activities, options).timeline
}

/**
 * Replay a turn's tool events only when a loaded row or the live reply needs
 * them. Store upserts replace individual activity objects, so checking every
 * reference in order also catches corrections in the middle of a turn.
 * Each transcript keeps just the turns requested in its last pass.
 */
export function createTranscriptToolLookup() {
  type Turn = { events: ThreadActivity[]; tools: ActivityTool[] }
  let previous = new Map<string, Turn>()
  return (activities: ThreadActivity[]) => {
    const groups = groupToolActivitiesByTurn(activities)
    const prior = previous
    const current = new Map<string, Turn>()
    previous = current
    return (turnId: string) => {
      const events = groups.get(turnId)
      if (!events) return undefined
      const found = current.get(turnId)
      if (found) return found.tools
      const cached = prior.get(turnId)
      const turn =
        cached &&
        cached.events.length === events.length &&
        events.every((event, index) => event === cached.events[index])
          ? cached
          : {
              events,
              tools: withActivityOutputBounds(
                buildActivityTools(events),
                events
              ),
            }
      current.set(turnId, turn)
      return turn.tools
    }
  }
}

/** Reuse the turn maps built for history. A task may have no text yet. */
export function deriveTranscript(
  messages: ChatMessage[],
  activities: ThreadActivity[],
  options: TranscriptOptions,
  toolLookup = createTranscriptToolLookup()
) {
  const toolsForTurn = toolLookup(activities)
  const workByTurn = groupWorkActivitiesByTurn(activities, options)
  const implementedPlans = new Map<
    string,
    { implementedAt?: string | null; implementationThreadId?: string | null }
  >()
  for (const activity of activities) {
    if (activity.kind !== "turn.proposed.implemented") continue
    const payload = asRecord(activity.payload)
    const source = sourceProposedPlanFromPayload(payload)
    if (!source) continue
    implementedPlans.set(sourceProposedPlanKey(source), {
      implementedAt:
        nonEmptyString(payload.implementedAt) ??
        nonEmptyString(payload.implemented_at),
      implementationThreadId:
        nonEmptyString(payload.implementationThreadId) ??
        nonEmptyString(payload.implementation_thread_id),
    })
  }
  // Plans whose approval request is still open. Derived here rather than
  // passed in so this function stays pure over (messages, activities).
  const pendingApprovalTurnIds = new Set<string>()
  const pendingApprovalFingerprints = new Set<string>()
  for (const approval of options.pendingPlanApprovals ??
    derivePendingPlanApprovals(activities)) {
    if (approval.turnId) pendingApprovalTurnIds.add(approval.turnId)
    const fingerprint = planFingerprint(approval.planMarkdown)
    if (fingerprint) pendingApprovalFingerprints.add(fingerprint)
  }
  const proposedPlanEntries: TranscriptTimelineEntry[] = activities
    .filter((activity) => activity.kind === "turn.proposed.completed")
    .map((activity) => {
      const payload = asRecord(activity.payload)
      const content =
        nonEmptyString(payload.planMarkdown) ??
        nonEmptyString(payload.plan_markdown) ??
        nonEmptyString(payload.detail) ??
        ""
      const turnId = activity.turnId
      const sourceProposedPlan = {
        threadId: activity.threadId,
        planId:
          nonEmptyString(payload.planId) ??
          nonEmptyString(payload.plan_id) ??
          activity.id,
      }
      const implementation = implementedPlans.get(
        sourceProposedPlanKey(sourceProposedPlan)
      )
      return {
        kind: "proposed-plan",
        id: activity.id,
        createdAt: activity.createdAt,
        turnId,
        content,
        awaitingApproval:
          (turnId ? pendingApprovalTurnIds.has(turnId) : false) ||
          pendingApprovalFingerprints.has(planFingerprint(content)),
        sourceProposedPlan,
        implemented: Boolean(implementation),
        implementedAt: implementation?.implementedAt ?? null,
        implementationThreadId: implementation?.implementationThreadId ?? null,
        tools: turnId ? (toolsForTurn(turnId) ?? []) : [],
        work: turnId ? (workByTurn.get(turnId) ?? []) : [],
      } satisfies TranscriptTimelineEntry
    })
    .filter((entry) => entry.content.trim())

  // Index the plans that already have a card, so a plan-only assistant message
  // in the same turn doesn't render a second one. ExitPlanMode raises the
  // activity, and the model's preamble makes the streamed plan text finalize
  // into a message at the approval boundary — same plan, two ingestion paths.
  const proposedPlanTurnIds = new Set<string>()
  const proposedPlanFingerprints = new Set<string>()
  for (const entry of proposedPlanEntries) {
    if (entry.kind !== "proposed-plan") continue
    if (entry.turnId) proposedPlanTurnIds.add(entry.turnId)
    const fingerprint = planFingerprint(entry.content)
    if (fingerprint) proposedPlanFingerprints.add(fingerprint)
  }

  const hiddenMessageIds = hiddenTranscriptMessageIds(messages)
  const messageEntries: TranscriptTimelineEntry[] = messages.map((msg, idx) => {
    // Fail open: the model writes the plan twice (streamed, then as the
    // ExitPlanMode argument), so byte equality isn't guaranteed. A duplicate
    // card beats a vanished plan.
    const hidePlanCard =
      msg.role === "assistant" &&
      isStructuredPlanMarkdown(msg.content) &&
      ((msg.turnId ? proposedPlanTurnIds.has(msg.turnId) : false) ||
        proposedPlanFingerprints.has(planFingerprint(msg.content)))
    return {
      kind: "message",
      id: msg.id,
      createdAt: msg.createdAt,
      msg,
      idx,
      hidePlanCard,
      // A suppressed plan message surrenders the turn's tool group to the
      // proposed-plan entry, which sorts first (the ExitPlanMode activity
      // predates the message finalized at the approval boundary).
      tools:
        msg.role === "assistant" && msg.turnId && !hidePlanCard
          ? (toolsForTurn(msg.turnId) ?? [])
          : [],
      work:
        msg.role === "assistant" && msg.turnId && !hidePlanCard
          ? (workByTurn.get(msg.turnId) ?? [])
          : [],
    }
  })
  const visibleMessageEntries = messageEntries.filter(
    (entry) => !hiddenMessageIds.has(entry.id)
  )
  const modelSwitchEntries: TranscriptTimelineEntry[] = activities.flatMap(
    (activity) => {
      if (activity.kind !== "session.model.switched") return []
      const payload = asRecord(activity.payload)
      const from =
        nonEmptyString(payload.fromModelId) ??
        nonEmptyString(payload.from_model_id)
      const to =
        nonEmptyString(payload.toModelId) ?? nonEmptyString(payload.to_model_id)
      if (!from || !to || from === to) return []
      return [
        {
          kind: "model-switch",
          id: activity.id,
          createdAt: activity.createdAt,
          from,
          to,
        },
      ]
    }
  )

  const timeline = [
    ...visibleMessageEntries,
    ...deriveProviderHandoffs(
      messages,
      activities,
      options.isStreaming === true,
      options.hasProviderOutput === true
    ),
    ...proposedPlanEntries,
    ...modelSwitchEntries,
  ].sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
    if (a.kind === "message" && b.kind === "message") return a.idx - b.idx
    if (a.kind !== b.kind) {
      return TIMELINE_KIND_ORDER[a.kind] - TIMELINE_KIND_ORDER[b.kind]
    }
    if (a.id !== b.id) return a.id < b.id ? -1 : 1
    return 0
  })
  const turn = options.isStreaming && options.activeTurnId
  // A plan or a message finalized at an approval boundary already presents
  // this turn's work. Don't show those entries a second time below it.
  const showLiveWork =
    turn &&
    !timeline.some(
      (entry) =>
        (entry.kind === "proposed-plan" && entry.turnId === turn) ||
        (entry.kind === "message" &&
          entry.msg.role === "assistant" &&
          entry.msg.turnId === turn)
    )
  return {
    timeline: placeModelSwitchesAtTurnBoundaries(timeline),
    activeTools: showLiveWork ? toolsForTurn(turn) : undefined,
    activeWork: showLiveWork ? workByTurn.get(turn) : undefined,
  }
}

/** The live stream handles cumulative chunks. The journal also has steps
 * omitted by the stream (reconnects, repeated reads) and links to bounded
 * results. Match by tool id so output never appears under a different call. */
export function mergeLiveTools(
  stream: ToolCallData[],
  journal?: ToolCallData[]
): ToolCallData[] {
  if (!journal?.length) return stream
  if (!stream.length) return journal
  const remaining = new Map(stream.map((tool) => [tool.id, tool]))
  const merged = journal.map((record) => {
    const live = remaining.get(record.id)
    if (!live) return record
    remaining.delete(record.id)
    // The journal result is published before its corresponding runtime
    // frame. Keep the stream's position while that frame is in flight.
    if (record.completedAt && !live.completedAt) {
      return live.assistantTextOffset === undefined
        ? record
        : { ...record, assistantTextOffset: live.assistantTextOffset }
    }
    return { ...record, ...live }
  })
  return [...merged, ...remaining.values()]
}

/**
 * A switch shows only once a message goes to the new model: picking a model
 * records the switch, but the divider waits for the next user message and
 * then sits before it, never between a turn's status and its answer. Every
 * pick between two messages folds into one divider, from the model that
 * answered last to the one the message went to; picking back to the same
 * model shows none.
 */
function placeModelSwitchesAtTurnBoundaries(
  timeline: TranscriptTimelineEntry[]
): TranscriptTimelineEntry[] {
  type SwitchEntry = Extract<TranscriptTimelineEntry, { kind: "model-switch" }>
  type MessageEntry = Extract<TranscriptTimelineEntry, { kind: "message" }>
  const turns: {
    user: MessageEntry
    firstAnswer?: MessageEntry
    modelId?: string
  }[] = []
  for (const entry of timeline) {
    if (entry.kind !== "message" || entry.msg.compactedContext) continue
    if (entry.msg.role === "user") {
      // Cross-chat peer relays/replies carry sender metadata in their envelope
      // and must never count as a user model switch on this chat.
      if (parseCrossChatMessage(entry.msg.content)) continue
      turns.push({ user: entry, modelId: entry.msg.modelId })
    } else if (entry.msg.role === "assistant") {
      const turn = turns.at(-1)
      if (turn && !turn.firstAnswer) {
        turn.firstAnswer = entry
        turn.modelId ??= entry.msg.modelId
      }
    }
  }

  const beforeTurn = new Map<string, SwitchEntry[]>()
  for (const entry of timeline) {
    if (entry.kind !== "model-switch") continue
    // A delayed event can arrive after the optimistic user message. Only
    // attach it backwards when the message already names its target model.
    const current = turns.findLast(
      (turn) => turn.user.createdAt <= entry.createdAt
    )
    const target =
      current?.modelId === entry.to &&
      (!current.firstAnswer || entry.createdAt <= current.firstAnswer.createdAt)
        ? current
        : turns.find((turn) => turn.user.createdAt > entry.createdAt)
    // Not sent with yet: the divider waits for the message.
    if (!target) continue
    const switches = beforeTurn.get(target.user.id) ?? []
    if (
      !switches.some(
        (switchEntry) =>
          switchEntry.from === entry.from && switchEntry.to === entry.to
      )
    ) {
      switches.push(entry)
    }
    beforeTurn.set(target.user.id, switches)
  }

  const turnsById = new Map(turns.map((turn) => [turn.user.id, turn]))
  const result: TranscriptTimelineEntry[] = []
  let lastModelId: string | undefined
  for (const entry of timeline) {
    if (entry.kind === "model-switch") continue
    if (entry.kind === "message" && !entry.msg.compactedContext) {
      if (entry.msg.role === "user") {
        if (!parseCrossChatMessage(entry.msg.content)) {
          const switches = beforeTurn.get(entry.id) ?? []
          const from = lastModelId ?? switches[0]?.from
          const to = turnsById.get(entry.id)?.modelId ?? switches.at(-1)?.to
          if (from && to && from !== to) {
            const first = switches[0]
            result.push({
              kind: "model-switch",
              id: first?.id ?? `model-switch:${entry.id}`,
              createdAt: first?.createdAt ?? entry.createdAt,
              from,
              to,
            })
          }
          lastModelId = to ?? lastModelId
        }
      } else if (entry.msg.role === "assistant") {
        lastModelId = entry.msg.modelId ?? lastModelId
      }
    }
    result.push(entry)
  }
  return result
}

function sourceProposedPlanKey(source: SourceProposedPlanReference): string {
  return `${source.threadId}::${source.planId}`
}

/**
 * Normalized plan text, used to match the same plan across its two ingestion
 * paths (the `turn.proposed.completed` activity and the assistant message the
 * approval boundary finalizes). `stripProposedPlanWrapper` — not
 * `unwrapPlanContent` — because it drops the model's preamble and tolerates an
 * unclosed `<proposed_plan>` tag, which is exactly the shape that produces the
 * duplicate in the first place.
 */
function planFingerprint(text: string): string {
  return stripProposedPlanWrapper(text)
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
}

function sourceProposedPlanFromPayload(
  payload: Record<string, unknown>
): SourceProposedPlanReference | null {
  const source = asRecord(
    payload.sourceProposedPlan ?? payload.source_proposed_plan
  )
  const threadId =
    nonEmptyString(source.threadId) ?? nonEmptyString(source.thread_id)
  const planId = nonEmptyString(source.planId) ?? nonEmptyString(source.plan_id)
  return threadId && planId ? { threadId, planId } : null
}

function groupWorkActivitiesByTurn(
  activities: ThreadActivity[],
  options: { showSessionProgressBar?: boolean } = {}
) {
  const showSessionProgressBar = options.showSessionProgressBar !== false
  const groups = new Map<string, ActivityWorkEntry[]>()
  // The chat store keeps activities in this order already; copy and sort only
  // when a caller hands in an unsorted list.
  for (const activity of sortedActivities(activities)) {
    if (!activity.turnId) continue
    const entry = deriveActivityWorkEntry(activity)
    if (!entry) continue
    if (!showSessionProgressBar && entry.kind === "task.progress") continue
    const existing = groups.get(activity.turnId) ?? []
    existing.push(entry)
    groups.set(activity.turnId, existing)
  }
  return groups
}

function sortedActivities(
  activities: ReadonlyArray<ThreadActivity>
): ReadonlyArray<ThreadActivity> {
  for (let index = 1; index < activities.length; index += 1) {
    if (compareActivities(activities[index - 1], activities[index]) > 0) {
      return [...activities].sort(compareActivities)
    }
  }
  return activities
}

export function deriveActivityWorkEntry(
  activity: ThreadActivity
): ActivityWorkEntry | null {
  if (
    activity.kind === "tool.started" ||
    activity.kind === "tool.updated" ||
    activity.kind === "tool.completed" ||
    activity.kind === "tool.failed"
  ) {
    return null
  }
  const payload = asRecord(activity.payload)
  const providerFields = workEntryProviderFields(activity, payload)
  const correlationFields = activityCorrelationFields(payload)
  if (activity.kind === "task.started" || activity.kind === "task.progress") {
    const label =
      nonEmptyString(payload.summary) ??
      nonEmptyString(payload.detail) ??
      activity.summary
    return {
      id: activity.id,
      label,
      detail: nonEmptyString(payload.lastToolName)
        ? `Last tool: ${nonEmptyString(payload.lastToolName)}`
        : undefined,
      ...providerFields,
      ...correlationFields,
      kind: activity.kind,
      tone: activity.tone,
      createdAt: activity.createdAt,
    }
  }
  if (activity.kind === "task.completed") {
    return {
      id: activity.id,
      label: nonEmptyString(payload.detail) ?? activity.summary,
      detail: nonEmptyString(payload.status),
      ...providerFields,
      ...correlationFields,
      kind: activity.kind,
      tone: activity.tone,
      createdAt: activity.createdAt,
    }
  }
  if (
    activity.kind === "tool.summary" ||
    activity.kind === "tool.denied" ||
    activity.kind.startsWith("hook.") ||
    activity.kind === "auth.status" ||
    activity.kind === "mcp.oauth.completed" ||
    activity.kind === "model.rerouted" ||
    activity.kind === "config.warning" ||
    activity.kind === "deprecation.notice" ||
    activity.kind === "files.persisted" ||
    activity.kind === "context-compaction" ||
    activity.kind === "turn.plan.updated" ||
    activity.kind === "turn.diff.updated" ||
    activity.kind === "runtime.warning" ||
    activity.kind === "runtime.error"
  ) {
    const label =
      nonEmptyString(payload.summary) ??
      nonEmptyString(payload.message) ??
      activity.summary
    const detail =
      nonEmptyString(payload.detail) ??
      nonEmptyString(payload.reason) ??
      nonEmptyString(payload.path) ??
      nonEmptyString(payload.status) ??
      nonEmptyString(payload.outcome)
    return {
      id: activity.id,
      label,
      detail: detail && detail !== label ? detail : undefined,
      ...(activity.kind === "runtime.error"
        ? runtimeFailurePresentation(payload)
        : {}),
      ...providerFields,
      ...correlationFields,
      kind: activity.kind,
      tone: activity.tone,
      createdAt: activity.createdAt,
    }
  }
  return null
}

function PendingApprovalRow({
  threadId,
  approval,
}: {
  threadId: string
  approval: PendingApproval
}) {
  const [submitting, setSubmitting] = useState<"approve" | "deny" | null>(null)
  const [denyMessageOpen, setDenyMessageOpen] = useState(false)
  const [denyMessage, setDenyMessage] = useState("")
  const isReadOnly = useApprovalIsReadOnly(threadId)
  // See the modal: `null` means no safely-rememberable scope for this call.
  // These are the exact rules that will be persisted — the label below renders
  // the same array that `buildAlwaysAllowUpdate` sends, so the menu can never
  // advertise a narrower scope than the one actually written.
  const alwaysAllowScopeRules = alwaysAllowRules(approval)
  const alwaysAllowScope = alwaysAllowScopeRules
    ? describeAlwaysAllowRules(alwaysAllowScopeRules)
    : null
  const label = approval.toolName ?? approval.requestKind ?? "tool action"
  const providerLabel = formatProviderActivityLabel(approval, "Provider")

  const submit = async (
    decision: "approve" | "deny",
    options?: Parameters<typeof submitApprovalDecision>[3]
  ) => {
    if (submitting) return
    setSubmitting(decision)
    try {
      await submitApprovalDecision(threadId, approval, decision, options)
    } finally {
      setSubmitting(null)
    }
  }

  return (
    <div
      data-turn-panel="approval"
      className="not-prose flex flex-col gap-2 rounded-lg border border-border/50 bg-muted/30 px-3 py-2"
    >
      <div className="flex items-center gap-3">
        <ShieldAlertIcon className="size-4 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Approval required</p>
          <p className="text-xs wrap-anywhere text-muted-foreground">
            {providerLabel} wants to run {label}
          </p>
        </div>
      </div>
      <ApprovalRequestContext approval={approval} compact />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={submitting !== null}
          onClick={() => {
            if (denyMessageOpen) {
              void submit("deny", { message: denyMessage.trim() || undefined })
            } else {
              void submit("deny")
            }
          }}
        >
          <XIcon className="size-3.5" />
          Deny
        </Button>
        {!approval.pluginId && !isReadOnly && alwaysAllowScope ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={submitting !== null}
              >
                Always allow
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="max-w-[min(26rem,90vw)]"
            >
              {ALWAYS_ALLOW_DESTINATIONS.map((destination) => (
                <DropdownMenuItem
                  key={destination.id}
                  onClick={() => {
                    const update = buildAlwaysAllowUpdate(
                      approval,
                      destination.id
                    )
                    void submit("approve", {
                      updatedPermissions: update ? [update] : undefined,
                    })
                  }}
                >
                  <span className="flex min-w-0 flex-col items-start wrap-anywhere">
                    <span>{destination.label}</span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {alwaysAllowScope}
                    </span>
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Button
          type="button"
          size="sm"
          disabled={submitting !== null}
          onClick={() => void submit("approve")}
        >
          <CheckIcon className="size-3.5" />
          Approve
        </Button>
      </div>
      {!approval.pluginId ? (
        denyMessageOpen ? (
          <Textarea
            value={denyMessage}
            onChange={(event) => setDenyMessage(event.target.value)}
            placeholder="Explain why you denied this request (optional), then click Deny"
            className="min-h-12 text-xs"
          />
        ) : (
          <button
            type="button"
            className="self-start text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            onClick={() => setDenyMessageOpen(true)}
          >
            Deny with message…
          </button>
        )
      ) : null}
    </div>
  )
}

function workEntryProviderFields(
  activity: ThreadActivity,
  payload: Record<string, unknown>
): Pick<
  ActivityWorkEntry,
  "providerKind" | "providerInstanceId" | "providerLabel"
> {
  const providerKind = providerKindFromActivityPayload(payload)
  const providerInstanceId = providerInstanceIdFromActivityPayload(
    activity,
    payload
  )
  const providerLabel =
    providerKind || providerInstanceId
      ? formatProviderActivityLabel({ providerKind, providerInstanceId })
      : undefined
  return {
    ...(providerKind ? { providerKind } : {}),
    ...(providerInstanceId ? { providerInstanceId } : {}),
    ...(providerLabel ? { providerLabel } : {}),
  }
}

/** A single turn boundary with the incoming model's mark. */
export function ModelSwitchNotice({ from, to }: { from: string; to: string }) {
  const fromName = getModelInfo(from)?.name || from
  const toInfo = getModelInfo(to)
  const toName = toInfo?.name || to
  const toLogo = toInfo?.logo
  return (
    <div
      role="note"
      className="not-prose flex min-w-0 items-center justify-center gap-3 text-xs leading-5 text-muted-foreground"
      title={`Model switched from ${fromName} to ${toName}.`}
    >
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
      <span className="flex min-w-0 items-center gap-2">
        <span className="sr-only">Model switched from </span>
        <span className="min-w-0 truncate">{fromName}</span>
        <ArrowRightIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="sr-only"> to </span>
        <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
          {toLogo && (
            <img
              src={toLogo}
              alt=""
              className={cn(
                "size-3.5 shrink-0 object-contain",
                logoNeedsDarkInvert(toLogo) && "dark:invert"
              )}
              onError={(event) => {
                event.currentTarget.hidden = true
              }}
            />
          )}
          <span className="min-w-0 truncate">{toName}</span>
        </span>
      </span>
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
    </div>
  )
}
