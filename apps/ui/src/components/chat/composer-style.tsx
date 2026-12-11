import { cn } from "@/lib/utils"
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
  return useAppearanceStore((s) => normalizeComposerStyle(s.composerStyle))
}

export function setComposerStyle(style: ComposerStyle) {
  useAppearanceStore.getState().set("composerStyle", style)
}

/**
 * A small drawing of the composer in one style, in the current theme's own
 * colours: the page, the composer card, its text line and footer. Detailed
 * adds the project strip and the recessed input; Simple is the one card.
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
        y={detailed ? 3 : 5.5}
        width="29"
        height={detailed ? 14.5 : 11.5}
        rx="3"
        strokeWidth="1"
        vectorEffect="non-scaling-stroke"
        className="fill-sidebar stroke-border"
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
        x={detailed ? 7 : 6.5}
        y={detailed ? 9.8 : 8}
        width="10"
        height="1.1"
        rx="0.55"
        className="fill-muted-foreground/35"
      />
      <rect
        x={detailed ? 7 : 6.5}
        y={detailed ? 13.2 : 12.9}
        width="1.6"
        height="1.2"
        rx="0.6"
        className="fill-muted-foreground/45"
      />
      <rect
        x={detailed ? 19.5 : 20.5}
        y={detailed ? 13.2 : 12.9}
        width={detailed ? 5.5 : 4.5}
        height="1.2"
        rx="0.6"
        className="fill-muted-foreground/55"
      />
      <circle
        cx="28.2"
        cy={detailed ? 13.8 : 13.5}
        r="1.3"
        className="fill-foreground/85"
      />
    </svg>
  )
}
