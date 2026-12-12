import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react"
import { DropdownMenu } from "radix-ui"
import {
  ALargeSmallIcon,
  CheckIcon,
  CopyIcon,
  GripHorizontalIcon,
  LinkIcon,
  Link2OffIcon,
  ListTodoIcon,
  MoreHorizontalIcon,
  TrashIcon,
} from "lucide-react"
import {
  NOTE_COLORS,
  NOTE_SIZES,
  resizeNote,
  type CanvasNote,
  type NoteColor,
  type NoteSize,
} from "@/lib/canvas-notes"
import {
  appendChecklistItem,
  checklistProgress,
  continueList,
  parseNoteText,
  toggleNoteCheck,
  type NoteLine,
} from "@/lib/canvas-note-text"
import type { CanvasPoint } from "@/lib/project-canvas"
import { MENU_PANEL, MENU_ITEM } from "@/components/ui/menu-chrome"
import { cn } from "@/lib/utils"

/**
 * Colours are written out in full because Tailwind cannot see a template
 * like `bg-${color}-400/15`. Each note carries a tinted surface, a matching
 * hairline and a slightly stronger accent for its own chrome.
 */
const NOTE_SURFACE: Record<NoteColor, string> = {
  amber: "bg-amber-300/[0.14] ring-amber-200/20",
  orange: "bg-orange-300/[0.13] ring-orange-200/20",
  rose: "bg-rose-300/[0.13] ring-rose-200/20",
  violet: "bg-violet-300/[0.13] ring-violet-200/20",
  sky: "bg-sky-300/[0.13] ring-sky-200/20",
  emerald: "bg-emerald-300/[0.13] ring-emerald-200/20",
  slate: "bg-foreground/[0.07] ring-border/70",
}

/**
 * A saturated hairline along the top edge. A tint alone is ambiguous on a
 * near-black canvas — yellow in particular turns olive — so the colour also
 * appears at full strength where it cannot be washed out.
 */
const NOTE_ACCENT: Record<NoteColor, string> = {
  amber: "bg-amber-300/70",
  orange: "bg-orange-300/70",
  rose: "bg-rose-300/70",
  violet: "bg-violet-300/70",
  sky: "bg-sky-300/70",
  emerald: "bg-emerald-300/70",
  slate: "bg-muted-foreground/50",
}

const NOTE_SWATCH: Record<NoteColor, string> = {
  amber: "bg-amber-300",
  orange: "bg-orange-300",
  rose: "bg-rose-300",
  violet: "bg-violet-300",
  sky: "bg-sky-300",
  emerald: "bg-emerald-300",
  slate: "bg-muted-foreground",
}

/** A ticked box in the note's own colour, so a checklist matches its note. */
const NOTE_CHECK: Record<NoteColor, string> = {
  amber: "bg-amber-300 text-amber-950 ring-amber-300",
  orange: "bg-orange-300 text-orange-950 ring-orange-300",
  rose: "bg-rose-300 text-rose-950 ring-rose-300",
  violet: "bg-violet-300 text-violet-950 ring-violet-300",
  sky: "bg-sky-300 text-sky-950 ring-sky-300",
  emerald: "bg-emerald-300 text-emerald-950 ring-emerald-300",
  slate: "bg-foreground text-background ring-foreground",
}

const NOTE_COLOR_LABEL: Record<NoteColor, string> = {
  amber: "Amber",
  orange: "Orange",
  rose: "Rose",
  violet: "Violet",
  sky: "Sky",
  emerald: "Emerald",
  slate: "Grey",
}

const NOTE_TEXT: Record<NoteSize, string> = {
  s: "text-[12px] leading-[1.5]",
  m: "text-[13px] leading-[1.55]",
  l: "text-[16px] leading-[1.45]",
  xl: "text-[22px] leading-[1.3]",
}

const NOTE_SIZE_LABEL: Record<NoteSize, string> = {
  s: "Small",
  m: "Medium",
  l: "Large",
  xl: "Display",
}

/** Chrome is quiet until the note is hovered or something inside has focus. */
const CHROME =
  "opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none"

const ICON_BUTTON =
  "flex size-6 items-center justify-center rounded-md text-foreground/70 transition-colors duration-150 hover:bg-foreground/10 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.96] data-[state=open]:bg-foreground/10 data-[state=open]:text-foreground"

const MENU_ROW = cn(
  MENU_ITEM,
  "flex cursor-default items-center outline-none data-highlighted:bg-accent"
)

export interface NoteCardTarget {
  threadId: string
  label: string
}

export function CanvasNoteCard({
  note,
  origin,
  targets,
  panActive,
  zoom,
  autoFocus,
  selected = false,
  onSelect,
  onChange,
  onRemove,
  onDuplicate,
  onMoveStart,
  onPin,
  onUnpin,
}: {
  note: CanvasNote
  /** Where the note actually sits; a pinned one follows its card. */
  origin: CanvasPoint
  /** Cards on the board a note can be pinned to. */
  targets: NoteCardTarget[]
  panActive: boolean
  zoom: number
  /** A note just added opens ready to type. */
  autoFocus?: boolean
  /** Picked on the board, alone or with other things. */
  selected?: boolean
  /** Any press on the note picks it; Shift adds it or takes it away. */
  onSelect?: (id: string, additive: boolean) => void
  onChange: (note: CanvasNote) => void
  onRemove: (id: string) => void
  onDuplicate: (id: string) => void
  onMoveStart: (event: ReactPointerEvent, origin: CanvasPoint) => void
  onPin: (id: string, threadId: string) => void
  onUnpin: (id: string) => void
}) {
  const resize = useRef<{
    pointerId: number
    startX: number
    startY: number
    width: number
    height: number
  } | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  /** Where the caret lands when the field opens; the end unless set. */
  const caretAt = useRef<number | null>(null)
  const [editing, setEditing] = useState(Boolean(autoFocus))
  const pinnedTarget = targets.find(
    (target) => target.threadId === note.pinnedTo
  )
  const lines = useMemo(() => parseNoteText(note.text), [note.text])
  const progress = checklistProgress(lines)
  // An empty note has nothing to show but the invitation to write.
  const writing = editing || !note.text

  useEffect(() => {
    if (!editing) return
    const node = field.current
    if (!node) return
    node.focus({ preventScroll: true })
    const caret = caretAt.current ?? node.value.length
    caretAt.current = null
    node.setSelectionRange(caret, caret)
  }, [editing])

  const startEditing = (caret?: number) => {
    caretAt.current = caret ?? null
    setEditing(true)
    // Already open: the effect will not run again, so place the caret here.
    if (editing && field.current && caret !== undefined) {
      field.current.focus({ preventScroll: true })
      field.current.setSelectionRange(caret, caret)
    }
  }

  const addChecklistItem = () => {
    const next = appendChecklistItem(note.text)
    onChange({ ...note, text: next.text })
    startEditing(next.caret)
  }

  const beginResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    resize.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      width: note.width,
      height: note.height,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const duringResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = resize.current
    if (!current || current.pointerId !== event.pointerId) return
    const scale = Math.max(zoom, 0.01)
    onChange(
      resizeNote(note, {
        width: current.width + (event.clientX - current.startX) / scale,
        height: current.height + (event.clientY - current.startY) / scale,
      })
    )
  }
  const endResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (resize.current?.pointerId !== event.pointerId) return
    resize.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      /* The capture is already gone when the pointer left the window. */
    }
  }

  return (
    <div
      data-canvas-note={note.id}
      data-selected={selected || undefined}
      onPointerDownCapture={(event) => {
        if (event.button === 0) onSelect?.(note.id, event.shiftKey)
      }}
      className={cn(
        "group relative flex flex-col rounded-2xl shadow-[0_12px_32px_-20px_rgba(0,0,0,0.95)] ring-1",
        NOTE_SURFACE[note.color]
      )}
      style={{ width: note.width, height: note.height }}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-x-3 top-0 h-[2px] rounded-b-full",
          NOTE_ACCENT[note.color]
        )}
      />
      {selected && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-px rounded-2xl ring-2 ring-primary"
        />
      )}
      {/* A grip strip, not a toolbar: at rest the note is just its text. */}
      <div
        data-canvas-controls
        onPointerDown={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest("button,[role=menu],[data-note-resize]")
          )
            return
          onMoveStart(event, origin)
        }}
        className={cn(
          "absolute inset-x-0 top-0 z-10 flex h-8 items-center gap-0.5 rounded-t-2xl px-2",
          panActive ? "cursor-grab" : "cursor-grab active:cursor-grabbing"
        )}
      >
        <GripHorizontalIcon
          className={cn("size-3.5 text-foreground/35", CHROME)}
          strokeWidth={2}
        />
        <div className="flex-1" />
        <div className={cn("flex items-center gap-0.5", CHROME)}>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="Note colour"
                title="Note colour"
                className={ICON_BUTTON}
              >
                <span
                  className={cn(
                    "size-3 rounded-full ring-1 ring-black/20",
                    NOTE_SWATCH[note.color]
                  )}
                />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                className={cn(MENU_PANEL, "z-50 flex gap-1 p-1.5")}
              >
                {NOTE_COLORS.map((color) => (
                  <DropdownMenu.Item
                    key={color}
                    aria-label={`Colour ${NOTE_COLOR_LABEL[color]}`}
                    title={NOTE_COLOR_LABEL[color]}
                    onSelect={() => onChange({ ...note, color })}
                    className="flex size-6 cursor-default items-center justify-center rounded-md transition-colors duration-150 outline-none data-highlighted:bg-accent"
                  >
                    <span
                      className={cn(
                        "size-3.5 rounded-full ring-1",
                        NOTE_SWATCH[color],
                        note.color === color
                          ? "ring-2 ring-foreground/70"
                          : "ring-black/20"
                      )}
                    />
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>

          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="Text size"
                title="Text size"
                className={ICON_BUTTON}
              >
                <ALargeSmallIcon className="size-3.5" strokeWidth={1.5} />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                className={cn(MENU_PANEL, "z-50 min-w-32 text-foreground")}
              >
                {NOTE_SIZES.map((size) => (
                  <DropdownMenu.Item
                    key={size}
                    className={MENU_ROW}
                    onSelect={() => onChange({ ...note, size })}
                  >
                    <span className="flex-1">{NOTE_SIZE_LABEL[size]}</span>
                    {note.size === size && (
                      <CheckIcon
                        className="size-3.5 text-primary"
                        strokeWidth={2}
                      />
                    )}
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>

          <button
            type="button"
            aria-label="Add a checklist item"
            title="Add a checklist item"
            onClick={addChecklistItem}
            className={ICON_BUTTON}
          >
            <ListTodoIcon className="size-3.5" strokeWidth={1.5} />
          </button>

          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label={
                  pinnedTarget
                    ? `Pinned to ${pinnedTarget.label}`
                    : "Pin to a card"
                }
                title={
                  pinnedTarget
                    ? `Pinned to ${pinnedTarget.label}`
                    : "Pin to a card"
                }
                className={ICON_BUTTON}
              >
                <LinkIcon className="size-3.5" strokeWidth={1.5} />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                className={cn(MENU_PANEL, "z-50 min-w-56 text-foreground")}
              >
                <div className="px-2 pt-1 pb-1.5 text-[10px] text-muted-foreground">
                  Pin to a card
                </div>
                {targets.length === 0 && (
                  <div className="px-2 pb-1.5 text-[11px] text-muted-foreground">
                    Add a repo or chat first.
                  </div>
                )}
                {targets.map((target) => (
                  <DropdownMenu.Item
                    key={target.threadId}
                    className={MENU_ROW}
                    onSelect={() => onPin(note.id, target.threadId)}
                  >
                    <span className="flex-1 truncate">{target.label}</span>
                    {target.threadId === note.pinnedTo && (
                      <CheckIcon
                        className="size-3.5 text-primary"
                        strokeWidth={2}
                      />
                    )}
                  </DropdownMenu.Item>
                ))}
                {note.pinnedTo && (
                  <DropdownMenu.Item
                    className={MENU_ROW}
                    onSelect={() => onUnpin(note.id)}
                  >
                    <Link2OffIcon className="size-3.5" strokeWidth={1.5} />
                    Unpin
                  </DropdownMenu.Item>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>

          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="More note actions"
                title="More"
                className={ICON_BUTTON}
              >
                <MoreHorizontalIcon className="size-3.5" strokeWidth={1.5} />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                className={cn(MENU_PANEL, "z-50 min-w-40 text-foreground")}
              >
                <DropdownMenu.Item
                  className={MENU_ROW}
                  onSelect={() => onDuplicate(note.id)}
                >
                  <CopyIcon className="size-3.5" strokeWidth={1.5} />
                  Duplicate
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={cn(MENU_ROW, "data-highlighted:text-red-300")}
                  onSelect={() => onRemove(note.id)}
                >
                  <TrashIcon className="size-3.5" strokeWidth={1.5} />
                  Delete
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>

      {writing ? (
        <textarea
          ref={field}
          value={note.text}
          placeholder={"Write a note…\n\n# heading   - list   [ ] to do"}
          aria-label="Note"
          spellCheck={false}
          onChange={(event) => onChange({ ...note, text: event.target.value })}
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation()
              event.currentTarget.blur()
              return
            }
            if (
              event.key !== "Enter" ||
              event.shiftKey ||
              event.nativeEvent.isComposing
            )
              return
            const node = event.currentTarget
            if (node.selectionStart !== node.selectionEnd) return
            const next = continueList(note.text, node.selectionStart)
            if (!next) return
            event.preventDefault()
            onChange({ ...note, text: next.text })
            requestAnimationFrame(() =>
              node.setSelectionRange(next.caret, next.caret)
            )
          }}
          className={cn(
            "min-h-0 flex-1 resize-none bg-transparent px-4 pt-8 pb-3 text-foreground/90 outline-none placeholder:text-foreground/35",
            NOTE_TEXT[note.size]
          )}
        />
      ) : (
        <div
          role="group"
          aria-label="Note, press Enter to edit"
          title="Click to edit"
          tabIndex={0}
          onClick={(event) => {
            // Shift+click picks the note with others; it is not a request
            // to type.
            if (
              event.shiftKey ||
              (event.target instanceof Element &&
                event.target.closest("[role=checkbox]"))
            )
              return
            startEditing()
          }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return
            if (event.key === "Enter") {
              event.preventDefault()
              startEditing()
            }
          }}
          className={cn(
            "min-h-0 flex-1 cursor-text overflow-y-auto px-4 pt-8 pb-3 break-words text-foreground/90 outline-none [scrollbar-width:thin] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            NOTE_TEXT[note.size]
          )}
        >
          {lines.map((line) => (
            <NoteLineView
              key={line.index}
              line={line}
              color={note.color}
              onToggle={() =>
                onChange({
                  ...note,
                  text: toggleNoteCheck(note.text, line.index),
                })
              }
            />
          ))}
        </div>
      )}

      {(pinnedTarget || progress) && (
        <div className="flex min-w-0 items-center gap-1.5 px-4 pb-3">
          {progress && (
            <span
              title={`${progress.done} of ${progress.total} done`}
              className="flex shrink-0 items-center gap-1.5 text-[10px] text-foreground/60 tabular-nums"
            >
              <span className="relative h-1 w-10 overflow-hidden rounded-full bg-foreground/15">
                <span
                  className={cn(
                    "absolute inset-y-0 left-0 rounded-full transition-[width] duration-200 motion-reduce:transition-none",
                    NOTE_ACCENT[note.color]
                  )}
                  style={{
                    width: `${(progress.done / progress.total) * 100}%`,
                  }}
                />
              </span>
              {progress.done}/{progress.total}
            </span>
          )}
          {pinnedTarget && (
            <span className="flex min-w-0 items-center gap-1 rounded-md bg-foreground/[0.07] px-1.5 py-0.5 text-[10px] text-foreground/70">
              <LinkIcon className="size-2.5 shrink-0" strokeWidth={2} />
              <span className="truncate">{pinnedTarget.label}</span>
            </span>
          )}
        </div>
      )}

      <div
        data-note-resize
        onPointerDown={beginResize}
        onPointerMove={duringResize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        aria-hidden="true"
        className={cn(
          "absolute right-0 bottom-0 flex size-6 cursor-nwse-resize touch-none items-end justify-end p-1.5",
          CHROME
        )}
      >
        <svg
          width="8"
          height="8"
          viewBox="0 0 8 8"
          className="text-foreground/40"
        >
          <path
            d="M7 1v6H1"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </div>
  )
}

/** One line of a note at rest: heading, bullet, checkbox or plain words. */
function NoteLineView({
  line,
  color,
  onToggle,
}: {
  line: NoteLine
  color: NoteColor
  onToggle: () => void
}) {
  switch (line.kind) {
    case "blank":
      return <div aria-hidden="true" className="h-[0.7em]" />
    case "heading":
      return (
        <p className="mt-0.5 text-[1.18em] leading-snug font-semibold text-foreground first:mt-0">
          {line.text}
        </p>
      )
    case "bullet":
      return (
        <div className="flex gap-2">
          <span
            aria-hidden="true"
            className="mt-[0.62em] size-[0.32em] shrink-0 rounded-full bg-foreground/55"
          />
          <span className="min-w-0">{line.text}</span>
        </div>
      )
    case "check":
      return (
        <div className="flex gap-2 py-[0.1em]">
          <button
            type="button"
            role="checkbox"
            aria-checked={line.done}
            aria-label={line.text || "To do"}
            onClick={(event) => {
              event.stopPropagation()
              onToggle()
            }}
            className={cn(
              "mt-[0.22em] flex size-[1.05em] shrink-0 items-center justify-center rounded-[0.25em] ring-1 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.92] motion-reduce:transition-none",
              line.done
                ? NOTE_CHECK[color]
                : "ring-foreground/40 hover:ring-foreground/70"
            )}
          >
            {line.done && (
              <CheckIcon className="size-[0.75em]" strokeWidth={3} />
            )}
          </button>
          <span
            className={cn(
              "min-w-0 transition-colors duration-150",
              line.done && "text-foreground/45 line-through"
            )}
          >
            {line.text}
          </span>
        </div>
      )
    case "text":
      return <p className="whitespace-pre-wrap">{line.text}</p>
  }
}
