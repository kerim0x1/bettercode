import { DropdownMenu } from "radix-ui"
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  ALargeSmallIcon,
  BoldIcon,
  BringToFrontIcon,
  CaseSensitiveIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  ItalicIcon,
  LockIcon,
  LockOpenIcon,
  ScanIcon,
  SendToBackIcon,
  StrikethroughIcon,
  TrashIcon,
  UnderlineIcon,
} from "lucide-react"
import {
  FRAME_FILLS,
  fontFlags,
  hasText,
  OBJECT_COLORS,
  SHAPE_FORMS,
  TEXT_ALIGNS,
  TEXT_FONTS,
  TEXT_SIZES,
  textFont,
  type CanvasObject,
  type FrameFill,
  type ObjectColor,
  type TextAlign,
} from "@/lib/canvas-objects"
import { MENU_ITEM, MENU_PANEL } from "@/components/ui/menu-chrome"
import {
  COLOR_LABEL,
  FONT_CLASS,
  FONT_LABEL,
  FRAME_FILL_LABEL,
  FRAME_SWATCH,
  SHAPE_LABEL,
  SOLID,
  TEXT_SIZE_LABEL,
} from "./canvas-object-style"
import { cn } from "@/lib/utils"

/** The floating bar's surface, shared with the multi-selection bar. */
export const BAR_SHELL =
  "absolute z-40 flex max-w-[min(760px,calc(100%-24px))] items-center gap-0.5 overflow-x-auto rounded-xl border border-border/60 bg-card/95 px-1.5 py-1 shadow-xl backdrop-blur-sm [scrollbar-width:none]"
export const BAR_BUTTON =
  "flex h-7 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-muted-foreground transition-colors duration-150 hover:bg-muted/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40"
const BAR_ACTIVE = "bg-primary/15 text-primary hover:bg-primary/20"

const ALIGN_ICON: Record<TextAlign, typeof AlignLeftIcon> = {
  left: AlignLeftIcon,
  center: AlignCenterIcon,
  right: AlignRightIcon,
}

/** Shortcuts named in the bar's tooltips, in the platform's own words. */
const MOD =
  typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)
    ? "\u2318"
    : "Ctrl+"

/**
 * The bar that follows the selected object.
 *
 * It lives in viewport coordinates, not on the stage: a toolbar that shrank
 * with the zoom would be unreadable on a board fitted to 20%. Groups run
 * from what the object is (shape, font, size) through how its words look to
 * its colours, then where it sits (stacking, lock) and finally the copy and
 * delete every object shares.
 */
export function CanvasFormatBar({
  object,
  left,
  top,
  canFit,
  onChange,
  onDuplicate,
  onRemove,
  onRestack,
  onFit,
}: {
  object: CanvasObject
  /** Screen position of the object's top-left corner. */
  left: number
  top: number
  /** A frame with something inside it can be fitted around it. */
  canFit: boolean
  onChange: (object: CanvasObject) => void
  onDuplicate: (id: string) => void
  onRemove: (id: string) => void
  onRestack: (id: string, where: "front" | "back") => void
  onFit: (id: string) => void
}) {
  const text = hasText(object) ? object : null
  const locked = Boolean(object.locked)
  return (
    <div
      data-canvas-controls
      data-canvas-format-bar
      className={BAR_SHELL}
      style={{ left, top, transform: "translate(0, -100%)" }}
    >
      {object.kind === "shape" && (
        <>
          <Choice
            label="Shape"
            value={SHAPE_LABEL[object.shape]}
            disabled={locked}
            options={SHAPE_FORMS.map((shape) => ({
              key: shape,
              label: SHAPE_LABEL[shape],
              selected: object.shape === shape,
              select: () => onChange({ ...object, shape }),
            }))}
          />
          <Divider />
        </>
      )}

      {text && (
        <>
          <Choice
            icon={<CaseSensitiveIcon className="size-3.5" strokeWidth={1.5} />}
            label="Font"
            value={FONT_LABEL[textFont(text)]}
            disabled={locked}
            options={TEXT_FONTS.map((font) => ({
              key: font,
              label: FONT_LABEL[font],
              className: FONT_CLASS[font],
              selected: textFont(text) === font,
              select: () => onChange({ ...text, ...fontFlags(font) }),
            }))}
          />
          <Choice
            icon={<ALargeSmallIcon className="size-3.5" strokeWidth={1.5} />}
            label="Text size"
            value={TEXT_SIZE_LABEL[text.size]}
            disabled={locked}
            options={TEXT_SIZES.map((size) => ({
              key: size,
              label: TEXT_SIZE_LABEL[size],
              selected: text.size === size,
              select: () => onChange({ ...text, size }),
            }))}
          />
          <Divider />
          <Toggle
            label="Bold"
            on={text.bold}
            disabled={locked}
            onClick={() => onChange({ ...text, bold: !text.bold })}
          >
            <BoldIcon className="size-3.5" strokeWidth={2} />
          </Toggle>
          <Toggle
            label="Italic"
            on={text.italic}
            disabled={locked}
            onClick={() => onChange({ ...text, italic: !text.italic })}
          >
            <ItalicIcon className="size-3.5" strokeWidth={2} />
          </Toggle>
          <Toggle
            label="Underline"
            on={text.underline}
            disabled={locked}
            onClick={() => onChange({ ...text, underline: !text.underline })}
          >
            <UnderlineIcon className="size-3.5" strokeWidth={2} />
          </Toggle>
          <Toggle
            label="Strikethrough"
            on={text.strike}
            disabled={locked}
            onClick={() => onChange({ ...text, strike: !text.strike })}
          >
            <StrikethroughIcon className="size-3.5" strokeWidth={2} />
          </Toggle>
          <Choice
            icon={(() => {
              const Icon = ALIGN_ICON[text.align]
              return <Icon className="size-3.5" strokeWidth={1.5} />
            })()}
            label="Alignment"
            disabled={locked}
            options={TEXT_ALIGNS.map((align) => ({
              key: align,
              label: align[0].toUpperCase() + align.slice(1),
              selected: text.align === align,
              select: () => onChange({ ...text, align }),
            }))}
          />
          <Divider />
          <Swatches
            label="Text colour"
            value={text.color}
            disabled={locked}
            onPick={(color) => onChange({ ...text, color })}
          />
        </>
      )}

      {object.kind === "shape" && (
        <Swatches
          label="Fill"
          value={object.fill}
          ring
          disabled={locked}
          onPick={(fill) => onChange({ ...object, fill })}
        />
      )}

      {object.kind === "frame" && (
        <>
          <FrameFills
            value={object.fill}
            disabled={locked}
            onPick={(fill) => onChange({ ...object, fill })}
          />
          <button
            type="button"
            title="Fit to contents"
            aria-label="Fit to contents"
            disabled={locked || !canFit}
            onClick={() => onFit(object.id)}
            className={BAR_BUTTON}
          >
            <ScanIcon className="size-3.5" strokeWidth={1.5} />
            <span className="text-[11px]">Fit</span>
          </button>
        </>
      )}

      {object.kind === "task" && (
        <Swatches
          label="Status colour"
          value={object.statusColor}
          disabled={locked}
          onPick={(statusColor) => onChange({ ...object, statusColor })}
        />
      )}

      <Divider />
      <button
        type="button"
        title={`Bring to front (${MOD}Shift+])`}
        aria-label="Bring to front"
        onClick={() => onRestack(object.id, "front")}
        className={BAR_BUTTON}
      >
        <BringToFrontIcon className="size-3.5" strokeWidth={1.5} />
      </button>
      <button
        type="button"
        title={`Send to back (${MOD}Shift+[)`}
        aria-label="Send to back"
        onClick={() => onRestack(object.id, "back")}
        className={BAR_BUTTON}
      >
        <SendToBackIcon className="size-3.5" strokeWidth={1.5} />
      </button>
      <Toggle
        label={locked ? "Unlock" : "Lock"}
        on={locked}
        onClick={() => onChange({ ...object, locked: !locked })}
      >
        {locked ? (
          <LockIcon className="size-3.5" strokeWidth={1.75} />
        ) : (
          <LockOpenIcon className="size-3.5" strokeWidth={1.5} />
        )}
      </Toggle>
      <Divider />
      <button
        type="button"
        title={`Duplicate (${MOD}D)`}
        aria-label="Duplicate"
        onClick={() => onDuplicate(object.id)}
        className={BAR_BUTTON}
      >
        <CopyIcon className="size-3.5" strokeWidth={1.5} />
      </button>
      <button
        type="button"
        title="Delete (Del)"
        aria-label="Delete"
        onClick={() => onRemove(object.id)}
        className={cn(BAR_BUTTON, "hover:text-red-300")}
      >
        <TrashIcon className="size-3.5" strokeWidth={1.5} />
      </button>
    </div>
  )
}

export function Divider() {
  return <span className="mx-0.5 h-4 w-px shrink-0 bg-border/60" />
}

function Toggle({
  label,
  on,
  disabled,
  onClick,
  children,
}: {
  label: string
  on: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={cn(BAR_BUTTON, on && BAR_ACTIVE)}
    >
      {children}
    </button>
  )
}

function Choice({
  icon,
  label,
  value,
  disabled,
  options,
}: {
  icon?: React.ReactNode
  label: string
  value?: string
  disabled?: boolean
  options: {
    key: string
    label: string
    /** Lets an option show itself, as a font does. */
    className?: string
    selected: boolean
    select: () => void
  }[]
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild disabled={disabled}>
        <button
          type="button"
          title={label}
          aria-label={label}
          className={BAR_BUTTON}
        >
          {icon}
          {value && <span className="text-[11px]">{value}</span>}
          <ChevronDownIcon className="size-3 opacity-60" strokeWidth={2} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          className={cn(MENU_PANEL, "z-50 min-w-36 text-foreground")}
        >
          {options.map((option) => (
            <DropdownMenu.Item
              key={option.key}
              onSelect={option.select}
              className={cn(
                MENU_ITEM,
                "flex cursor-default items-center outline-none data-highlighted:bg-accent"
              )}
            >
              <span className={cn("flex-1", option.className)}>
                {option.label}
              </span>
              {option.selected && (
                <CheckIcon className="size-3.5 text-primary" strokeWidth={2} />
              )}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function Swatches({
  label,
  value,
  ring,
  disabled,
  onPick,
}: {
  label: string
  value: ObjectColor
  /** Show the choice as an outline, which is how a fill reads on a shape. */
  ring?: boolean
  disabled?: boolean
  onPick: (color: ObjectColor) => void
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild disabled={disabled}>
        <button
          type="button"
          title={label}
          aria-label={label}
          className={BAR_BUTTON}
        >
          <span
            className={cn(
              "size-3.5 rounded-full ring-1 ring-black/25",
              ring ? "bg-transparent p-px ring-2" : SOLID[value]
            )}
          >
            {ring && (
              <span
                className={cn(
                  "block size-full rounded-full opacity-50",
                  SOLID[value]
                )}
              />
            )}
          </span>
          <ChevronDownIcon className="size-3 opacity-60" strokeWidth={2} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          className={cn(MENU_PANEL, "z-50 flex gap-1 p-1.5")}
        >
          {OBJECT_COLORS.map((color) => (
            <DropdownMenu.Item
              key={color}
              aria-label={`${label} ${COLOR_LABEL[color]}`}
              title={COLOR_LABEL[color]}
              onSelect={() => onPick(color)}
              className="flex size-6 cursor-default items-center justify-center rounded-md outline-none data-highlighted:bg-accent"
            >
              <span
                className={cn(
                  "size-3.5 rounded-full ring-1",
                  SOLID[color],
                  value === color ? "ring-foreground/70" : "ring-black/25"
                )}
              />
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function FrameFills({
  value,
  disabled,
  onPick,
}: {
  value: FrameFill
  disabled?: boolean
  onPick: (fill: FrameFill) => void
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild disabled={disabled}>
        <button
          type="button"
          title="Frame fill"
          aria-label="Frame fill"
          className={BAR_BUTTON}
        >
          <FrameSwatch fill={value} />
          <span className="text-[11px]">{FRAME_FILL_LABEL[value]}</span>
          <ChevronDownIcon className="size-3 opacity-60" strokeWidth={2} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          className={cn(MENU_PANEL, "z-50 grid grid-cols-3 gap-1 p-1.5")}
        >
          {FRAME_FILLS.map((fill) => (
            <DropdownMenu.Item
              key={fill}
              aria-label={`Frame fill ${FRAME_FILL_LABEL[fill]}`}
              onSelect={() => onPick(fill)}
              className="flex h-7 cursor-default items-center gap-1.5 rounded-md px-1.5 text-[11px] text-foreground outline-none data-highlighted:bg-accent"
            >
              <FrameSwatch fill={fill} selected={value === fill} />
              {FRAME_FILL_LABEL[fill]}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function FrameSwatch({
  fill,
  selected,
}: {
  fill: FrameFill
  selected?: boolean
}) {
  return (
    <span
      className={cn(
        "size-3.5 shrink-0 rounded-[4px]",
        FRAME_SWATCH[fill],
        fill === "none"
          ? "border border-dashed border-muted-foreground"
          : "ring-1",
        fill !== "none" &&
          (selected ? "ring-foreground/70" : "ring-black/25 dark:ring-white/20")
      )}
    />
  )
}
