import type {
  FrameFill,
  ObjectColor,
  ShapeForm,
  TextAlign,
  TextFont,
  TextSize,
} from "@/lib/canvas-objects"

/**
 * Every class is written out in full: Tailwind reads the source, so a
 * template like `text-${color}-300` produces no stylesheet at all.
 */

export const TEXT_COLOR: Record<ObjectColor, string> = {
  default: "text-foreground",
  muted: "text-muted-foreground",
  amber: "text-amber-300",
  orange: "text-orange-300",
  sky: "text-sky-300",
  emerald: "text-emerald-300",
  rose: "text-rose-300",
  violet: "text-violet-300",
}

/** A shape's body: a tint the canvas can still be read through. */
export const FILL_SURFACE: Record<ObjectColor, string> = {
  default: "bg-foreground/[0.06] ring-border/70",
  muted: "bg-muted ring-border",
  amber: "bg-amber-300/[0.13] ring-amber-200/25",
  orange: "bg-orange-300/[0.13] ring-orange-200/25",
  sky: "bg-sky-300/[0.13] ring-sky-200/25",
  emerald: "bg-emerald-300/[0.13] ring-emerald-200/25",
  rose: "bg-rose-300/[0.13] ring-rose-200/25",
  violet: "bg-violet-300/[0.13] ring-violet-200/25",
}

/** Solid, for swatches and status pills, where the colour has to be exact. */
export const SOLID: Record<ObjectColor, string> = {
  default: "bg-foreground",
  muted: "bg-muted-foreground",
  amber: "bg-amber-400",
  orange: "bg-orange-400",
  sky: "bg-sky-500",
  emerald: "bg-emerald-500",
  rose: "bg-rose-500",
  violet: "bg-violet-500",
}

export const ON_SOLID: Record<ObjectColor, string> = {
  default: "text-background",
  muted: "text-background",
  amber: "text-amber-950",
  orange: "text-orange-950",
  sky: "text-white",
  emerald: "text-white",
  rose: "text-white",
  violet: "text-white",
}

export const TEXT_SIZE_CLASS: Record<TextSize, string> = {
  s: "text-[12px] leading-[1.5]",
  m: "text-[15px] leading-[1.45]",
  l: "text-[22px] leading-[1.3]",
  xl: "text-[32px] leading-[1.2]",
  xxl: "text-[48px] leading-[1.1] tracking-[-0.01em]",
}

export const TEXT_SIZE_LABEL: Record<TextSize, string> = {
  s: "Small",
  m: "Medium",
  l: "Large",
  xl: "Display",
  xxl: "Hero",
}

export const COLOR_LABEL: Record<ObjectColor, string> = {
  default: "Default",
  muted: "Grey",
  amber: "Amber",
  orange: "Orange",
  rose: "Rose",
  violet: "Violet",
  sky: "Sky",
  emerald: "Emerald",
}

export const FONT_CLASS: Record<TextFont, string> = {
  sans: "font-sans",
  serif: "font-serif",
  mono: "font-mono",
}

export const FONT_LABEL: Record<TextFont, string> = {
  sans: "Sans",
  serif: "Serif",
  mono: "Mono",
}

/**
 * A frame's body. The tints stay faint enough to read the dot grid
 * through; paper is the white artboard, with dark ink for what sits on it.
 */
export const FRAME_SURFACE: Record<FrameFill, string> = {
  subtle: "bg-foreground/[0.035] ring-1 ring-border/70",
  none: "border border-dashed border-border",
  paper: "bg-white ring-1 ring-black/10",
  amber: "bg-amber-300/[0.07] ring-1 ring-amber-200/20",
  orange: "bg-orange-300/[0.07] ring-1 ring-orange-200/20",
  rose: "bg-rose-300/[0.07] ring-1 ring-rose-200/20",
  violet: "bg-violet-300/[0.07] ring-1 ring-violet-200/20",
  sky: "bg-sky-300/[0.07] ring-1 ring-sky-200/20",
  emerald: "bg-emerald-300/[0.07] ring-1 ring-emerald-200/20",
}

/** The swatch a frame fill shows in the format bar. */
export const FRAME_SWATCH: Record<FrameFill, string> = {
  subtle: "bg-foreground/15",
  none: "bg-transparent",
  paper: "bg-white",
  amber: "bg-amber-400",
  orange: "bg-orange-400",
  rose: "bg-rose-500",
  violet: "bg-violet-500",
  sky: "bg-sky-500",
  emerald: "bg-emerald-500",
}

export const FRAME_FILL_LABEL: Record<FrameFill, string> = {
  subtle: "Subtle",
  none: "None",
  paper: "Paper",
  amber: "Amber",
  orange: "Orange",
  rose: "Rose",
  violet: "Violet",
  sky: "Sky",
  emerald: "Emerald",
}

export const ALIGN_CLASS: Record<TextAlign, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
}

export const SHAPE_LABEL: Record<ShapeForm, string> = {
  rect: "Rectangle",
  rounded: "Rounded",
  ellipse: "Ellipse",
  diamond: "Diamond",
}

/** Rounded corners for the box shapes; the other two are clipped instead. */
export const SHAPE_RADIUS: Record<ShapeForm, string> = {
  rect: "rounded-[2px]",
  rounded: "rounded-2xl",
  ellipse: "rounded-full",
  diamond: "rounded-[2px]",
}

/** A diamond is a square turned 45°, which CSS can only do by clipping. */
export const DIAMOND_CLIP = "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)"

/**
 * A press inside any of these keeps the board's selection.
 *
 * The last two entries are the menus of the format bar. Radix portals them to
 * <body>, so they reach the canvas through React's tree while `closest` —
 * which walks the DOM — sees only <body> above them. Drop them and picking an
 * alignment or a colour deselects the object, unmounting the bar before the
 * choice is applied.
 */
export const KEEPS_SELECTION = [
  "[data-canvas-object]",
  // A note picks itself on the way down; the board must not undo that.
  "[data-canvas-note]",
  "[data-canvas-format-bar]",
  "[data-connect-handle]",
  "[data-radix-popper-content-wrapper]",
  "[role=menu]",
].join(",")
