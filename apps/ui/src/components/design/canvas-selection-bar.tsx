import {
  AlignCenterHorizontalIcon,
  AlignCenterVerticalIcon,
  AlignEndHorizontalIcon,
  AlignEndVerticalIcon,
  AlignHorizontalDistributeCenterIcon,
  AlignStartHorizontalIcon,
  AlignStartVerticalIcon,
  AlignVerticalDistributeCenterIcon,
  CopyIcon,
  FrameIcon,
  TrashIcon,
  XIcon,
} from "lucide-react"
import type { AlignMode } from "@/lib/canvas-selection"
import { BAR_BUTTON, BAR_SHELL, Divider } from "./canvas-format-bar"

/** Shortcuts named in the bar's tooltips, in the platform's own words. */
const MOD =
  typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)
    ? "⌘"
    : "Ctrl+"

const ALIGN: {
  mode: AlignMode
  label: string
  icon: typeof AlignStartVerticalIcon
}[] = [
  { mode: "left", label: "Align left edges", icon: AlignStartVerticalIcon },
  {
    mode: "center",
    label: "Align horizontal centres",
    icon: AlignCenterVerticalIcon,
  },
  { mode: "right", label: "Align right edges", icon: AlignEndVerticalIcon },
  { mode: "top", label: "Align top edges", icon: AlignStartHorizontalIcon },
  {
    mode: "middle",
    label: "Align vertical centres",
    icon: AlignCenterHorizontalIcon,
  },
  { mode: "bottom", label: "Align bottom edges", icon: AlignEndHorizontalIcon },
]

/**
 * The bar over a selection of several things. It sits on the selection's
 * bounds in viewport coordinates, like the format bar does for one object,
 * and carries what only makes sense for many: lining them up, spacing them
 * evenly and wrapping them in a frame, then the copy and delete every
 * selection shares.
 */
export function CanvasSelectionBar({
  count,
  left,
  top,
  canArrange,
  canDistribute,
  onAlign,
  onDistribute,
  onFrame,
  onDuplicate,
  onRemove,
  onClear,
}: {
  count: number
  /** Screen position of the selection's top-left corner. */
  left: number
  top: number
  /** Two or more of the picked items can move. */
  canArrange: boolean
  /** Three or more can, so there are gaps to even out. */
  canDistribute: boolean
  onAlign: (mode: AlignMode) => void
  onDistribute: (axis: "horizontal" | "vertical") => void
  onFrame: () => void
  onDuplicate: () => void
  onRemove: () => void
  onClear: () => void
}) {
  return (
    <div
      data-canvas-controls
      data-canvas-format-bar
      role="toolbar"
      aria-label={`${count} selected`}
      className={BAR_SHELL}
      style={{ left, top, transform: "translate(0, -100%)" }}
    >
      <span className="flex h-7 shrink-0 items-center gap-1 pr-1 pl-1.5 text-[11px] font-medium text-foreground tabular-nums">
        {count} selected
        <button
          type="button"
          title="Clear selection (Esc)"
          aria-label="Clear selection"
          onClick={onClear}
          className="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors duration-150 hover:bg-muted/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <XIcon className="size-3" strokeWidth={1.75} />
        </button>
      </span>
      <Divider />
      {ALIGN.map(({ mode, label, icon: Icon }, index) => (
        <span key={mode} className="contents">
          {index === 3 && <span className="w-1 shrink-0" />}
          <button
            type="button"
            title={label}
            aria-label={label}
            disabled={!canArrange}
            onClick={() => onAlign(mode)}
            className={BAR_BUTTON}
          >
            <Icon className="size-3.5" strokeWidth={1.5} />
          </button>
        </span>
      ))}
      <Divider />
      <button
        type="button"
        title="Space evenly across"
        aria-label="Space evenly across"
        disabled={!canDistribute}
        onClick={() => onDistribute("horizontal")}
        className={BAR_BUTTON}
      >
        <AlignHorizontalDistributeCenterIcon
          className="size-3.5"
          strokeWidth={1.5}
        />
      </button>
      <button
        type="button"
        title="Space evenly down"
        aria-label="Space evenly down"
        disabled={!canDistribute}
        onClick={() => onDistribute("vertical")}
        className={BAR_BUTTON}
      >
        <AlignVerticalDistributeCenterIcon
          className="size-3.5"
          strokeWidth={1.5}
        />
      </button>
      <Divider />
      <button
        type="button"
        title="Frame selection (F)"
        aria-label="Frame selection"
        onClick={onFrame}
        className={BAR_BUTTON}
      >
        <FrameIcon className="size-3.5" strokeWidth={1.5} />
        <span className="text-[11px]">Frame</span>
      </button>
      <Divider />
      <button
        type="button"
        title={`Duplicate (${MOD}D)`}
        aria-label="Duplicate"
        onClick={onDuplicate}
        className={BAR_BUTTON}
      >
        <CopyIcon className="size-3.5" strokeWidth={1.5} />
      </button>
      <button
        type="button"
        title="Delete (Del)"
        aria-label="Delete"
        onClick={onRemove}
        className={BAR_BUTTON}
      >
        <TrashIcon className="size-3.5" strokeWidth={1.5} />
      </button>
    </div>
  )
}
