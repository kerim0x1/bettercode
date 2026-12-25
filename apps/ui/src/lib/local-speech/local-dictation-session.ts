import type { DeepgramCallbacks, DictationPhase } from "../deepgram-session"
import { startMicCapture, type MicCapture } from "./mic-capture"
import { SpeechSegmenter } from "./segmenter"
import { prepareSpeechModel, transcribeSpeech } from "./speech-engine"
import { cleanTranscript } from "./transcript"

/** Room for a large model to load on first use and finish the last words. */
const FINISH_TIMEOUT_MS = 120_000

interface LocalDictationOptions {
  readonly modelId: string
  /** Whisper language code, `null` to detect it. */
  readonly language: string | null
  readonly deviceId: string
  readonly callbacks: DeepgramCallbacks
  readonly onPhase: (phase: DictationPhase) => void
  readonly onAudio?: (chunk: Float32Array) => void
  readonly onError: (message: string) => void
}

function microphoneError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ""
  if (name === "NotAllowedError") return "Microphone access was denied"
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "The selected microphone is not available"
  }
  return error instanceof Error ? error.message : "Could not start recording"
}

/**
 * One recording transcribed on this device. Mirrors `DeepgramSession`:
 * live text arrives through `onInterim` while an utterance is open and is
 * replaced by `onFinal` when the speaker pauses. Recording starts at once;
 * the model loads alongside, and transcriptions wait for it.
 */
export class LocalDictationSession {
  private readonly options: LocalDictationOptions
  private readonly segmenter = new SpeechSegmenter()
  private phase: DictationPhase = "connecting"
  private ended = false
  private capture: MicCapture | null = null
  private queue: Promise<void> = Promise.resolve()
  /** Bumped by every commit, so a late interim never overwrites a final. */
  private utterance = 0
  private finalsQueued = 0
  private interimBusy = false
  private finishTimer: ReturnType<typeof setTimeout> | undefined

  constructor(options: LocalDictationOptions) {
    this.options = options
  }

  async start(): Promise<void> {
    if (this.ended) return
    this.options.onPhase("connecting")
    prepareSpeechModel(this.options.modelId).catch((error: unknown) =>
      this.fail(
        error instanceof Error
          ? error.message
          : "Could not load the speech model"
      )
    )
    try {
      const capture = await startMicCapture({
        deviceId: this.options.deviceId,
        onChunk: (chunk) => this.onChunk(chunk),
      })
      if (this.ended) {
        capture.stop()
        return
      }
      this.capture = capture
      this.phase = "recording"
      this.options.onPhase(this.phase)
    } catch (error) {
      this.fail(microphoneError(error))
    }
  }

  /** Stops listening and waits for the last words to be transcribed. */
  stop(): void {
    if (this.ended || this.phase === "finishing") return
    if (this.phase === "connecting") {
      this.finish()
      return
    }
    this.phase = "finishing"
    this.options.onPhase(this.phase)
    this.capture?.stop()
    this.capture = null
    this.commit(this.segmenter.take())
    this.finishTimer = setTimeout(
      () => this.fail("Transcription took too long. Please try again."),
      FINISH_TIMEOUT_MS
    )
    void this.queue.then(() => this.finish())
  }

  /** Immediate cancellation for unmount, manual editing or submission. */
  cancel(): void {
    this.finish()
  }

  private onChunk(chunk: Float32Array): void {
    if (this.ended || this.phase !== "recording") return
    this.options.onAudio?.(chunk)
    const action = this.segmenter.push(chunk)
    if (action === "commit") this.commit(this.segmenter.take())
    else if (action === "interim") this.interim()
  }

  private interim(): void {
    // Live text is a preview: skip it while a final is still pending.
    if (this.interimBusy || this.finalsQueued > 0) return
    const audio = this.segmenter.snapshot()
    const utterance = this.utterance
    this.interimBusy = true
    this.enqueue(async () => {
      try {
        const text = cleanTranscript(await this.transcribe(audio))
        if (
          !this.ended &&
          text &&
          utterance === this.utterance &&
          this.finalsQueued === 0
        ) {
          this.options.callbacks.onInterim(text)
        }
      } finally {
        this.interimBusy = false
      }
    })
  }

  private commit(audio: Float32Array | null): void {
    this.utterance++
    if (!audio) return
    this.finalsQueued++
    this.enqueue(async () => {
      try {
        const text = cleanTranscript(await this.transcribe(audio))
        // An empty final still clears the live text shown for this utterance.
        if (!this.ended) this.options.callbacks.onFinal(text)
      } finally {
        this.finalsQueued--
      }
    })
  }

  private async transcribe(audio: Float32Array): Promise<string> {
    // A long silence unloads the model and a download replaces it.
    await prepareSpeechModel(this.options.modelId)
    return transcribeSpeech(this.options.modelId, audio, this.options.language)
  }

  private enqueue(job: () => Promise<void>): void {
    this.queue = this.queue.then(job).catch((error: unknown) => {
      this.fail(error instanceof Error ? error.message : "Transcription failed")
    })
  }

  private fail(message: string): void {
    if (this.ended) return
    this.options.onError(message)
    this.finish()
  }

  private finish(): void {
    if (this.ended) return
    this.ended = true
    clearTimeout(this.finishTimer)
    this.capture?.stop()
    this.capture = null
    this.phase = "idle"
    this.options.callbacks.onEnd?.()
    this.options.onPhase("idle")
  }
}
