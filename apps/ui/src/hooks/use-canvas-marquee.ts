import { useCallback, useRef, useState, type PointerEvent } from "react"
import { normaliseRect } from "@/lib/canvas-selection"
import type { CanvasPoint, CanvasRect } from "@/lib/project-canvas"

/**
 * A selection rectangle dragged out from bare canvas. Like the board's other
 * drags it captures the pointer on an overlay, so passing over a live page
 * cannot strand it.
 */
export function useCanvasMarquee({
  toCanvas,
  onChange,
  onEnd,
}: {
  toCanvas: (client: CanvasPoint) => CanvasPoint
  /** Called as the rectangle grows, for a live selection. */
  onChange: (rect: CanvasRect) => void
  /** Called once, with whether the pointer travelled far enough to count. */
  onEnd: (dragged: boolean) => void
}) {
  const [rect, setRect] = useState<CanvasRect | null>(null)
  const drag = useRef<{
    pointerId: number
    start: CanvasPoint
    startClient: CanvasPoint
  } | null>(null)

  const cancel = useCallback(() => {
    drag.current = null
    setRect(null)
  }, [])

  const begin = (event: PointerEvent) => {
    if (event.button !== 0) return
    // No text selection starts under the sweep.
    event.preventDefault()
    const start = toCanvas({ x: event.clientX, y: event.clientY })
    drag.current = {
      pointerId: event.pointerId,
      start,
      startClient: { x: event.clientX, y: event.clientY },
    }
    setRect({ ...start, width: 0, height: 0 })
  }

  const capture = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || !drag.current) return
      try {
        node.setPointerCapture(drag.current.pointerId)
      } catch {
        cancel()
      }
    },
    [cancel]
  )

  const current = (event: PointerEvent) => {
    const state = drag.current
    if (!state || state.pointerId !== event.pointerId) return null
    return {
      state,
      rect: normaliseRect(
        state.start,
        toCanvas({ x: event.clientX, y: event.clientY })
      ),
    }
  }

  return {
    rect,
    begin,
    overlayProps: {
      ref: capture,
      onPointerMove: (event: PointerEvent) => {
        const next = current(event)
        if (!next) return
        setRect(next.rect)
        onChange(next.rect)
      },
      onPointerUp: (event: PointerEvent) => {
        const next = current(event)
        if (!next) return
        // A press that barely moved is a click on the canvas, not a sweep.
        const dragged =
          Math.hypot(
            event.clientX - next.state.startClient.x,
            event.clientY - next.state.startClient.y
          ) >= 4
        onEnd(dragged)
        cancel()
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
    },
  }
}
