/**
 * Full chat composer — PromptInput wrapper with Simple/Extended mode
 * branches, feature/attach/terminal/permissions menus, mode/thinking/
 * model/context-window pickers, voice input, favorites, submit/stop.
 *
 * Extracted wholesale from App.tsx to give the composer a real component
 * boundary. All state + callbacks come in as props.
 *
 * The heavy footer UIs are split into:
 *   - `composer-minimal-footer.tsx`  (SimpleDropdown menus, compact layout)
 *   - `composer-full-footer.tsx`     (DropdownMenu pickers, expanded layout)
 *   - `chat-composer-types.ts`       (shared prop interface)
 */

import { cn } from "@/lib/utils"
import { UsersIcon } from "lucide-react"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useContext,
} from "react"
import { SampleTabContext, sampleDrafts } from "@/preview/sample-context"
import { MentionChips } from "@/components/chat/mention-chips"
import { affectUI } from "@/lib/ui-preview"
import {
  ComposerContextChips,
  NewChatProjectContext,
} from "@/components/chat/composer-context-chips"
import {
  ComposerDraftSync,
  usePaneAttachmentDrafts,
} from "@/components/chat/composer-draft-sync"
import { ComposerVoiceTextarea } from "@/components/chat/composer-voice-textarea"
import { useComposerVoice } from "@/components/chat/voice-input-control"
import { ComposerPromptHistorySync } from "@/components/chat/composer-prompt-history-sync"
import { ComposerAttachments } from "@/components/chat/composer-attachments"
import { CanvasComposerHint } from "@/components/design/canvas-composer-hint"
import { ComposerMinimalFooter } from "@/components/chat/composer-minimal-footer"
import { ComposerFullFooter } from "@/components/chat/composer-full-footer"
import { ComposerInlineModelTrigger } from "@/components/chat/composer-inline-model-trigger"
import { useComposerStyle } from "@/components/chat/composer-style"
import type {
  ChatComposerProps,
  ComposerFooterProps,
} from "./chat-composer-types"
import { useAppearanceStore } from "@/lib/appearance-store"
import { useBetterC0deProjectBehavior } from "@/lib/betterc0de-project-behavior"
import {
  PromptInput,
  PromptInputProvider,
  PromptInputFooter,
  usePromptInputController,
} from "@/components/ai-elements/prompt-input"
import { handleError } from "@/lib/errors/handle"
import { useChatStore } from "@/lib/chat-store"
import { useSettingsStore } from "@/lib/settings-store"
import {
  agentRequestIssue,
  agentRequestSummary,
  requestedAgentCount,
} from "@/lib/chat/orchestration-prompt"
import { workerPrefix } from "@/lib/worker-chats"
import {
  alternateDelivery,
  type WhileWorkingDelivery,
} from "@/lib/chat/steer-delivery"
import { ComposerOrchestrationBadge } from "./composer-orchestration"
import { ComposerCompareBar, useCompareSubmit } from "./composer-compare"

/**
 * Bridges the empty-state suggestion cards (chat-transcript.tsx) into the
 * composer: they dispatch `betterc0de:insert-prompt` with a template and
 * this listener writes it into the textarea state. Event-based because the
 * transcript and the composer live in different subtrees with no shared
 * controller context.
 */
function ComposerInsertPromptSync({ threadId }: { threadId: string | null }) {
  const controller = usePromptInputController()
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (
        e as CustomEvent<{ text?: string; threadId?: string | null }>
      ).detail
      if (!detail || detail.threadId !== threadId) return
      const text = detail.text
      if (typeof text === "string") controller.textInput.setInput(text)
    }
    window.addEventListener("betterc0de:insert-prompt", handler)
    return () => window.removeEventListener("betterc0de:insert-prompt", handler)
  }, [controller, threadId])
  return null
}

function SampleDraftSync({ tab }: { tab: string }) {
  const {
    textInput: { value },
  } = usePromptInputController()
  useLayoutEffect(() => {
    if (value) sampleDrafts.set(tab, value)
    else sampleDrafts.delete(tab)
  }, [tab, value])
  return null
}

/** Subscribe here so typing never re-renders the composer controls. */
function AgentRequestHint({
  threadId,
  currentProvider,
  currentModelName,
}: Pick<
  ComposerFooterProps,
  "threadId" | "currentProvider" | "currentModelName"
>) {
  const { textInput } = usePromptInputController()
  const count = requestedAgentCount(textInput.value)
  const worker = useChatStore((state) => {
    if (!count || !threadId) return false
    const thread = state.threads.find((entry) => entry.id === threadId)
    return (
      state.settingsByThread[threadId]?.orchestrationWorker ||
      !!(thread?.parentThreadId && workerPrefix.test(thread.title))
    )
  })
  if (!count || worker) return null
  const issue = agentRequestIssue(
    count,
    currentProvider?.providerKind ?? currentProvider?.id
  )
  return (
    <div
      role="status"
      className="flex w-full min-w-0 items-center gap-1.5 px-4 pt-2 pb-1 text-xs leading-4 text-muted-foreground"
    >
      <UsersIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">
        {issue ?? agentRequestSummary(count, currentModelName)}
      </span>
    </div>
  )
}

const CARET_NAVIGATION_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "ArrowUp",
  "ArrowDown",
])

export function ChatComposer(props: ChatComposerProps) {
  const sampleTab = useContext(SampleTabContext)
  const attachmentDrafts = usePaneAttachmentDrafts(props.threadId, sampleTab)
  const projectDraft = useContext(NewChatProjectContext)
  const {
    threadId = null,
    isActive = true,
    activatePane,
    handleSubmit,
    handleStop,
    handleVoiceClick,
    handleVoiceContextMenu,
    minimalChat,
    thinkingMode,
    setThinkingMode,
    autonomousMode,
    autonomousStatus,
    chatMode,
    setChatMode,
    permissionLevel,
    setPermissionLevel,
    contextWindow,
    setContextWindow,
    fastMode,
    setFastMode,
    currentModelName,
    selectedProvider,
    currentProvider,
    selectedProviderId,
    selectedModel,
    setSelectedModel,
    setSelectedProviderId,
    providers,
    favoriteEntries,
    toggleFavorite,
    isFavorite,
    isLmStudio,
    isStreaming,
    modelPickerOpen,
    setModelPickerOpen,
    planFollowUpActive,
    voiceSetupComplete,
    deepgram,
    setTerminalOpen,
    setVoiceModalOpen,
    setAutonomousDialogOpen,
    checkSlash,
    checkMention,
    appMode,
    activeProjectPath,
    submitToThread,
  } = props
  // Several models chosen in a new chat: one chat per model on send.
  const submitWithCompare = useCompareSubmit({
    threadId,
    providers,
    chatMode,
    selectedProviderId,
    selectedModel,
    thinkingMode,
    handleSubmit,
    submitToThread,
  })
  // Ctrl/Cmd+Enter while the agent works sends the other way than Enter
  // (queue or steer). The choice is armed only while the key starts the
  // form's submit and is then bound to that submit event, so a submit that
  // never reaches `onSubmit` cannot leave it behind for the next one.
  const armedDelivery = useRef<WhileWorkingDelivery | undefined>(undefined)
  const deliveryBySubmit = useRef(new WeakMap<Event, WhileWorkingDelivery>())
  const fileContextEnabled = useAppearanceStore((s) => s.fileContextEnabled)
  // The compact composer's own look, chosen in the sidebar's Appearance menu.
  const composerStyle = useComposerStyle()
  const simpleInput = minimalChat && composerStyle === "simple"
  const detailedCard = minimalChat && !simpleInput
  const projectBehavior = useBetterC0deProjectBehavior(activeProjectPath)
  const handleAttachmentError = useCallback((error: { message: string }) => {
    handleError(new Error(error.message), { source: "chat-attachments" })
  }, [])
  const { inputId, voice } = useComposerVoice(deepgram, sampleTab ?? threadId)
  /* Props forwarded to both footer variants */
  const footerProps: ComposerFooterProps = {
    threadId,
    handleSubmit,
    handleStop,
    handleVoiceClick: () => handleVoiceClick(threadId, inputId),
    handleVoiceContextMenu,
    thinkingMode,
    setThinkingMode,
    autonomousMode,
    autonomousStatus,
    chatMode,
    setChatMode,
    permissionLevel,
    setPermissionLevel,
    contextWindow,
    setContextWindow,
    fastMode,
    setFastMode,
    currentModelName,
    selectedProvider,
    currentProvider,
    selectedProviderId,
    selectedModel,
    setSelectedModel,
    setSelectedProviderId,
    providers,
    favoriteEntries,
    toggleFavorite,
    isFavorite,
    isLmStudio,
    isStreaming,
    modelPickerOpen,
    setModelPickerOpen,
    planFollowUpActive,
    voiceSetupComplete,
    deepgram: voice,
    setTerminalOpen,
    setVoiceModalOpen,
    setAutonomousDialogOpen,
    appMode,
  }

  const textarea = (
    <ComposerVoiceTextarea
      id={inputId}
      threadId={threadId}
      placeholder={
        props.newChat
          ? "Help me brainstorm ideas for…"
          : simpleInput
            ? "What should we build?"
            : affectUI
              ? fileContextEnabled
                ? "Ask anything, @ for files, / for commands"
                : "Ask anything, / for commands"
              : minimalChat
                ? "Just get started"
                : fileContextEnabled
                  ? "Message BetterC0de — / for commands and skills, @ for files"
                  : "Message BetterC0de — / for commands and skills"
      }
      className={cn(
        simpleInput
          ? "min-h-9 px-2 py-2 text-[0.9375rem] leading-5 font-normal select-text md:text-[0.9375rem]"
          : minimalChat
            ? "min-h-28 py-3.5 pl-3 text-[13px] leading-5"
            : "min-h-44 pt-5 pl-4 text-base"
      )}
      onChange={(e) => {
        checkSlash(e.target.value, e.target.selectionStart)
        checkMention(e.target.value)
      }}
      onClick={(e) => {
        checkSlash(e.currentTarget.value, e.currentTarget.selectionStart)
      }}
      onKeyUp={(e) => {
        // Text changes already run onChange. Recheck only caret navigation,
        // so Escape and a completed selection stay dismissed on key release.
        if (!CARET_NAVIGATION_KEYS.has(e.key)) return
        checkSlash(e.currentTarget.value, e.currentTarget.selectionStart)
      }}
      onKeyDown={(e) => {
        // Idle, Ctrl+Enter keeps inserting a line and Cmd+Enter sends.
        if (
          !isStreaming ||
          e.key !== "Enter" ||
          !(e.ctrlKey || e.metaKey) ||
          e.shiftKey ||
          e.altKey ||
          e.nativeEvent.isComposing ||
          !e.currentTarget.value.trim()
        )
          return
        e.preventDefault()
        const form = e.currentTarget.form
        if (!form) return
        armedDelivery.current = alternateDelivery(
          useSettingsStore.getState().whileWorkingEnter
        )
        try {
          form.requestSubmit()
        } finally {
          armedDelivery.current = undefined
        }
      }}
    />
  )

  return (
    // `PromptInputProvider` lifts the textarea state into a controller
    // context so `ComposerDraftSync` can read/write per-thread drafts.
    // `resetKey` swaps text + attachments in place on thread switch instead of
    // keying the provider (which used to unmount and rebuild the entire
    // composer, Radix menus, and ComposerContextChips git probe every switch).
    <PromptInputProvider
      resetKey={sampleTab ?? threadId ?? undefined}
      attachmentDrafts={attachmentDrafts}
      keepDraftOnReset={!!threadId && projectDraft?.target === threadId}
      initialInput={
        sampleTab
          ? (sampleDrafts.get(sampleTab) ?? "")
          : threadId
            ? useChatStore.getState().getDraft(threadId)
            : ""
      }
    >
      {/* Only Detailed wraps the input in a separate project strip. */}
      <div
        data-composer-layout={minimalChat ? composerStyle : "full"}
        className={cn(
          detailedCard
            ? "w-full rounded-2xl border border-border/50 bg-sidebar p-1.5"
            : simpleInput
              ? "w-full"
              : "contents"
        )}
      >
        {detailedCard && (
          <ComposerContextChips
            threadId={threadId}
            activatePane={activatePane}
          />
        )}
        <PromptInput
          imageAttachmentPolicy={projectBehavior.imageAttachmentPolicy}
          multiple
          onError={handleAttachmentError}
          onSubmitCapture={(event) => {
            if (armedDelivery.current)
              deliveryBySubmit.current.set(
                event.nativeEvent,
                armedDelivery.current
              )
          }}
          onSubmit={async (message, event) => {
            const delivery = deliveryBySubmit.current.get(event.nativeEvent)
            const result = await submitWithCompare(
              delivery ? { ...message, delivery } : message
            )
            // A switch during a pending send has already flushed the old
            // text. Only clear that thread's unchanged draft after success.
            if (result !== false && threadId && !sampleTab && message.text) {
              const store = useChatStore.getState()
              if (store.getDraft(threadId) === message.text)
                store.setDraft(threadId, "")
            }
            return result
          }}
          className={cn(
            simpleInput
              ? "w-full [&>[data-slot=input-group]]:rounded-[28px] [&>[data-slot=input-group]]:border-border/50 [&>[data-slot=input-group]]:bg-card [&>[data-slot=input-group]]:shadow-sm [&>[data-slot=input-group]:focus-within]:border-ring/60"
              : minimalChat
                ? "w-full [&_[data-slot=input-group]]:rounded-xl [&_[data-slot=input-group]]:border-transparent [&_[data-slot=input-group]]:bg-background [&_[data-slot=input-group]]:shadow-none [&_[data-slot=input-group]]:transition-colors [&_[data-slot=input-group]:focus-within]:border-border/60"
                : "[&_[data-slot=input-group]]:border-ring/30 [&_[data-slot=input-group]]:ring-4 [&_[data-slot=input-group]]:ring-ring/8 [&_[data-slot=input-group]]:transition-[border-color] [&_[data-slot=input-group]]:duration-100 [&_[data-slot=input-group]:focus-within]:border-ring/50",
            autonomousMode &&
              autonomousStatus === "working" &&
              "ring-primary/20"
          )}
        >
          {sampleTab && <SampleDraftSync tab={sampleTab} />}
          <ComposerDraftSync threadId={threadId} isActive={isActive} />
          {(!sampleTab || isActive) && (
            <>
              <ComposerPromptHistorySync threadId={threadId} />
              <ComposerInsertPromptSync threadId={threadId} />
            </>
          )}
          <ComposerAttachments simple={minimalChat} />
          {appMode === "design" && !sampleTab && (
            <CanvasComposerHint threadId={threadId} />
          )}
          <MentionChips
            threadId={threadId}
            skills={selectedProvider?.skills ?? []}
          />
          {!minimalChat && (
            <div className="pointer-events-none absolute top-2 right-2 z-10">
              <div className="pointer-events-auto">
                <ComposerInlineModelTrigger {...footerProps} />
              </div>
            </div>
          )}
          {!simpleInput && textarea}
          {/* The footer is its own container so the chips can react to the
            column they live in (design side panel vs. wide agent chat). */}
          <ComposerCompareBar {...footerProps} />
          {!sampleTab && chatMode === "agent" && !planFollowUpActive && (
            <AgentRequestHint {...footerProps} />
          )}
          <ComposerOrchestrationBadge {...footerProps} />
          <PromptInputFooter
            className={cn(
              "@container",
              simpleInput && "p-[9px]",
              detailedCard && "gap-0.5 px-2 pt-0 pb-2"
            )}
          >
            {minimalChat ? (
              <ComposerMinimalFooter
                {...footerProps}
                newChat={props.newChat}
                inlineInput={simpleInput && textarea}
                activatePane={activatePane}
              />
            ) : (
              <ComposerFullFooter
                {...footerProps}
                newChat={props.newChat}
                activatePane={activatePane}
              />
            )}
          </PromptInputFooter>
        </PromptInput>
      </div>
    </PromptInputProvider>
  )
}
