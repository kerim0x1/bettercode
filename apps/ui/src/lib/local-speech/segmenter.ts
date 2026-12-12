/**
 * Splits live microphone audio into utterances for a model that is not
 * streaming. Whisper transcribes up to 30 seconds at once, so the audio
 * since the last pause is transcribed again every second for live text
 * ("interim") and once more, for good, when the speaker pauses ("commit").
 */

export const SAMPLE_RATE = 16_000

export interface SegmenterOptions {
  /** How often the open utterance is transcribed for live text. */
  readonly interimEveryMs: number
  /** A pause this long ends an utterance. */
  readonly pauseMs: number
  /** Less speech than this is noise, not an utterance. */
  readonly minSpeechMs: number
  /** Utterances are cut here, under Whisper's 30-second window. */
  readonly maxUtteranceMs: number
  /** Audio kept from before the first loud chunk, so onsets survive. */
  readonly preRollMs: number
  /** Silence kept after the last word. */
  readonly tailMs: number
  /** Lowest RMS that counts as speech; noisier rooms raise it. */
  readonly minThreshold: number
}

export const DEFAULT_SEGMENTER_OPTIONS: SegmenterOptions = {
  interimEveryMs: 1_000,
  pauseMs: 800,
  minSpeechMs: 250,
  maxUtteranceMs: 24_000,
  preRollMs: 400,
  tailMs: 300,
  minThreshold: 0.01,
}

export type SegmenterAction = "interim" | "commit" | null

function samples(ms: number): number {
  return Math.round((ms / 1000) * SAMPLE_RATE)
}

export function rms(chunk: Float32Array): number {
  if (chunk.length === 0) return 0
  let sum = 0
  for (const value of chunk) sum += value * value
  return Math.sqrt(sum / chunk.length)
}

function concat(
  chunks: ReadonlyArray<Float32Array>,
  length: number
): Float32Array {
  const out = new Float32Array(length)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk.subarray(0, Math.min(chunk.length, length - offset)), offset)
    offset += chunk.length
    if (offset >= length) break
  }
  return out
}

export class SpeechSegmenter {
  private readonly options: SegmenterOptions
  private chunks: Float32Array[] = []
  private length = 0
  private speech = 0
  private trailingSilence = 0
  private sinceInterim = 0
  /** Running estimate of the room's quiet level. */
  private noiseFloor = 0.004

  constructor(options: Partial<SegmenterOptions> = {}) {
    this.options = { ...DEFAULT_SEGMENTER_OPTIONS, ...options }
  }

  /** Whether the open utterance holds enough speech to transcribe. */
  get hasSpeech(): boolean {
    return this.speech >= samples(this.options.minSpeechMs)
  }

  /** Adds 16 kHz audio and says what the caller should transcribe now. */
  push(chunk: Float32Array): SegmenterAction {
    const level = rms(chunk)
    const threshold = Math.max(this.options.minThreshold, this.noiseFloor * 2.5)
    const loud = level >= threshold
    if (!loud) this.noiseFloor = this.noiseFloor * 0.95 + level * 0.05

    if (this.speech === 0 && !loud) {
      this.keepPreRoll(chunk)
      return null
    }
    this.chunks.push(chunk)
    this.length += chunk.length
    this.sinceInterim += chunk.length
    if (loud) {
      this.speech += chunk.length
      this.trailingSilence = 0
    } else {
      this.trailingSilence += chunk.length
    }

    if (!this.hasSpeech) {
      // A click or a cough: drop it once the room is quiet again.
      if (this.trailingSilence >= samples(this.options.pauseMs)) this.reset()
      return null
    }
    if (
      this.trailingSilence >= samples(this.options.pauseMs) ||
      this.length >= samples(this.options.maxUtteranceMs)
    ) {
      return "commit"
    }
    if (this.sinceInterim >= samples(this.options.interimEveryMs)) {
      this.sinceInterim = 0
      return "interim"
    }
    return null
  }

  /** The open utterance so far, for live text. */
  snapshot(): Float32Array {
    return concat(this.chunks, this.length)
  }

  /**
   * Ends the open utterance and returns its audio, trimmed to a short tail
   * of silence, or `null` when it held no speech.
   */
  take(): Float32Array | null {
    const keep =
      this.length -
      Math.max(0, this.trailingSilence - samples(this.options.tailMs))
    const audio = this.hasSpeech ? concat(this.chunks, keep) : null
    this.reset()
    return audio
  }

  private keepPreRoll(chunk: Float32Array): void {
    this.chunks.push(chunk)
    this.length += chunk.length
    const limit = samples(this.options.preRollMs)
    while (
      this.chunks.length > 1 &&
      this.length - this.chunks[0]!.length >= limit
    ) {
      this.length -= this.chunks.shift()!.length
    }
  }

  private reset(): void {
    this.chunks = []
    this.length = 0
    this.speech = 0
    this.trailingSilence = 0
    this.sinceInterim = 0
  }
}

/** Linear resampling, for microphones the audio context cannot open at 16 kHz. */
export function resampleTo16k(
  input: Float32Array,
  fromRate: number
): Float32Array {
  if (fromRate === SAMPLE_RATE) return input
  const ratio = fromRate / SAMPLE_RATE
  const out = new Float32Array(Math.floor(input.length / ratio))
  for (let index = 0; index < out.length; index++) {
    const position = index * ratio
    const left = Math.floor(position)
    const right = Math.min(left + 1, input.length - 1)
    const weight = position - left
    out[index] =
      (input[left] ?? 0) * (1 - weight) + (input[right] ?? 0) * weight
  }
  return out
}
