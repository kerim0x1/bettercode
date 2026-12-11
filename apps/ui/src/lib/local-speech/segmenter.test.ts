import { describe, expect, it } from "vitest"
import { SAMPLE_RATE, SpeechSegmenter, resampleTo16k, rms } from "./segmenter"

const CHUNK = SAMPLE_RATE / 10 // 100 ms

function tone(amplitude: number): Float32Array {
  const chunk = new Float32Array(CHUNK)
  for (let index = 0; index < CHUNK; index++) {
    chunk[index] =
      amplitude * Math.sin((2 * Math.PI * 220 * index) / SAMPLE_RATE)
  }
  return chunk
}

const speech = () => tone(0.2)
const silence = () => new Float32Array(CHUNK)

function feed(segmenter: SpeechSegmenter, chunks: Float32Array[]) {
  return chunks.map((chunk) => segmenter.push(chunk))
}

describe("SpeechSegmenter", () => {
  it("asks for live text every second while someone speaks", () => {
    const segmenter = new SpeechSegmenter()
    const actions = feed(segmenter, Array.from({ length: 25 }, speech))
    expect(actions.filter((action) => action === "interim")).toHaveLength(2)
    expect(actions).not.toContain("commit")
  })

  it("commits the utterance after a pause", () => {
    const segmenter = new SpeechSegmenter()
    feed(segmenter, Array.from({ length: 10 }, speech))
    const actions = feed(segmenter, Array.from({ length: 8 }, silence))
    expect(actions.at(-1)).toBe("commit")
    const audio = segmenter.take()
    // One second of speech plus the 300 ms tail of silence.
    expect(audio?.length).toBe(13 * CHUNK)
    expect(segmenter.hasSpeech).toBe(false)
  })

  it("keeps a short pre-roll so the first syllable survives", () => {
    const segmenter = new SpeechSegmenter()
    feed(segmenter, Array.from({ length: 10 }, silence))
    feed(segmenter, Array.from({ length: 5 }, speech))
    // 400 ms of pre-roll, then the speech.
    expect(segmenter.snapshot().length).toBe(9 * CHUNK)
  })

  it("drops a click that is not followed by speech", () => {
    const segmenter = new SpeechSegmenter()
    const actions = feed(segmenter, [
      speech(),
      ...Array.from({ length: 10 }, silence),
    ])
    expect(actions).not.toContain("commit")
    expect(segmenter.take()).toBeNull()
  })

  it("cuts long monologues below Whisper's 30-second window", () => {
    const segmenter = new SpeechSegmenter({ maxUtteranceMs: 2_000 })
    const actions = feed(segmenter, Array.from({ length: 20 }, speech))
    expect(actions.at(-1)).toBe("commit")
  })

  it("does not take quiet room noise for speech", () => {
    const segmenter = new SpeechSegmenter()
    const actions = feed(
      segmenter,
      Array.from({ length: 30 }, () => tone(0.004))
    )
    expect(actions.every((action) => action === null)).toBe(true)
    expect(segmenter.take()).toBeNull()
  })
})

describe("audio helpers", () => {
  it("measures loudness", () => {
    expect(rms(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5)
    expect(rms(new Float32Array())).toBe(0)
  })

  it("resamples 48 kHz to 16 kHz", () => {
    const input = new Float32Array(4_800).fill(0.25)
    const output = resampleTo16k(input, 48_000)
    expect(output.length).toBe(1_600)
    expect(output[800]).toBeCloseTo(0.25)
    expect(resampleTo16k(input, SAMPLE_RATE)).toBe(input)
  })
})
