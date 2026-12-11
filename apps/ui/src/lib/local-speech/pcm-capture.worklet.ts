/**
 * Audio worklet that hands the microphone's samples to the window in
 * 100 ms chunks. Runs in the AudioWorkletGlobalScope, which TypeScript's
 * DOM library does not describe, hence the declarations below.
 */

declare const sampleRate: number
declare function registerProcessor(
  name: string,
  processor: new () => AudioWorkletProcessor
): void
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}

const CHUNK_MS = 100

class PcmCaptureProcessor extends AudioWorkletProcessor {
  private readonly size = Math.round((sampleRate * CHUNK_MS) / 1000)
  private buffer = new Float32Array(this.size)
  private filled = 0

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0]
    if (!channel) return true
    let offset = 0
    while (offset < channel.length) {
      const count = Math.min(this.size - this.filled, channel.length - offset)
      this.buffer.set(channel.subarray(offset, offset + count), this.filled)
      this.filled += count
      offset += count
      if (this.filled === this.size) {
        this.port.postMessage(this.buffer, [this.buffer.buffer])
        this.buffer = new Float32Array(this.size)
        this.filled = 0
      }
    }
    return true
  }
}

registerProcessor("pcm-capture", PcmCaptureProcessor)
