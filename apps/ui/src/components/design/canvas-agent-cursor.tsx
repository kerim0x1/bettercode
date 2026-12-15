import { useEffect, useState } from "react"
import { MousePointer2Icon } from "lucide-react"
import type { CanvasAgentActivity } from "@/hooks/use-canvas-agent"
import type { CanvasPoint } from "@/lib/project-canvas"

/** Project actual edits into screen space, keeping the cursor readable at any zoom. */
export function CanvasAgentCursor({
  activity,
  pan,
  zoom,
  dismiss,
}: {
  activity: CanvasAgentActivity
  pan: CanvasPoint
  zoom: number
  dismiss: () => void
}) {
  const { steps, complete } = activity
  const [index, setIndex] = useState(0)
  const reduced =
    typeof document !== "undefined" &&
    (document.documentElement.classList.contains("animations-disabled") ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  const current = reduced ? Math.max(steps.length - 1, 0) : index
  const pending = current < steps.length - 1
  const step = steps[current]
  useEffect(() => {
    // Let the timer advance even when new rows arrive faster than it ticks.
    if (pending) {
      const timer = setTimeout(() => setIndex(index + 1), 230)
      return () => clearTimeout(timer)
    }
    if (complete) {
      const timer = setTimeout(dismiss, 1600)
      return () => clearTimeout(timer)
    }
  }, [index, pending, complete, dismiss])

  if (!step) return null
  const rect = step.rect
  const x = pan.x + (rect.x + rect.width * 0.72) * zoom
  const y = pan.y + (rect.y + rect.height * 0.68) * zoom
  return (
    <div
      data-canvas-agent-cursor
      className="pointer-events-none absolute inset-0 z-30 overflow-hidden select-none"
    >
      {/* An unfinished fence is a preview. It never mutates the saved board. */}
      {!complete &&
        steps.map(
          ({ rect, text }, i) =>
            rect.width > 0 && (
              <div
                key={i}
                aria-hidden="true"
                className="absolute grid place-items-center overflow-hidden rounded-lg border border-dashed border-foreground/50 bg-card/80 p-1 text-center text-xs text-card-foreground"
                style={{
                  left: pan.x + rect.x * zoom,
                  top: pan.y + rect.y * zoom,
                  width: rect.width * zoom,
                  height: rect.height * zoom,
                }}
              >
                <span className="line-clamp-2">{text}</span>
              </div>
            )
        )}
      <div
        className="canvas-agent-pointer absolute"
        style={{ left: x, top: y }}
      >
        <MousePointer2Icon
          aria-hidden="true"
          className="size-6 -translate-x-1 -translate-y-1 fill-foreground text-background drop-shadow-sm"
          strokeWidth={1.5}
        />
      </div>
      <div
        role="status"
        className="canvas-agent-pointer absolute flex max-w-[calc(100%-16px)] items-center gap-1.5 rounded-lg rounded-tl-sm bg-foreground px-2 py-1 text-[11px] font-medium whitespace-nowrap text-background shadow-md"
        style={{
          left: `clamp(8px, ${x + 13}px, 100% - 143px)`,
          top: `clamp(8px, ${y + 15}px, 100% - 34px)`,
        }}
      >
        Agent <span className="opacity-60">·</span>
        {complete && !pending
          ? `${steps.length} ${steps.length === 1 ? "edit" : "edits"}`
          : step.label}
      </div>
    </div>
  )
}
