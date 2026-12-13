import {
  CHECKPOINT_RESTORE_BODY,
  CHECKPOINT_RESTORE_TITLE,
} from "@betterc0de/schema/chat-controls"
import { copyText } from "@/lib/clipboard"
import React from "react"
import {
  BotIcon,
  BrainIcon,
  ClockIcon,
  CopyIcon,
  GitForkIcon,
  RefreshCwIcon,
  UndoIcon,
} from "lucide-react"
import { logoNeedsDarkInvert } from "@/lib/logo-invert"
import { parseCrossChatMessage } from "@/lib/cross-chat-message"
import {
  CrossChatMessageCard,
  crossChatModelDisplayName,
  crossChatProviderDisplayName,
  crossChatSenderLogo,
} from "@/components/chat/cross-chat-message-card"
import { cn } from "@/lib/utils"
import { MessageAttachments } from "@/components/chat/message-attachments"
import { readBrowserElementAttachment } from "@betterc0de/schema"
import { browserMentionRanges } from "@/lib/browser-element-mentions"
import { BrowserElementMessage } from "./browser-element-message"
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  MessageResponse,
  MessageToolbar,
} from "@/components/ai-elements/message"
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from "@/components/ai-elements/reasoning"
import { ChatFileChanges } from "@/components/chat/chat-file-changes"
import { ChatImageGallery } from "@/components/chat/chat-image-gallery"
import {
  extractImagesFromTools,
  extractMarkdownImageKeys,
} from "@/lib/chat-images"
import {
  Checkpoint,
  CheckpointIcon,
  CheckpointTrigger,
} from "@/components/ai-elements/checkpoint"
import { formatTime } from "@/lib/format"
import { getModelInfo } from "@/lib/get-model-info"
import {
  githubAvatarUrl,
  identityInitials,
  useUserIdentityStore,
} from "@/lib/user-identity-store"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { classifyTask, getCategoryLabel } from "@/lib/task-classifier"
import { turnDurationMs } from "@/lib/turn-duration"
import { previousVisibleUserMessage } from "@/lib/chat-context"
import {
  isStructuredPlanMarkdown,
  parseInlineEditMessage,
  stripQuestionLines,
} from "@/lib/message-utils"
import { useChatStore, type ChatMessage } from "@/lib/chat-store"
import { displayUserMessageText } from "@/lib/user-message-display"
import { ClampedUserText } from "@/components/chat/clamped-user-text"
import { AnswerHeading } from "./answer-heading"
import { affectUI } from "@/lib/ui-preview"
import {
  useCheckpointStore,
  type Checkpoint as StoredCheckpoint,
} from "@/lib/checkpoint-store"
import {
  revertThreadCheckpoint,
  truncateThreadMessages,
} from "@/services/backend/coreApi"
import { rollbackProviderConversation } from "@/services/backend/providersApi"
import {
  ToolCallGroup,
  type ToolCallGroupWorkEntry,
} from "@/components/chat/tool-call-group"
import { InlineEditMessageCard } from "@/components/chat/inline-edit-message-card"
import {
  InlineMessageEditor,
  UserMessageActions,
} from "@/components/chat/message-edit-resend"
import { forkFromMessage } from "@/lib/thread-branching"
import type { ChatSubmitPayload } from "@/lib/chat/types"
import { AnsweredQuestionsSummary } from "@/components/chat/answered-questions-summary"
import { PlanImplementationCard } from "@/components/chat/plan-implementation-card"
import { WorkspaceTrustAction } from "@/components/chat/workspace-trust-action"
import type { ConfirmAction } from "@/components/dialogs/confirm-action-dialog"
import type { ProviderSkill } from "@betterc0de/schema"
import type { SetPlanModalContent } from "@/lib/plan-modal"
import { buildReasoningSummary } from "@/lib/reasoning-summary"
import {
  formatDuration,
  type ToolCallData,
} from "@/components/chat/tool-call-item"
import { handleError } from "@/lib/errors"
import { getElectronApi } from "@/services/ipc-facade"

function countAssistantTurnsAfter(
  messages: readonly ChatMessage[],
  index: number
): number {
  return messages
    .slice(index + 1)
    .filter((message) => message.role === "assistant").length
}

function latestCheckpointTurnNumber(
  checkpoints: readonly StoredCheckpoint[]
): number | null {
  const values = checkpoints
    .map((checkpoint) => checkpoint.turnNumber)
    .filter((value): value is number => typeof value === "number")
  return values.length > 0 ? Math.max(...values) : null
}

async function rollbackProviderConversationAfter(
  threadId: string | null,
  messages: readonly ChatMessage[],
  index: number,
  checkpoints: readonly StoredCheckpoint[] = [],
  targetTurnNumber?: number
): Promise<void> {
  if (!threadId) return
  const latestTurnNumber = latestCheckpointTurnNumber(checkpoints)
  const numTurns =
    typeof targetTurnNumber === "number" && latestTurnNumber !== null
      ? Math.max(0, latestTurnNumber - targetTurnNumber)
      : countAssistantTurnsAfter(messages, index)
  if (numTurns <= 0) return

  const thread = useChatStore
    .getState()
    .threads.find((candidate) => candidate.id === threadId)
  const result = await rollbackProviderConversation(threadId, numTurns, {
    providerKind: thread?.session?.providerKind ?? null,
    providerInstanceId: thread?.session?.providerInstanceId ?? null,
  })
  if (!result.rolledBack) {
    throw new Error("Provider conversation could not be rolled back.")
  }
}

async function persistThreadTruncation(
  threadId: string | null,
  messageId: string
): Promise<void> {
  if (!threadId) return
  await truncateThreadMessages(threadId, messageId)
}

function replaceThreadMessages(
  threadId: string | null,
  messages: readonly ChatMessage[]
): void {
  if (!threadId) return
  const keep = [...messages]
  useChatStore.setState((s) => ({
    threads: s.threads.map((t) =>
      t.id === threadId
        ? {
            ...t,
            messages: keep,
            // Older pages may not be loaded, so count what was removed
            // rather than what is left in memory.
            messageCount:
              t.messageCount === undefined
                ? keep.length
                : Math.max(
                    keep.length,
                    t.messageCount -
                      Math.max(0, t.messages.length - keep.length)
                  ),
            updatedAt: new Date().toISOString(),
          }
        : t
    ),
  }))
}

/**
 * The transcript as it is when the user clicks. The memoized item can hold a
 * stale `messages`/`idx` pair (new replies, or older pages prepended above),
 * so actions re-read the store and locate this message by id.
 */
function freshTranscript(
  threadId: string | null,
  messageId: string,
  fallback: readonly ChatMessage[],
  fallbackIndex: number
): { messages: readonly ChatMessage[]; index: number } {
  const current = threadId
    ? useChatStore.getState().threads.find((t) => t.id === threadId)?.messages
    : undefined
  const index = current?.findIndex((message) => message.id === messageId) ?? -1
  return current && index >= 0
    ? { messages: current, index }
    : { messages: fallback, index: fallbackIndex }
}

function pruneCheckpointsAfter(
  threadId: string | null,
  messages: readonly ChatMessage[],
  index: number,
  targetTurnNumber?: number
): void {
  if (!threadId) return
  const deletedMessageIds = messages
    .slice(index + 1)
    .map((message) => message.id)
  useCheckpointStore.getState().deleteCheckpointsAfter(threadId, {
    messageIds: deletedMessageIds,
    turnNumber: targetTurnNumber,
  })
}

/**
 * Single chat message in the conversation transcript — renders the whole
 * vertical stack for one `msg` in a fixed turn anatomy so every exchange
 * reads the same top-to-bottom:
 *
 *   user:      meta (model · time · task badge) → bubble
 *              → hover actions (edit and resend, copy); editing swaps the
 *                bubble for the inline editor
 *   assistant: thinking → tool steps → diffs → body
 *              → toolbar (copy / retry / fork / revert · duration)
 *
 * In the redesigned transcript, the prompt names the writer and the
 * answer names its recorded model. ModelSwitchNotice marks a change.
 * Activity-derived tool calls (`activityTools`/`activityWork`, supplied by
 * chat-transcript) render inside the assistant block after the thinking row,
 * matching the streaming twin's order, instead of floating above the
 * message. For assistant messages that aren't the last one, a quiet
 * checkpoint divider is appended below as the turn boundary.
 *
 * State access:
 *  - `msg` + derived state comes in by prop (pure render).
 *  - The retry / revert / restore-checkpoint callbacks need thread context
 *    (active thread, all messages, message index) — those are threaded
 *    through as props rather than reading the store again, so the item
 *    stays a dumb renderer.
 *  - Store writes for revert/restore go through `useChatStore.setState`
 *    directly; those are conceptually global ops, not per-pane.
 *
 * [PERF] Exported via `React.memo` with a custom comparator so streaming
 * deltas on a fresh assistant message don't cause the entire history to
 * re-render. The comparator ignores `messages` reference changes. What the
 * render reads from the list arrives as primitive props instead
 * (`isLastMessage`, `turnDuration`), and the action handlers re-read the
 * store at click time through `freshTranscript`.
 */
function ChatMessageItemInner({
  msg,
  idx,
  messages,
  activeThreadId,
  onRetry,
  onResend,
  onOpenConfirm,
  onOpenPlanModal,
  providerSkills = [],
  workspaceRoot,
  activityTools = [],
  activityWork = [],
  hideToolCalls = false,
  hidePlanCard = false,
  compact = false,
  showTimestamp = true,
  showThinking = true,
  showReasoningSummaries = false,
  showToolDetails = false,
  shellToolPartsExpanded = false,
  editToolPartsExpanded = false,
  showGenericToolOutput = false,
  concealCodeBlocks = false,
  isLastMessage,
  imported = false,
  turnDuration,
}: {
  msg: ChatMessage
  idx: number
  messages: ChatMessage[]
  /** Whether this is the newest message; derived from `messages` when omitted. */
  isLastMessage?: boolean
  /**
   * Imported from another CLI's session: its turn left no checkpoint here,
   * so it gets no Restore checkpoint divider.
   */
  imported?: boolean
  /** Turn time in ms (null: not measurable); derived from `messages` when omitted. */
  turnDuration?: number | null
  activeThreadId: string | null
  onRetry: (content: string) => void
  /** Sends an edited user message after the rewind; without it, no Edit. */
  onResend?: (payload: ChatSubmitPayload) => unknown
  onOpenConfirm: (action: ConfirmAction) => void
  onOpenPlanModal: SetPlanModalContent
  providerSkills?: ReadonlyArray<Pick<ProviderSkill, "name" | "displayName">>
  providerInstanceId?: string | null
  workspaceRoot?: string | null
  activityTools?: ToolCallData[]
  activityWork?: ToolCallGroupWorkEntry[]
  hideToolCalls?: boolean
  /** A `proposed-plan` timeline entry already renders this plan's card. */
  hidePlanCard?: boolean
  compact?: boolean
  showTimestamp?: boolean
  showThinking?: boolean
  showReasoningSummaries?: boolean
  showToolDetails?: boolean
  shellToolPartsExpanded?: boolean
  editToolPartsExpanded?: boolean
  showGenericToolOutput?: boolean
  concealCodeBlocks?: boolean
}) {
  // The prompt identifies its writer and carries the requested model in
  // its tooltip. A provider may answer with another model. The row is `not-prose`: the
  // transcript's image rule (margins, auto height) is for pictures in
  // messages and squashed the avatar to nothing.
  const modelInfo = msg.role === "user" ? getModelInfo(msg.modelId) : null
  const crossChatMessage =
    msg.role === "user" ? parseCrossChatMessage(msg.content) : null
  const crossChatLogo = crossChatMessage
    ? crossChatSenderLogo(
        crossChatMessage.fromProviderKind,
        crossChatMessage.fromProviderLabel
      )
    : undefined
  const crossChatSenderLabel = crossChatMessage
    ? [
        crossChatModelDisplayName(crossChatMessage.fromModelId),
        crossChatProviderDisplayName(
          crossChatMessage.fromProviderKind,
          crossChatMessage.fromProviderLabel
        ),
      ]
        .filter(Boolean)
        .join(" · ") || crossChatMessage.fromTitle
    : null
  const githubUser = useUserIdentityStore((state) => state.githubUser)
  const gitName = useUserIdentityStore((state) => state.name)
  const authorName = githubUser || gitName || "You"
  const browserElements = (msg.attachments ?? []).flatMap((attachment) => {
    const element = readBrowserElementAttachment(attachment)
    return element ? [element] : []
  })
  // Light transcript pages leave diff text and large attachments out; this
  // is where the full copy is read from when one of them is shown.
  const payloadSource = activeThreadId
    ? { threadId: activeThreadId, messageId: msg.id }
    : null
  const visibleAttachments = msg.attachments?.filter((attachment) => {
    const element = readBrowserElementAttachment(attachment)
    return !element || !browserMentionRanges(msg.content, [element]).length
  })
  const taskCategory =
    msg.role === "user" && msg.content.length > 10
      ? classifyTask(msg.content)
      : null
  const showTaskCategory =
    Boolean(taskCategory) &&
    taskCategory!.category !== "general" &&
    taskCategory!.confidence >= 0.2
  const showMeta = msg.role === "user"
  // Prefer the activity-derived tool timeline (durations, provider badges,
  // work entries) over the persisted msg.toolCalls snapshot when both exist.
  const allTurnTools = React.useMemo(
    () => (activityTools.length > 0 ? activityTools : (msg.toolCalls ?? [])),
    [activityTools, msg.toolCalls]
  )
  const renderedTools = hideToolCalls ? [] : allTurnTools
  const renderedWork = hideToolCalls ? [] : activityWork
  const surfacedImages = React.useMemo(() => {
    if (msg.role !== "assistant" || allTurnTools.length === 0) return []
    const candidates = extractImagesFromTools(allTurnTools, workspaceRoot, {
      onlyCreatedOrEdited: true,
    })
    if (candidates.length === 0) return candidates
    const mdKeys = extractMarkdownImageKeys(msg.content, workspaceRoot)
    return mdKeys.size > 0
      ? candidates.filter((img) => !mdKeys.has(img.id))
      : candidates
  }, [msg.role, msg.content, allTurnTools, workspaceRoot])
  // Resends the user message this assistant reply answered.
  const retryPreviousUserMessage = () => {
    const fresh = freshTranscript(activeThreadId, msg.id, messages, idx)
    const prevUser = previousVisibleUserMessage(fresh.messages, fresh.index)
    if (prevUser?.role === "user") onRetry(prevUser.content)
  }
  // Edit and resend: the inline editor replaces the user's bubble.
  const [editing, setEditing] = React.useState(false)
  const canEdit =
    msg.role === "user" &&
    !crossChatMessage &&
    Boolean(activeThreadId && onResend)

  return (
    <React.Fragment>
      <Message from={msg.role as "user" | "assistant"}>
        {affectUI && msg.role === "assistant" && !hidePlanCard && (
          <AnswerHeading modelId={msg.modelId} />
        )}
        {showMeta && (
          <span
            data-prompt-author=""
            className="not-prose inline-flex items-center gap-1.5 text-[10.5px] leading-none whitespace-nowrap text-muted-foreground/60"
            title={
              crossChatMessage
                ? `${crossChatMessage.isReply ? "Agent reply" : "Cross-chat message"} from "${crossChatMessage.fromTitle}"${modelInfo ? ` · Target: ${modelInfo.name}` : ""}`
                : modelInfo
                  ? `Sent to ${modelInfo.name}`
                  : undefined
            }
          >
            {crossChatMessage ? (
              <>
                {crossChatLogo ? (
                  <img
                    src={crossChatLogo}
                    alt=""
                    className={cn(
                      "size-3.5 shrink-0 object-contain",
                      logoNeedsDarkInvert(crossChatLogo) && "dark:invert"
                    )}
                  />
                ) : (
                  <BotIcon
                    className="size-3.5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                )}
                <span className="font-medium text-foreground/85">
                  {crossChatSenderLabel}
                </span>
                {showTimestamp && (
                  <span className="text-muted-foreground/30">·</span>
                )}
                {showTimestamp && <span>{formatTime(msg.createdAt)}</span>}
              </>
            ) : (
              <>
                <Avatar className="size-4 after:hidden">
                  {githubUser ? (
                    <AvatarImage src={githubAvatarUrl(githubUser, 16)} alt="" />
                  ) : null}
                  <AvatarFallback className="text-[7px] font-semibold">
                    {identityInitials(authorName)}
                  </AvatarFallback>
                </Avatar>
                <span className="font-medium text-foreground/80">
                  {authorName}
                </span>
                {(showTimestamp || showTaskCategory) && (
                  <span className="text-muted-foreground/30">·</span>
                )}
                {showTimestamp && <span>{formatTime(msg.createdAt)}</span>}
                {showTaskCategory && taskCategory ? (
                  <>
                    {showTimestamp && (
                      <span className="text-muted-foreground/30">·</span>
                    )}
                    {/* Deliberately NOT `getCategoryColor` here. The meta line is
                        model · time · category; giving one of the three a
                        saturated hue made an automatic classification the loudest
                        thing above the user's own message. */}
                    <span className="font-medium">
                      {getCategoryLabel(taskCategory.category)}
                    </span>
                  </>
                ) : null}
              </>
            )}
          </span>
        )}

        <MessageContent
          className={cn(
            compact && "text-[length:calc(var(--message-font-size)_-_1px)]",
            editing && canEdit && "hidden"
          )}
        >
          {visibleAttachments?.length ? (
            <MessageAttachments
              attachments={visibleAttachments}
              source={payloadSource}
            />
          ) : null}

          {msg.role === "assistant" && msg.transcriptTruncated ? (
            <div
              role="status"
              className="mb-3 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
            >
              This response exceeded the local transcript limit and was saved in
              truncated form.
            </div>
          ) : null}

          {msg.role === "assistant" && showThinking && msg.reasoning && (
            <Reasoning
              data-slot="turn-reasoning"
              isStreaming={false}
              defaultOpen={false}
            >
              <ReasoningTrigger
                getThinkingMessage={() => {
                  // Prefer the persisted wall-clock thinking time; older
                  // messages (saved before the field existed) fall back to
                  // the vague "a few seconds" label.
                  const duration =
                    typeof msg.reasoningDurationMs === "number" &&
                    msg.reasoningDurationMs > 0
                      ? formatDuration(msg.reasoningDurationMs)
                      : null
                  const summary = showReasoningSummaries
                    ? buildReasoningSummary(msg.reasoning ?? "")
                    : null
                  const base =
                    summary ??
                    (duration
                      ? `Thought for ${duration}`
                      : "Thought for a few seconds")
                  return (
                    <span>
                      {base}
                      {summary && duration ? (
                        <span className="text-muted-foreground/60">
                          {" · "}
                          {duration}
                        </span>
                      ) : null}
                    </span>
                  )
                }}
              />
              <ReasoningContent>{msg.reasoning || ""}</ReasoningContent>
            </Reasoning>
          )}

          {msg.role === "assistant" &&
          (renderedTools.length > 0 || renderedWork.length > 0) ? (
            <ToolCallGroup
              tools={renderedTools}
              work={renderedWork}
              defaultOpen={showToolDetails}
              shellToolPartsExpanded={shellToolPartsExpanded}
              editToolPartsExpanded={editToolPartsExpanded}
              showGenericOutput={showGenericToolOutput}
              workspaceRoot={workspaceRoot}
              treeKey={`${activeThreadId ?? "thread"}:${msg.id}`}
            />
          ) : null}

          {msg.diffs && msg.diffs.length > 0 && (
            <ChatFileChanges
              diffs={msg.diffs}
              workspaceRoot={workspaceRoot}
              source={payloadSource}
            />
          )}

          {surfacedImages.length > 0 && (
            <ChatImageGallery
              images={surfacedImages}
              workspaceRoot={workspaceRoot}
              compact={compact}
              className="my-2"
            />
          )}

          {msg.role === "assistant" &&
          isStructuredPlanMarkdown(msg.content) ? null : msg.role ===
            "assistant" ? (
            // `contents`: no box of its own; find in chat reads its text.
            <div className="contents" data-chat-find-text="true">
              <MessageResponse
                concealCodeBlocks={concealCodeBlocks}
                workspaceRoot={workspaceRoot}
              >
                {msg.questions?.length
                  ? stripQuestionLines(msg.content, msg.questions)
                  : msg.content}
              </MessageResponse>
            </div>
          ) : msg.answeredQuestions?.length ? (
            <AnsweredQuestionsSummary questions={msg.answeredQuestions} />
          ) : crossChatMessage ? (
            <div className="contents" data-chat-find-text="true">
              <CrossChatMessageCard
                message={crossChatMessage}
                workspaceRoot={workspaceRoot}
                onOpenThread={(targetId) => {
                  useChatStore.getState().setActiveThread(targetId)
                }}
              />
            </div>
          ) : (
            (() => {
              const inlineEdit = parseInlineEditMessage(msg.content)
              return inlineEdit ? (
                <InlineEditMessageCard
                  range={inlineEdit.range}
                  filePath={inlineEdit.filePath}
                  instruction={inlineEdit.instruction}
                />
              ) : (
                <ClampedUserText>
                  <div className="contents" data-chat-find-text="true">
                    <BrowserElementMessage
                      content={displayUserMessageText(msg.content)}
                      elements={browserElements}
                      skills={providerSkills}
                    />
                  </div>
                </ClampedUserText>
              )
            })()
          )}
          {msg.role === "assistant" && (
            <WorkspaceTrustAction
              messageId={msg.id}
              onRetry={retryPreviousUserMessage}
            />
          )}
        </MessageContent>

        {canEdit && activeThreadId && onResend ? (
          editing ? (
            <InlineMessageEditor
              threadId={activeThreadId}
              message={msg}
              workspaceRoot={workspaceRoot}
              onCancel={() => setEditing(false)}
              onResend={onResend}
            />
          ) : (
            <UserMessageActions message={msg} onEdit={() => setEditing(true)} />
          )
        ) : null}

        {msg.role === "assistant" &&
          !hidePlanCard &&
          isStructuredPlanMarkdown(msg.content) && (
            <PlanImplementationCard
              content={msg.content}
              onOpenPlanModal={onOpenPlanModal}
              workspaceRoot={workspaceRoot}
            />
          )}

        {/* The turn duration and the actions are always visible, at full
            muted contrast: hover-only actions were easy to miss and invisible
            on touch screens. The duration comes first so it lines up with the
            message text. */}
        {msg.role === "assistant" && (
          <MessageToolbar
            data-answer-toolbar=""
            className="mt-1 justify-start gap-2"
          >
            {(() => {
              const ms =
                turnDuration !== undefined
                  ? turnDuration
                  : turnDurationMs(messages, idx)
              const thinkMs =
                typeof msg.reasoningDurationMs === "number" &&
                Number.isFinite(msg.reasoningDurationMs) &&
                msg.reasoningDurationMs > 0
                  ? msg.reasoningDurationMs
                  : null
              if (ms === null && thinkMs === null) return null
              const tooltipParts = ["Total time for this turn"]
              if (ms !== null) tooltipParts.push(`Worked ${formatDuration(ms)}`)
              if (thinkMs !== null) {
                tooltipParts.push(`Thought ${formatDuration(thinkMs)}`)
              }
              return (
                <span
                  title={tooltipParts.join(" · ")}
                  className="flex shrink-0 items-center gap-2 text-[10.5px] text-muted-foreground tabular-nums"
                >
                  {ms !== null && (
                    <span className="inline-flex items-center gap-1">
                      <ClockIcon
                        className="size-3 shrink-0"
                        aria-hidden="true"
                      />
                      <span>Worked {formatDuration(ms)}</span>
                    </span>
                  )}
                  {thinkMs !== null && (
                    <span className="inline-flex items-center gap-1 text-muted-foreground/75">
                      {ms !== null && (
                        <span
                          className="text-muted-foreground/40"
                          aria-hidden="true"
                        >
                          ·
                        </span>
                      )}
                      <BrainIcon
                        className="size-3 shrink-0"
                        aria-hidden="true"
                      />
                      <span>Thought {formatDuration(thinkMs)}</span>
                    </span>
                  )}
                </span>
              )
            })()}
            <MessageActions>
              <MessageAction
                tooltip="Copy"
                className="text-muted-foreground hover:text-foreground"
                onClick={() => copyText(msg.content)}
              >
                <CopyIcon className="size-3.5" />
              </MessageAction>
              <MessageAction
                tooltip="Retry"
                className="text-muted-foreground hover:text-foreground"
                onClick={retryPreviousUserMessage}
              >
                <RefreshCwIcon className="size-3.5" />
              </MessageAction>
              <MessageAction
                tooltip="Fork from here"
                className="text-muted-foreground hover:text-foreground"
                disabled={!activeThreadId}
                onClick={() => {
                  if (!activeThreadId) return
                  // A new chat with the history up to this answer; it opens
                  // and folds under this one in the sidebar.
                  void forkFromMessage(activeThreadId, msg.id).catch((error) =>
                    handleError(error, { source: "message-fork" })
                  )
                }}
              >
                <GitForkIcon className="size-3.5" />
              </MessageAction>
              <MessageAction
                tooltip="Revert to here"
                className="text-muted-foreground hover:text-foreground"
                onClick={() =>
                  onOpenConfirm({
                    title: "Revert to here?",
                    description:
                      "All messages after this point will be permanently deleted.",
                    action: async () => {
                      try {
                        const fresh = freshTranscript(
                          activeThreadId,
                          msg.id,
                          messages,
                          idx
                        )
                        await rollbackProviderConversationAfter(
                          activeThreadId,
                          fresh.messages,
                          fresh.index
                        )
                        const keep = fresh.messages.slice(0, fresh.index + 1)
                        await persistThreadTruncation(activeThreadId, msg.id)
                        pruneCheckpointsAfter(
                          activeThreadId,
                          fresh.messages,
                          fresh.index
                        )
                        replaceThreadMessages(activeThreadId, keep)
                      } catch (error) {
                        handleError(error, { source: "message-revert" })
                      }
                    },
                  })
                }
              >
                <UndoIcon className="size-3.5" />
              </MessageAction>
            </MessageActions>
          </MessageToolbar>
        )}
      </Message>

      {msg.role === "assistant" &&
        !imported &&
        !(isLastMessage ?? idx >= messages.length - 1) && (
          <Checkpoint>
            <CheckpointIcon />
            <CheckpointTrigger
              tooltip="Restore to this point (messages + files)"
              onClick={() =>
                onOpenConfirm({
                  title: CHECKPOINT_RESTORE_TITLE,
                  // Say what this actually does. `restoreCheckpoint` runs
                  // `git restore --worktree --staged -- .` followed by
                  // `git clean -fd -- .` across the WHOLE worktree: it reverts
                  // every tracked file (not only the ones the agent touched, so
                  // edits you made by hand while it ran are discarded too) and
                  // deletes every untracked file created since this point.
                  // BetterC0de snapshots the current worktree first so the
                  // operation can be undone, but the old wording ("file changes
                  // will be reverted") did not describe deletion at all.
                  description: CHECKPOINT_RESTORE_BODY,
                  action: async () => {
                    try {
                      const fresh = freshTranscript(
                        activeThreadId,
                        msg.id,
                        messages,
                        idx
                      )
                      // 1. Find the user message before this assistant message (for SDK rewindFiles)
                      const userMsgBefore = previousVisibleUserMessage(
                        fresh.messages,
                        fresh.index
                      )

                      // 2. Try checkpoint-store first, then SDK plugin
                      const cpStore = useCheckpointStore.getState()
                      const msgCheckpoints = cpStore.getCheckpointsForThread(
                        activeThreadId || ""
                      )
                      const matchingCp =
                        msgCheckpoints.find(
                          (cp) => cp.messageId === msg.id && cp.checkpointRef
                        ) ??
                        msgCheckpoints.find((cp) => cp.messageId === msg.id)
                      let serverReverted = false
                      if (
                        activeThreadId &&
                        matchingCp?.checkpointRef &&
                        typeof matchingCp.turnNumber === "number"
                      ) {
                        const result = await revertThreadCheckpoint(
                          activeThreadId,
                          matchingCp.turnNumber
                        )
                        if (!result.reverted) {
                          throw new Error(
                            result.reason ??
                              `Checkpoint turn ${matchingCp.turnNumber} could not be restored.`
                          )
                        }
                        serverReverted = true
                      }

                      if (!serverReverted) {
                        const desktopBridge = getElectronApi()
                        if (matchingCp?.checkpointRef) {
                          throw new Error(
                            "This Git checkpoint has no server turn boundary and cannot be restored safely."
                          )
                        } else if (matchingCp) {
                          await cpStore.restoreCheckpoint(matchingCp.id)
                        } else if (
                          userMsgBefore &&
                          activeThreadId &&
                          desktopBridge?.rewindFiles
                        ) {
                          await desktopBridge.rewindFiles(
                            "claude",
                            activeThreadId,
                            userMsgBefore.id
                          )
                        } else {
                          throw new Error(
                            "No restorable filesystem checkpoint is available for this message."
                          )
                        }
                      }

                      if (!serverReverted) {
                        await rollbackProviderConversationAfter(
                          activeThreadId,
                          fresh.messages,
                          fresh.index,
                          msgCheckpoints,
                          matchingCp?.turnNumber
                        )
                      }

                      // 3. Remove messages after checkpoint
                      const keep = fresh.messages.slice(0, fresh.index + 1)
                      if (!serverReverted) {
                        await persistThreadTruncation(activeThreadId, msg.id)
                      }
                      pruneCheckpointsAfter(
                        activeThreadId,
                        fresh.messages,
                        fresh.index,
                        matchingCp?.turnNumber
                      )
                      replaceThreadMessages(activeThreadId, keep)
                    } catch (error) {
                      handleError(error, { source: "checkpoint-revert" })
                    }
                  },
                })
              }
            >
              Restore checkpoint
            </CheckpointTrigger>
          </Checkpoint>
        )}
    </React.Fragment>
  )
}

/**
 * Cheap content-equality for the activity arrays: `deriveTranscriptTimeline`
 * rebuilds every per-turn array whenever any activity event lands, so
 * reference equality would re-render the entire history on each streaming
 * delta. Past turns receive no new events, so comparing the fields that can
 * actually change (state / completion / error / output size) is both correct
 * and O(n) over a handful of rows.
 */
function sameActivityTools(
  a: ToolCallData[] | undefined,
  b: ToolCallData[] | undefined
): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (
      x.id !== y.id ||
      x.name !== y.name ||
      x.title !== y.title ||
      x.kind !== y.kind ||
      x.state !== y.state ||
      x.startedAt !== y.startedAt ||
      x.completedAt !== y.completedAt ||
      x.error !== y.error ||
      x.outputPreview !== y.outputPreview ||
      x.outputBounded !== y.outputBounded ||
      x.fullOutput?.activityId !== y.fullOutput?.activityId ||
      x.outputBytes !== y.outputBytes
    ) {
      return false
    }
  }
  return true
}

function sameActivityWork(
  a: ToolCallGroupWorkEntry[] | undefined,
  b: ToolCallGroupWorkEntry[] | undefined
): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (
      x.id !== y.id ||
      x.label !== y.label ||
      x.detail !== y.detail ||
      x.diagnostics !== y.diagnostics ||
      x.kind !== y.kind ||
      x.tone !== y.tone
    ) {
      return false
    }
  }
  return true
}

type ChatMessageItemProps = React.ComponentProps<typeof ChatMessageItemInner>

function sameProviderSkills(
  prev: readonly Pick<ProviderSkill, "name" | "displayName">[] | undefined,
  next: readonly Pick<ProviderSkill, "name" | "displayName">[] | undefined
): boolean {
  if (prev === next) return true
  const prevLen = prev?.length ?? 0
  const nextLen = next?.length ?? 0
  if (prevLen !== nextLen) return false
  if (prevLen === 0) return true
  for (let i = 0; i < prevLen; i++) {
    const a = prev![i]!
    const b = next![i]!
    if (a.name !== b.name || a.displayName !== b.displayName) return false
  }
  return true
}

/** Memo comparator for {@link ChatMessageItem}; exported for tests. */
export function chatMessageItemPropsEqual(
  prev: ChatMessageItemProps,
  next: ChatMessageItemProps
): boolean {
  // Re-render only when this message's own content changes or the surrounding
  // context (index in list, active thread, last-message flag, turn time)
  // shifts. Ignoring `messages` and the three callback props is intentional
  // — see component docblock — as long as the caller supplies the values the
  // render would otherwise read from `messages`.
  if (prev.msg !== next.msg) return false
  if (prev.idx !== next.idx) return false
  if (prev.isLastMessage !== next.isLastMessage) return false
  if (prev.imported !== next.imported) return false
  if (prev.turnDuration !== next.turnDuration) return false
  if (
    (next.isLastMessage === undefined || next.turnDuration === undefined) &&
    prev.messages !== next.messages
  ) {
    return false
  }
  if (prev.activeThreadId !== next.activeThreadId) return false
  if (!sameProviderSkills(prev.providerSkills, next.providerSkills)) {
    return false
  }
  if (prev.providerInstanceId !== next.providerInstanceId) return false
  if (prev.workspaceRoot !== next.workspaceRoot) return false
  if (!sameActivityTools(prev.activityTools, next.activityTools)) return false
  if (!sameActivityWork(prev.activityWork, next.activityWork)) return false
  if (prev.hideToolCalls !== next.hideToolCalls) return false
  if (prev.hidePlanCard !== next.hidePlanCard) return false
  if (prev.compact !== next.compact) return false
  if (prev.showTimestamp !== next.showTimestamp) return false
  if (prev.showThinking !== next.showThinking) return false
  if (prev.showReasoningSummaries !== next.showReasoningSummaries) {
    return false
  }
  if (prev.showToolDetails !== next.showToolDetails) return false
  if (prev.shellToolPartsExpanded !== next.shellToolPartsExpanded) {
    return false
  }
  if (prev.editToolPartsExpanded !== next.editToolPartsExpanded) {
    return false
  }
  if (prev.showGenericToolOutput !== next.showGenericToolOutput) return false
  if (prev.concealCodeBlocks !== next.concealCodeBlocks) return false
  return true
}

export const ChatMessageItem = React.memo(
  ChatMessageItemInner,
  chatMessageItemPropsEqual
)
