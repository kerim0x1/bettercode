import { useEffect, useRef, useState } from "react"
import { Loader2Icon } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useAudioDevices } from "@/components/ai-elements/audio-devices"

const BARS = 28

/**
 * The microphone's input level, 0 to 1, while `active`. Opens its own
 * stream so the user can check the right microphone is picked up.
 */
function useMicLevel(deviceId: string, active: boolean): number {
  const [level, setLevel] = useState(0)
  const smoothed = useRef(0)

  useEffect(() => {
    if (!active) return
    let cancelled = false
    let frame = 0
    let stream: MediaStream | null = null
    let context: AudioContext | null = null
    const release = () => {
      for (const track of stream?.getTracks() ?? []) track.stop()
      stream = null
      void context?.close().catch(() => {})
      context = null
    }
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: deviceId ? { deviceId: { exact: deviceId } } : true,
        })
        // The permission prompt can outlive the dialog or a device switch.
        if (cancelled) return release()
        context = new AudioContext()
        const analyser = context.createAnalyser()
        analyser.fftSize = 1024
        context.createMediaStreamSource(stream).connect(analyser)
        const samples = new Float32Array(analyser.fftSize)
        const tick = () => {
          analyser.getFloatTimeDomainData(samples)
          let sum = 0
          for (const value of samples) sum += value * value
          // Speech sits around 0.02–0.2 RMS; a square root spreads it over
          // the meter.
          const next = Math.min(
            1,
            Math.sqrt(Math.sqrt(sum / samples.length) * 6)
          )
          smoothed.current = Math.max(next, smoothed.current * 0.85)
          setLevel(smoothed.current)
          frame = requestAnimationFrame(tick)
        }
        tick()
      } catch {
        release()
        if (!cancelled) setLevel(0)
      }
    })()
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      release()
      smoothed.current = 0
      setLevel(0)
    }
  }, [deviceId, active])

  return level
}

function LevelMeter({
  deviceId,
  active,
}: {
  deviceId: string
  active: boolean
}) {
  const level = useMicLevel(deviceId, active)
  const lit = Math.round(level * BARS)
  return (
    <div className="flex items-center gap-2.5">
      <div
        role="meter"
        aria-label="Microphone level"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(level * 100)}
        className="flex h-4 flex-1 items-center gap-[3px]"
      >
        {Array.from({ length: BARS }, (_, index) => (
          <span
            key={index}
            className={cn(
              "h-full flex-1 rounded-full",
              index < lit
                ? index >= BARS - 3
                  ? "bg-warning"
                  : "bg-primary"
                : "bg-foreground/10"
            )}
          />
        ))}
      </div>
      <span className="w-24 shrink-0 text-right text-[11px] text-muted-foreground">
        {lit > 1 ? "Hearing you" : "Say something"}
      </span>
    </div>
  )
}

/** Microphone choice with a live level meter, so a wrong input shows at once. */
export function VoiceMicField({
  value,
  onChange,
  active,
}: {
  value: string
  onChange: (deviceId: string) => void
  /** Listen for the meter; off while the dialog is closed. */
  active: boolean
}) {
  const { devices, error, loading, hasPermission, loadDevices } =
    useAudioDevices()
  const asked = useRef(false)

  // Ask for the microphone once per opening; a refusal must not loop.
  useEffect(() => {
    if (!active) {
      asked.current = false
      return
    }
    if (asked.current || hasPermission || loading) return
    asked.current = true
    void loadDevices()
  }, [active, hasPermission, loading, loadDevices])

  return (
    <div className="space-y-2">
      {loading && devices.length === 0 ? (
        <div className="flex h-9 items-center gap-2 rounded-3xl bg-input/50 px-3 text-sm text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" aria-hidden="true" />
          Loading microphones…
        </div>
      ) : (
        <Select
          value={value || "default"}
          onValueChange={(next) => onChange(next === "default" ? "" : next)}
        >
          <SelectTrigger aria-label="Microphone" className="w-full min-w-0">
            <SelectValue placeholder="System default microphone" />
          </SelectTrigger>
          <SelectContent
            position="popper"
            className="max-h-64 w-(--radix-select-trigger-width) min-w-(--radix-select-trigger-width)"
          >
            <SelectItem value="default">System default</SelectItem>
            {devices
              .filter(
                (device) => device.deviceId && device.deviceId !== "default"
              )
              .map((device) => (
                <SelectItem key={device.deviceId} value={device.deviceId}>
                  {device.label || `Microphone ${device.deviceId.slice(0, 8)}`}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      )}
      {error && (
        <p role="alert" className="text-[11.5px] text-destructive">
          {error}
        </p>
      )}
      <LevelMeter deviceId={value} active={active && hasPermission} />
    </div>
  )
}
