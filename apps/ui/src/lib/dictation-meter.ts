import { rms } from "./local-speech/segmenter"

export type LevelListener = (level: number) => void

/** Match voice setup's speech range, with a quiet floor for room noise. */
export function microphoneLevel(chunk: Float32Array): number {
  return Math.min(1, Math.sqrt(Math.max(0, rms(chunk) - 0.003) * 6))
}

/** Inspect the stream already owned by the cloud recorder. Monitoring is
 * optional and never owns the tracks or connects them to a speaker. */
export function watchMicrophoneLevel(
  stream: MediaStream,
  publish: LevelListener
) {
  let context: AudioContext | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  const stop = () => {
    clearInterval(timer)
    source?.disconnect()
    void context?.close().catch(() => {})
    source = undefined
    context = undefined
  }
  try {
    context = new AudioContext()
    source = context.createMediaStreamSource(stream)
    const analyser = context.createAnalyser()
    analyser.fftSize = 2048
    source.connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    timer = setInterval(() => {
      if (document.visibilityState === "hidden") return
      analyser.getFloatTimeDomainData(samples)
      publish(microphoneLevel(samples))
    }, 80)
  } catch {
    // AudioContext may be unavailable even though MediaRecorder works.
    stop()
  }
  return stop
}
