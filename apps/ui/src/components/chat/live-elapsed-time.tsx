import { useEffect, useState } from "react"
import { useVisibilityInterval } from "@/hooks/use-visibility-interval"
import { formatDuration } from "@/lib/format-duration"
import { cn } from "@/lib/utils"

/**
 * Live elapsed milliseconds since `startedAt` (epoch ms). Updates on a
 * visibility-aware interval so backgrounded windows do zero work, and snaps
 * to the exact wall-clock delta immediately on focus.
 */
export function useLiveElapsedMs(
  startedAt: number | null | undefined,
  active: boolean,
  intervalMs = 250
): number | null {
  const compute = () =>
    typeof startedAt === "number" && Number.isFinite(startedAt) && startedAt > 0
      ? Math.max(0, Date.now() - startedAt)
      : null

  const [elapsedMs, setElapsedMs] = useState<number | null>(() =>
    active ? compute() : null
  )

  useEffect(() => {
    if (!active) {
      setElapsedMs(null)
      return
    }
    setElapsedMs(compute())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, startedAt])

  useVisibilityInterval(
    () => {
      setElapsedMs(compute())
    },
    intervalMs,
    {
      enabled:
        active && typeof startedAt === "number" && Number.isFinite(startedAt),
      runOnVisible: true,
    }
  )

  return elapsedMs
}

/** Formats a live elapsed working/tool timer with `tabular-nums` to avoid jitter. */
export function formatLiveClock(ms: number): string {
  const safe = Math.max(0, ms)
  if (safe < 10_000) return `${(safe / 1000).toFixed(1)}s`
  return formatDuration(safe)
}

export function LiveElapsedTime({
  startedAt,
  active = true,
  prefix,
  className,
}: {
  startedAt: number | null | undefined
  active?: boolean
  prefix?: string
  className?: string
}) {
  const elapsedMs = useLiveElapsedMs(startedAt, active)
  if (elapsedMs === null) return null
  return (
    <span className={cn("tabular-nums", className)}>
      {prefix ? `${prefix} ` : ""}
      {formatLiveClock(elapsedMs)}
    </span>
  )
}
