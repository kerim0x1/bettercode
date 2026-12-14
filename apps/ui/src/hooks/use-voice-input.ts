import { useCallback, useEffect, useRef, useState } from "react"
import { useDictation } from "@/lib/use-dictation"
import { useVoiceReady, useVoiceStore } from "@/lib/voice-store"
import { onBackendReady } from "@/services/backend/runtime"
import { findComposerTextarea, setComposerInput } from "@/lib/composer-input"
import {
  publishDictationPreview,
  updateDictationDraft,
  type DictationDraft,
} from "@/lib/dictation-preview"

/** A recording owns one textarea; only its unedited provisional suffix is replaceable. */
export function useVoiceInput() {
  const [voiceModalOpen, setVoiceModalOpen] = useState(false)
  const voiceSetupComplete = useVoiceReady()
  const deepgram = useDictation()
  const { start, stop, cancel } = deepgram
  const voiceTarget = useRef<{
    textarea: HTMLTextAreaElement
    thread?: string
    original: string
  } | null>(null)
  const draft = useRef<DictationDraft | null>(null)
  const writingTranscript = useRef(false)
  const removeTargetListeners = useRef<(() => void) | null>(null)
  const pendingVoiceThread = useRef<string | null | undefined>(undefined)
  const pendingInputId = useRef<string | undefined>(undefined)
  const [recordingInputId, setRecordingInputId] = useState<string>()

  useEffect(() => {
    const loadVoiceSettings = () => {
      void useVoiceStore.getState().init()
    }
    loadVoiceSettings()
    return onBackendReady(loadVoiceSettings)
  }, [])

  const releaseTarget = useCallback((discard: "all" | "interim" | "none") => {
    removeTargetListeners.current?.()
    removeTargetListeners.current = null
    const target = voiceTarget.current
    const previous = draft.current
    voiceTarget.current = null
    draft.current = null
    if (!target?.textarea.isConnected) return
    const { textarea, thread, original } = target
    if (
      textarea.closest<HTMLElement>("[data-composer-thread]")?.dataset
        .composerThread !== thread
    )
      return
    if (previous && textarea.value === previous.value) {
      if (discard === "all") setComposerInput(textarea, original)
      else if (discard === "interim" && previous.interimStart != null) {
        setComposerInput(
          textarea,
          previous.value.slice(0, previous.interimStart)
        )
      }
    }
    publishDictationPreview(textarea, {
      value: textarea.value,
      interimStart: null,
    })
  }, [])

  useEffect(() => () => releaseTarget("interim"), [releaseTarget])

  // Only an explicit discard undoes finalized phrases. Manual edits, sends
  // and a different chat reusing the textarea always retain ownership.
  const discardRecording = useCallback(() => {
    releaseTarget("all")
    cancel()
  }, [cancel, releaseTarget])

  const startVoice = useCallback(() => {
    if (voiceTarget.current) return
    const textarea = pendingInputId.current
      ? document.getElementById(pendingInputId.current)
      : findComposerTextarea(pendingVoiceThread.current)
    if (!(textarea instanceof HTMLTextAreaElement)) return
    const ownerThread = textarea.closest<HTMLElement>("[data-composer-thread]")
      ?.dataset.composerThread
    if (
      pendingVoiceThread.current !== undefined &&
      ownerThread !== (pendingVoiceThread.current ?? "")
    )
      return
    setRecordingInputId(textarea.id || undefined)
    const target = { textarea, thread: ownerThread, original: textarea.value }
    voiceTarget.current = target
    draft.current = null

    // Explicit editing or sending takes ownership away from dictation. Late
    // results must never overwrite edits or repopulate a submitted message.
    const takeOwnership = () => {
      if (writingTranscript.current) return
      releaseTarget("none")
      cancel()
    }
    const form = textarea.form
    textarea.addEventListener("input", takeOwnership)
    form?.addEventListener("submit", takeOwnership, true)
    removeTargetListeners.current = () => {
      textarea.removeEventListener("input", takeOwnership)
      form?.removeEventListener("submit", takeOwnership, true)
    }

    const writeTranscript = (text: string, final: boolean) => {
      if (voiceTarget.current !== target) return
      if (
        !textarea.isConnected ||
        textarea.closest<HTMLElement>("[data-composer-thread]")?.dataset
          .composerThread !== ownerThread
      ) {
        releaseTarget("none")
        cancel()
        return
      }
      const next = updateDictationDraft(
        textarea.value,
        draft.current,
        text,
        final
      )
      draft.current = next
      writingTranscript.current = true
      try {
        setComposerInput(textarea, next.value)
        publishDictationPreview(textarea, next)
      } finally {
        writingTranscript.current = false
      }
    }

    void start({
      onInterim: (text) => writeTranscript(text, false),
      onFinal: (text) => writeTranscript(text, true),
      onEnd: () => {
        if (voiceTarget.current === target) releaseTarget("interim")
      },
    })
  }, [start, cancel, releaseTarget])

  const handleVoiceClick = useCallback(
    (threadId?: string | null, inputId?: string) => {
      if (voiceTarget.current) {
        stop()
        return
      }
      pendingVoiceThread.current = threadId
      pendingInputId.current = inputId
      if (!voiceSetupComplete) {
        setVoiceModalOpen(true)
        return
      }
      startVoice()
    },
    [stop, voiceSetupComplete, startVoice]
  )

  const handleVoiceContextMenu = useCallback((event: React.MouseEvent) => {
    event.preventDefault()
    pendingInputId.current = event.currentTarget
      .closest("form")
      ?.querySelector<HTMLTextAreaElement>('textarea[name="message"]')?.id
    pendingVoiceThread.current = event.currentTarget.closest<HTMLElement>(
      "[data-composer-thread]"
    )?.dataset.composerThread
    setVoiceModalOpen(true)
  }, [])

  return {
    voiceModalOpen,
    setVoiceModalOpen,
    voiceSetupComplete,
    deepgram: {
      ...deepgram,
      recordingInputId: deepgram.isRecording ? recordingInputId : undefined,
      release: cancel,
      cancel: discardRecording,
    },
    startVoice,
    handleVoiceClick,
    handleVoiceContextMenu,
  }
}
