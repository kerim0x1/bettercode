import pcmCaptureWorkletUrl from "./pcm-capture.worklet.ts?worker&url"
import { resampleTo16k, SAMPLE_RATE } from "./segmenter"

export interface MicCapture {
  stop(): void
}

interface MicCaptureOptions {
  readonly deviceId: string
  /** 16 kHz mono PCM, about every 100 ms. */
  readonly onChunk: (chunk: Float32Array) => void
}

/**
 * Opens the microphone and streams 16 kHz mono samples. Chromium resamples
 * the input when the context runs at 16 kHz; a context that refuses that
 * rate is resampled here instead.
 */
export async function startMicCapture({
  deviceId,
  onChunk,
}: MicCaptureOptions): Promise<MicCapture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  })
  try {
    return await captureStream(stream, onChunk)
  } catch (error) {
    for (const track of stream.getTracks()) track.stop()
    throw error
  }
}

async function captureStream(
  stream: MediaStream,
  onChunk: (chunk: Float32Array) => void
): Promise<MicCapture> {
  let context: AudioContext
  try {
    context = new AudioContext({ sampleRate: SAMPLE_RATE })
  } catch {
    context = new AudioContext()
  }
  const rate = context.sampleRate
  const deliver = (chunk: Float32Array) => onChunk(resampleTo16k(chunk, rate))
  const source = context.createMediaStreamSource(stream)
  const stopTracks = () => {
    for (const track of stream.getTracks()) track.stop()
  }

  try {
    const node = await workletNode(context, deliver)
    source.connect(node)
    return {
      stop() {
        node.port.onmessage = null
        source.disconnect()
        node.disconnect()
        stopTracks()
        void context.close().catch(() => {})
      },
    }
  } catch {
    // Without the worklet, a script processor does the same job on the
    // main thread.
    const processor = context.createScriptProcessor(2048, 1, 1)
    const mute = context.createGain()
    mute.gain.value = 0
    processor.onaudioprocess = (event) =>
      deliver(new Float32Array(event.inputBuffer.getChannelData(0)))
    source.connect(processor)
    processor.connect(mute)
    mute.connect(context.destination)
    return {
      stop() {
        processor.onaudioprocess = null
        source.disconnect()
        processor.disconnect()
        mute.disconnect()
        stopTracks()
        void context.close().catch(() => {})
      },
    }
  }
}

async function workletNode(
  context: AudioContext,
  deliver: (chunk: Float32Array) => void
): Promise<AudioWorkletNode> {
  await context.audioWorklet.addModule(pcmCaptureWorkletUrl)
  const node = new AudioWorkletNode(context, "pcm-capture", {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    channelCount: 1,
  })
  node.port.onmessage = (event: MessageEvent<Float32Array>) =>
    deliver(event.data)
  return node
}
