import { useCallback, useEffect, useRef, useState } from "react"
import { useVoiceStore } from "./voice-store"
import {
  createDeepgramAccessToken,
  getWsPort,
} from "@/services/backend/coreApi"
import { getBackendMode } from "@/services/backend/runtime"
import { HttpError } from "./errors/types"
import {
  DeepgramSession,
  type DeepgramCallbacks,
  type DictationPhase,
} from "./deepgram-session"
import { findLocalSpeechModel } from "./local-speech/catalog"
import { whisperLanguage } from "./local-speech/languages"
import { LocalDictationSession } from "./local-speech/local-dictation-session"
import { useLocalSpeechStore } from "./local-speech/speech-engine"
import {
  microphoneLevel,
  watchMicrophoneLevel,
  type LevelListener,
} from "./dictation-meter"

export type { DeepgramCallbacks } from "./deepgram-session"

interface DictationSession {
  start(): Promise<void>
  stop(): void
  cancel(): void
}

/**
 * Dictation for the composer, on this device (a local Whisper model) or
 * through Deepgram, as the voice settings choose.
 */
export function useDictation() {
  const [phase, setPhase] = useState<DictationPhase>("idle")
  const [error, setError] = useState<string | null>(null)
  const session = useRef<DictationSession | null>(null)
  // Only the meter should re-render for an audio sample, never the app shell.
  const levels = useRef(new Set<LevelListener>())
  const subscribeLevel = useCallback((listener: LevelListener) => {
    levels.current.add(listener)
    return () => {
      levels.current.delete(listener)
    }
  }, [])
  const mounted = useRef(true)
  const preparing = useLocalSpeechStore((s) => s.preparing)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      session.current?.cancel()
      session.current = null
    }
  }, [])

  const start = useCallback(async (callbacks: DeepgramCallbacks) => {
    if (session.current || !mounted.current) return
    const voice = useVoiceStore.getState()
    let next: DictationSession | null = null
    let stream: MediaStream | undefined
    let stopMeter: (() => void) | undefined
    const publish = (level: number) => {
      for (const listener of levels.current) listener(level)
    }
    const onPhase = (nextPhase: DictationPhase) => {
      if (session.current !== next) return
      if (nextPhase === "recording" && stream) {
        stopMeter = watchMicrophoneLevel(stream, publish)
      } else {
        stopMeter?.()
        stopMeter = undefined
      }
      if (nextPhase === "idle") session.current = null
      if (mounted.current) setPhase(nextPhase)
    }
    const onError = (message: string) => {
      if (mounted.current && session.current === next) setError(message)
    }

    if (voice.voiceEngine === "local") {
      next = new LocalDictationSession({
        modelId: voice.localModelId,
        language: whisperLanguage(voice.voiceLanguage),
        deviceId: voice.micDeviceId,
        onAudio: (chunk) => publish(microphoneLevel(chunk)),
        callbacks,
        onPhase,
        onError,
      })
    } else {
      if (!voice.deepgramConfigured) {
        setError("No Deepgram API key configured")
        callbacks.onEnd?.()
        return
      }
      next = new DeepgramSession({
        language: voice.voiceLanguage,
        getStream: async () => {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: voice.micDeviceId
              ? { deviceId: { exact: voice.micDeviceId } }
              : true,
          })
          return stream
        },
        getAuth: async () => {
          try {
            const { accessToken } = await createDeepgramAccessToken()
            return { protocol: "bearer", credential: accessToken }
          } catch (error) {
            if (error instanceof HttpError) {
              if (
                error.code === "deepgram_grant_forbidden" &&
                getBackendMode() === "local_sidecar"
              ) {
                return { protocol: "relay", port: await getWsPort() }
              }
              if (error.code === "deepgram_key_invalid") {
                throw new Error(
                  "Deepgram rejected the saved key. Replace it in voice settings."
                )
              }
              if (error.code === "deepgram_rate_limited") {
                throw new Error(
                  "Deepgram is busy. Wait a moment and try again."
                )
              }
              if (error.code === "deepgram_key_missing") {
                throw new Error("Add a Deepgram key in voice settings.")
              }
            }
            throw new Error(
              "Could not reach Deepgram with the saved key. Check your connection and try again."
            )
          }
        },
        callbacks,
        onPhase,
        onError,
      })
    }
    setError(null)
    session.current = next
    await next.start()
  }, [])

  const stop = useCallback(() => session.current?.stop(), [])
  const cancel = useCallback(() => session.current?.cancel(), [])
  const clearError = useCallback(() => setError(null), [])
  const preparingModel = preparing ? findLocalSpeechModel(preparing) : undefined

  return {
    phase,
    subscribeLevel,
    isRecording: phase !== "idle",
    isFinalizing: phase === "finishing",
    error,
    /** Shown while a local model loads for the first words. */
    notice:
      phase !== "idle" && preparingModel
        ? `Loading ${preparingModel.name}…`
        : null,
    start,
    stop,
    cancel,
    clearError,
  }
}
