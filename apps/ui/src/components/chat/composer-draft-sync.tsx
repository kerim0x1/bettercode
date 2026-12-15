import { useEffect, useRef, useState } from "react"
import {
  type AttachmentDrafts,
  usePromptInputController,
} from "@/components/ai-elements/prompt-input"
import { useChatStore } from "@/lib/chat-store"
import {
  RESTORE_COMPOSER_DRAFT_EVENT,
  type RestoreComposerDraftEventDetail,
} from "@/lib/composer-draft-events"

const DRAFT_SYNC_DEBOUNCE_MS = 200

// Each mounted pane owns its unsent files. They are never persisted or shared
// with another pane, and deleting a conversation also releases its files.
export function usePaneAttachmentDrafts(
  threadId?: string | null,
  sampleTab?: string
) {
  const [drafts] = useState<AttachmentDrafts>(() => new Map())
  useEffect(() => {
    if (sampleTab) return
    const prune = () => {
      if (!drafts.size) return
      const { threads } = useChatStore.getState()
      for (const id of drafts.keys()) {
        if (!threads.some((thread) => thread.id === id)) drafts.delete(id)
      }
    }
    // The thread that just left the screen may itself have been deleted.
    prune()
    return useChatStore.subscribe((state, previous) => {
      if (state.threads.length < previous.threads.length) prune()
    })
  }, [drafts, threadId, sampleTab])
  return drafts
}

/** ChatComposer keys its controller by thread and initializes it from that draft. */
export function ComposerDraftSync({
  threadId,
  isActive,
}: {
  threadId: string | null
  isActive: boolean
}) {
  const { textInput } = usePromptInputController()
  const { value, setInput } = textInput
  const pendingRef = useRef<{ threadId: string; value: string } | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flushPending = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const pending = pendingRef.current
    if (pending) {
      pendingRef.current = null
      useChatStore.getState().setDraft(pending.threadId, pending.value)
    }
  }

  useEffect(() => {
    if (pendingRef.current && pendingRef.current.threadId !== threadId) {
      flushPending()
    }
    if (!threadId) return
    // Avoid redundant store writes and debounce timers when the input already
    // matches the persisted draft (for example right after switching threads).
    if (useChatStore.getState().getDraft(threadId) === value) {
      if (pendingRef.current?.threadId === threadId) {
        pendingRef.current = null
      }
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      return
    }
    if (value === "") {
      pendingRef.current = { threadId, value }
      flushPending()
      return
    }
    pendingRef.current = { threadId, value }
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(flushPending, DRAFT_SYNC_DEBOUNCE_MS)
  }, [threadId, value])

  useEffect(() => {
    return () => {
      flushPending()
    }
  }, [])

  useEffect(() => {
    const onRestore = (event: Event) => {
      const detail = (event as CustomEvent<RestoreComposerDraftEventDetail>)
        .detail
      if (!detail || typeof detail.text !== "string") return
      if (
        detail.threadId !== undefined ? detail.threadId !== threadId : !isActive
      )
        return
      setInput(detail.text)
    }
    window.addEventListener(RESTORE_COMPOSER_DRAFT_EVENT, onRestore)
    return () =>
      window.removeEventListener(RESTORE_COMPOSER_DRAFT_EVENT, onRestore)
  }, [threadId, isActive, setInput])
  return null
}
