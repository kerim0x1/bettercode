import { useEffect, useRef, useState, type ReactNode } from "react"
import { ChevronDownIcon } from "lucide-react"
import { cn } from "@/lib/utils"

/** Lines a long prompt shows before it folds. */
const FOLDED_LINES = 10

type OverflowListener = (overflowing: boolean) => void

// Shared ResizeObserver + single rAF read-then-write batch across all mounted
// user bubbles. Measuring each bubble synchronously inside `useLayoutEffect`
// forced 1 layout flush per message (~20 thrashing cycles on a chat switch).
const listenersByElement = new WeakMap<Element, OverflowListener>()
const pendingMeasure = new Set<HTMLElement>()
let measureFrame: number | null = null
let sharedObserver: ResizeObserver | null = null

function flushMeasurements(): void {
  measureFrame = null
  if (pendingMeasure.size === 0) return
  const batch = Array.from(pendingMeasure)
  pendingMeasure.clear()
  // Phase 1: read every element's layout in one pass (1 style/layout recalc).
  const results: Array<[OverflowListener, boolean]> = []
  for (const element of batch) {
    const listener = listenersByElement.get(element)
    if (!listener || !element.isConnected) continue
    results.push([listener, element.scrollHeight > element.clientHeight + 1])
  }
  // Phase 2: dispatch state updates after all DOM reads finish.
  for (const [listener, isOverflowing] of results) {
    listener(isOverflowing)
  }
}

function scheduleMeasure(element: HTMLElement): void {
  pendingMeasure.add(element)
  if (measureFrame !== null) return
  if (typeof requestAnimationFrame === "function") {
    measureFrame = requestAnimationFrame(flushMeasurements)
  } else {
    flushMeasurements()
  }
}

function getSharedResizeObserver(): ResizeObserver | null {
  if (typeof ResizeObserver === "undefined") return null
  if (!sharedObserver) {
    sharedObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target instanceof HTMLElement) {
          scheduleMeasure(entry.target)
        }
      }
    })
  }
  return sharedObserver
}

/**
 * The text of the user's own message on its `bg-muted` surface
 * (`rounded-2xl`, 14px by 8px inside). It folds after ten lines, so a long
 * prompt (pasted logs, an imported brief) does not fill the screen: "Show
 * more" opens it in place and "Show less" folds it again; short messages
 * render unchanged. The fold is a whole number of lines (`lh`), so it never
 * cuts a line in half.
 */
export function ClampedUserText({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)

  useEffect(() => {
    if (expanded) return
    const element = box.current
    if (!element) return
    listenersByElement.set(element, setOverflowing)
    scheduleMeasure(element)
    const observer = getSharedResizeObserver()
    observer?.observe(element)
    return () => {
      listenersByElement.delete(element)
      pendingMeasure.delete(element)
      observer?.unobserve(element)
    }
  }, [expanded])

  return (
    <div
      data-user-bubble=""
      className="flex max-w-full min-w-0 flex-col rounded-2xl bg-muted px-3.5 py-2"
    >
      <div
        ref={box}
        className={cn("min-w-0", !expanded && "overflow-hidden")}
        style={expanded ? undefined : { maxHeight: `${FOLDED_LINES}lh` }}
      >
        {children}
      </div>
      {(overflowing || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          className="mt-1 -mr-1.5 flex items-center gap-1 self-end rounded-md px-1.5 py-0.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-background/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {expanded ? "Show less" : "Show more"}
          <ChevronDownIcon
            aria-hidden="true"
            className={cn(
              "size-3.5 transition-transform duration-150 motion-reduce:transition-none",
              expanded && "rotate-180"
            )}
          />
        </button>
      )}
    </div>
  )
}
