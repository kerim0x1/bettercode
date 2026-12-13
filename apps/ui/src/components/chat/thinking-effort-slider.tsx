import { useId, useRef, useState, type CSSProperties } from "react"
import { Slider as SliderPrimitive } from "radix-ui"
import { BrainIcon, RotateCcwIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { affectUI } from "@/lib/ui-preview"
import { Button } from "@/components/ui/button"
import { ReasoningLevelIcon } from "@/components/chat/reasoning-level-icon"
import { reasoningColorClass } from "@/lib/reasoning-appearance"
import {
  isThinkingModeOptionActive,
  type ModelThinkingOption,
} from "@/lib/model-capabilities"
import { normalizeThinkingModeValue } from "@betterc0de/schema"

/** The preference default (`preferences-store`) the reset control returns to. */
export const DEFAULT_THINKING_MODE = "High"

/** Accessible explanation and hover hint for the selected level. */
const DESCRIPTIONS: Readonly<Record<string, string>> = {
  auto: "Uses this model's default reasoning effort.",
  off: "No extended thinking. Responds directly.",
  none: "No extended thinking. Responds directly.",
  minimal: "Minimal reasoning for quick responses.",
  low: "Quick reasoning for straightforward tasks.",
  medium: "Balanced depth for everyday tasks.",
  high: "Thorough reasoning for complex problems.",
  xhigh: "Extra depth for difficult, multi-step problems.",
  max: "Maximum reasoning effort for the hardest tasks.",
  ultrathink: "Maximum reasoning effort for the hardest tasks.",
  ultra: "Extended reasoning at this model's highest effort.",
  ultracode: "Multi-agent orchestration for complex tasks.",
}

function modeKey(mode: string | null): string {
  return mode ? normalizeThinkingModeValue(mode) : "off"
}

/** Position of a mode on the ladder, or -1 when the ladder does not offer it. */
export function thinkingOptionIndex(
  options: ReadonlyArray<ModelThinkingOption>,
  mode: string | null
): number {
  return options.findIndex((option) =>
    isThinkingModeOptionActive(mode, option.mode)
  )
}

/**
 * The preview keeps the model and reset above the slider, with a description below.
 *
 * The level applies on release (or on an arrow key), not on every pixel of a
 * drag, so a drag across five stops is one preference write, not five.
 *
 * `compact` keeps that structure at a smaller scale for the composer's model
 * panel: one header line (icon, level, model, reset) over a slimmer track,
 * with every level named under its stop (a click on a name picks it).
 */
export function ThinkingEffortSlider({
  options,
  thinkingMode,
  modelName,
  selectionKey,
  defaultMode = DEFAULT_THINKING_MODE,
  onSelect,
  compact = false,
  className,
}: {
  options: ReadonlyArray<ModelThinkingOption>
  thinkingMode: string | null
  modelName?: string
  /** Resets a drag when the thread, provider, or model changes. */
  selectionKey?: string
  /** `null` disables the reset control. */
  defaultMode?: string | null
  onSelect: (mode: string | null) => void
  compact?: boolean
  className?: string
}) {
  // A stored mode this ladder does not offer reads as Off rather than as an
  // empty header; `coerceThinkingModeForModel` steps it down on its own.
  const selectedIndex = Math.max(0, thinkingOptionIndex(options, thinkingMode))
  const defaultIndex =
    defaultMode === null ? -1 : thinkingOptionIndex(options, defaultMode)
  const contextKey = JSON.stringify([
    selectionKey ?? modelName,
    options.map((option) => option.mode),
  ])
  const [preview, setPreview] = useState({
    sourceMode: thinkingMode,
    contextKey,
    mode: thinkingMode,
  })
  const previewIsCurrent =
    preview.sourceMode === thinkingMode && preview.contextKey === contextKey
  // Reconcile before rendering, without remounting the focused slider. Keep
  // committed previews until the parent acknowledges them; clearing on commit
  // flashes the old value and conflicts with Radix's keyboard callback order.
  if (!previewIsCurrent) {
    setPreview({ sourceMode: thinkingMode, contextKey, mode: thinkingMode })
  }
  const descriptionId = useId()
  const thumb = useRef<HTMLSpanElement>(null)
  const shownIndex = previewIsCurrent
    ? Math.max(0, thinkingOptionIndex(options, preview.mode))
    : selectedIndex
  const shown = options[shownIndex] ?? options[0]
  if (!shown) return null
  const max = Math.max(0, options.length - 1)
  const expanded = affectUI && !compact
  const alignStops = affectUI && options.length >= 5
  const levelColor = reasoningColorClass(shown.mode)
  const resetTarget = defaultIndex >= 0 ? options[defaultIndex] : undefined
  const canReset = resetTarget !== undefined && defaultIndex !== shownIndex
  const description =
    shown.label === "On"
      ? "Thinking is enabled for this model."
      : (DESCRIPTIONS[modeKey(shown.mode)] ??
        "Choose how deeply this model reasons through a task.")
  const showMode = (mode: string | null) => {
    setPreview({ sourceMode: thinkingMode, contextKey, mode })
  }
  const commitMode = (mode: string | null) => {
    showMode(mode)
    if (!isThinkingModeOptionActive(thinkingMode, mode)) onSelect(mode)
  }
  const resetButton = resetTarget && (
    <Button
      variant="ghost"
      size={expanded ? "xs" : "icon-xs"}
      type="button"
      aria-label={`Reset to ${resetTarget.label}`}
      title={`Reset to ${resetTarget.label}`}
      disabled={!canReset}
      onClick={() => {
        // Reset disables itself. Keep arrow keys working after it does.
        if (expanded) thumb.current?.focus({ preventScroll: true })
        commitMode(resetTarget.mode)
      }}
      className={cn(
        "rounded-md text-muted-foreground motion-reduce:transition-none",
        compact ? "size-6 shrink-0" : "justify-self-center"
      )}
    >
      <RotateCcwIcon
        aria-hidden="true"
        className={compact ? "size-3" : "size-3.5"}
        strokeWidth={1.5}
      />
      {expanded && "Reset"}
    </Button>
  )

  return (
    <div
      role="group"
      aria-label="Reasoning effort"
      style={
        alignStops || expanded
          ? ({ "--thinking-steps": options.length } as CSSProperties)
          : undefined
      }
      className={cn(
        !compact && "w-[252px] max-w-[calc(100vw-2rem)] p-2.5",
        affectUI && compact && "thinking-scale",
        expanded && "thinking-expanded",
        alignStops && "thinking-columns",
        className
      )}
      // The menus around this control move focus with the arrow keys; the
      // slider needs them for itself.
      onKeyDown={(event) => {
        if (
          [
            "ArrowLeft",
            "ArrowRight",
            "ArrowUp",
            "ArrowDown",
            "Home",
            "End",
            "PageUp",
            "PageDown",
          ].includes(event.key)
        )
          event.stopPropagation()
      }}
    >
      {expanded ? (
        <div className="thinking-heading">
          <BrainIcon
            aria-hidden="true"
            className={levelColor}
            size={17}
            strokeWidth={1.65}
          />
          <strong>Thinking</strong>
          {modelName && (
            <span title={modelName} className="truncate">
              {modelName}
            </span>
          )}
          {resetButton}
        </div>
      ) : compact ? (
        <div className="flex items-center gap-2">
          <ReasoningLevelIcon
            options={options}
            mode={shown.mode}
            className="size-4"
          />
          <span
            aria-live="polite"
            title={description}
            className={cn(
              "shrink-0 text-[12.5px] leading-4 font-semibold",
              levelColor
            )}
          >
            {shown.label}
          </span>
          <span
            title={modelName}
            className="min-w-0 flex-1 truncate text-[11px] leading-4 text-muted-foreground"
          >
            {modelName || "Reasoning effort"}
          </span>
          {resetButton}
        </div>
      ) : (
        <div className="grid grid-cols-[28px_minmax(0,1fr)_28px] items-start gap-2">
          <span className="flex size-7 items-center justify-center">
            <ReasoningLevelIcon
              options={options}
              mode={shown.mode}
              className="size-6"
            />
          </span>
          <div className="min-w-0 text-center">
            <p
              aria-live="polite"
              title={description}
              className={cn(
                "truncate text-sm leading-[18px] font-semibold",
                levelColor
              )}
            >
              {shown.label}
            </p>
            <p
              title={modelName}
              className="mt-0.5 truncate text-[11px] leading-4 text-muted-foreground"
            >
              {modelName || "Reasoning effort"}
            </p>
          </div>
          {resetButton}
        </div>
      )}
      <p
        id={descriptionId}
        className={expanded ? "thinking-description" : "sr-only"}
      >
        {description}
      </p>

      {options.length > 1 ? (
        <>
          <SliderPrimitive.Root
            data-slot="reasoning-slider"
            aria-label="Reasoning effort"
            aria-describedby={descriptionId}
            min={0}
            max={max}
            step={1}
            value={[shownIndex]}
            onValueChange={([index]) => {
              const next = options[index ?? 0]
              if (next) showMode(next.mode)
            }}
            onValueCommit={([index]) => {
              const next = options[index ?? 0]
              if (next) commitMode(next.mode)
            }}
            onPointerCancel={() => showMode(thinkingMode)}
            className={cn(
              "relative flex w-full touch-none items-center select-none",
              compact ? "mt-2.5 h-6" : "mt-1.5 h-8",
              levelColor
            )}
          >
            <SliderPrimitive.Track
              className={cn(
                "relative grow overflow-hidden rounded-full bg-foreground/10",
                affectUI && "thinking-track",
                compact || expanded ? "h-4" : "h-6"
              )}
            >
              <SliderPrimitive.Range className="absolute h-full rounded-full bg-current" />
              {/* Match the stop centres to Radix's in-bounds thumb. */}
              <div
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute inset-y-0",
                  compact || expanded
                    ? "right-2.5 left-2.5"
                    : "right-3.5 left-3.5"
                )}
              >
                {options.map((option, index) => (
                  <span
                    key={`${option.mode ?? "off"}:${index}`}
                    data-slot={index > shownIndex ? "effort-stop" : undefined}
                    className={cn(
                      "absolute top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full",
                      index < shownIndex
                        ? "bg-background/50"
                        : "bg-foreground/30"
                    )}
                    style={{ left: `${(index / max) * 100}%` }}
                  />
                ))}
              </div>
            </SliderPrimitive.Track>
            <SliderPrimitive.Thumb
              ref={thumb}
              aria-label="Reasoning effort"
              aria-valuetext={shown.label}
              aria-describedby={descriptionId}
              className={cn(
                "block cursor-grab rounded-full bg-foreground shadow-sm outline-none hover:ring-4 hover:ring-ring/15 focus-visible:ring-4 focus-visible:ring-ring/40 active:cursor-grabbing motion-safe:transition-shadow motion-safe:duration-150",
                compact || expanded
                  ? "size-5 border-2 border-popover"
                  : "size-7 border border-popover/10"
              )}
            />
          </SliderPrimitive.Root>
          {(compact || expanded) && (
            <ThinkingLabels
              options={options}
              shownIndex={shownIndex}
              levelColor={levelColor}
              alignStops={alignStops}
              commitMode={commitMode}
            />
          )}
        </>
      ) : (
        <p className="mt-2 text-center text-[10px] text-muted-foreground">
          {expanded && <strong>{shown.label} · </strong>}
          One level available
        </p>
      )}
    </div>
  )
}

function ThinkingLabels({
  options,
  shownIndex,
  levelColor,
  alignStops,
  commitMode,
}: {
  options: ReadonlyArray<ModelThinkingOption>
  shownIndex: number
  levelColor: string
  alignStops: boolean
  commitMode: (mode: string | null) => void
}) {
  const max = options.length - 1
  // Each level named under its stop; the ends align to the edges so
  // Off and the top level never overflow. The slider itself carries
  // the accessible value, so the names are pointer shortcuts only.
  return (
    <div
      aria-hidden="true"
      className={cn("relative mt-1.5 h-3", affectUI && "thinking-labels")}
    >
      {options.map((option, index) => {
        const label =
          affectUI && modeKey(option.mode) === "xhigh" ? "XHigh" : option.label
        const shortAt =
          alignStops && label === "Ultracode"
            ? 5
            : alignStops && label === "Medium"
              ? 3
              : undefined
        const edge = index === 0 ? "start" : index === max ? "end" : null
        return (
          <button
            key={`${option.mode ?? "off"}:${index}`}
            type="button"
            tabIndex={-1}
            title={affectUI ? option.label : undefined}
            data-current={(affectUI && index === shownIndex) || undefined}
            onClick={() => commitMode(option.mode)}
            className={cn(
              "absolute top-0 cursor-pointer text-[10px] leading-3 whitespace-nowrap transition-colors motion-reduce:transition-none",
              index === shownIndex
                ? cn("font-medium", levelColor)
                : "text-muted-foreground/70 hover:text-foreground"
            )}
            style={
              alignStops
                ? undefined
                : edge === "start"
                  ? { left: 0 }
                  : edge === "end"
                    ? { right: 0 }
                    : {
                        left: `calc(10px + (100% - 20px) * ${index / max})`,
                        transform: "translateX(-50%)",
                      }
            }
          >
            {label.slice(0, shortAt)}
            {shortAt && (
              <span className="thinking-suffix">{label.slice(shortAt)}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
