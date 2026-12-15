import { cn } from "@/lib/utils"
import { affectUI } from "@/lib/ui-preview"
import {
  normalizeComposerStyle,
  useAppearanceStore,
  type ComposerStyle,
} from "@/lib/appearance-store"

/**
 * The compact composer's two looks, chosen in the sidebar's Appearance menu.
 * Simple is the default.
 */
export const COMPOSER_STYLES: {
  id: ComposerStyle
  label: string
}[] = [
  { id: "simple", label: "Simple" },
  { id: "detailed", label: "Detailed" },
]

export function useComposerStyle(): ComposerStyle {
  // Keep the browser preview simple without overwriting the classic preference.
  return useAppearanceStore((s) =>
    affectUI ? "simple" : normalizeComposerStyle(s.composerStyle)
  )
}

export function setComposerStyle(style: ComposerStyle) {
  useAppearanceStore.getState().set("composerStyle", style)
}

/**
 * A small drawing of the composer in one style, in the current theme's own
 * colours: the page, the composer card, its text line and footer. Detailed
 * adds the project strip and the recessed input. Simple is a single row.
 * Drawn on a 36×20 grid, the theme swatches' size, beside the theme rows.
 * Outlines keep 1px at every size.
 */
export function ComposerStylePreview({
  style,
  className,
}: {
  style: ComposerStyle
  className?: string
}) {
  const detailed = style === "detailed"
  return (
    <svg
      viewBox="0 0 36 20"
      aria-hidden="true"
      focusable="false"
      className={cn("block size-full", className)}
    >
      <rect width="36" height="20" className="fill-background" />
      <rect
        x="3.5"
        y={detailed ? 3 : 6}
        width="29"
        height={detailed ? 14.5 : 8}
        rx={detailed ? 3 : 4}
        strokeWidth="1"
        vectorEffect="non-scaling-stroke"
        className={cn("stroke-border", detailed ? "fill-sidebar" : "fill-card")}
      />
      {detailed && (
        <>
          {/* The strip: project, environment, branch. */}
          <rect
            x="6"
            y="4.9"
            width="4"
            height="1.2"
            rx="0.6"
            className="fill-muted-foreground/55"
          />
          <rect
            x="11.5"
            y="4.9"
            width="3.5"
            height="1.2"
            rx="0.6"
            className="fill-muted-foreground/55"
          />
          <rect
            x="16.5"
            y="4.9"
            width="3"
            height="1.2"
            rx="0.6"
            className="fill-muted-foreground/55"
          />
          {/* The recessed input. */}
          <rect
            x="5"
            y="8"
            width="26"
            height="8"
            rx="2"
            className="fill-background"
          />
          {/* Permissions beside "+". */}
          <rect
            x="10"
            y="13.2"
            width="4"
            height="1.2"
            rx="0.6"
            className="fill-muted-foreground/45"
          />
        </>
      )}
      {/* The text line, "+", the model and send. */}
      <rect
        x={detailed ? 7 : 9.5}
        y={detailed ? 9.8 : 9.45}
        width={detailed ? 10 : 8}
        height="1.1"
        rx="0.55"
        className="fill-muted-foreground/35"
      />
      <rect
        x={detailed ? 7 : 6.5}
        y={detailed ? 13.2 : 9.4}
        width="1.6"
        height="1.2"
        rx="0.6"
        className="fill-muted-foreground/45"
      />
      <rect
        x={detailed ? 19.5 : 20.5}
        y={detailed ? 13.2 : 9.4}
        width={detailed ? 5.5 : 4.5}
        height="1.2"
        rx="0.6"
        className="fill-muted-foreground/55"
      />
      <circle
        cx="28.2"
        cy={detailed ? 13.8 : 10}
        r={detailed ? 1.3 : 2}
        className="fill-foreground/85"
      />
    </svg>
  )
}
