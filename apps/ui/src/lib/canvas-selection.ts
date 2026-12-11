import {
  anchorKey,
  readCanvasConnections,
  type CanvasConnection,
} from "@/lib/canvas-connections"
import { readCanvasNotes, type CanvasNote } from "@/lib/canvas-notes"
import {
  frameContents,
  readCanvasObjects,
  rectInside,
  type CanvasObject,
} from "@/lib/canvas-objects"
import type { CanvasPoint, CanvasRect } from "@/lib/project-canvas"

/**
 * What can be selected on the board, as the same `kind:id` keys the
 * connection layer uses: objects and sticky notes. Project cards are not
 * selected; they open their chat instead.
 */
export type SelectionKind = "object" | "note"

export function objectKey(id: string): string {
  return `object:${id}`
}

export function noteKey(id: string): string {
  return `note:${id}`
}

export function parseSelectionKey(
  key: string
): { kind: SelectionKind; id: string } | null {
  const split = key.indexOf(":")
  if (split < 0) return null
  const kind = key.slice(0, split)
  if (kind !== "object" && kind !== "note") return null
  return { kind, id: key.slice(split + 1) }
}

export function selectedIds(
  selection: readonly string[],
  kind: SelectionKind
): Set<string> {
  const ids = new Set<string>()
  for (const key of selection) {
    const parsed = parseSelectionKey(key)
    if (parsed?.kind === kind) ids.add(parsed.id)
  }
  return ids
}

/** One key added or taken away, as Shift+click does. */
export function toggleSelection(
  selection: readonly string[],
  key: string
): string[] {
  return selection.includes(key)
    ? selection.filter((item) => item !== key)
    : [...selection, key]
}

/** Everything that moves together with the item under the pointer. */
export interface MovingGroup {
  objects: Set<string>
  notes: Set<string>
}

/**
 * The lead moves itself; this is what comes along. Dragging part of the
 * selection drags all of it, and a frame that moves carries what lies inside
 * it, as it does on its own. Locked objects that were picked stay put, but a
 * moving frame still carries a locked object inside it: the lock is against
 * handling that object, not against its section moving.
 */
export function movingGroup(
  lead: { kind: SelectionKind; id: string },
  selection: readonly string[],
  objects: readonly CanvasObject[],
  notes: readonly CanvasNote[]
): MovingGroup {
  const leadKey = `${lead.kind}:${lead.id}`
  const keys = selection.includes(leadKey) ? selection : [leadKey]
  const picked = selectedIds(keys, "object")
  const movingObjects = new Set<string>()
  for (const object of objects)
    if (picked.has(object.id) && (!object.locked || object.id === lead.id))
      movingObjects.add(object.id)
  const movingNotes = selectedIds(keys, "note")
  for (const object of objects) {
    if (object.kind !== "frame" || !movingObjects.has(object.id)) continue
    for (const inside of frameContents(object, objects))
      movingObjects.add(inside.id)
    for (const note of notes)
      if (!note.pinnedTo && rectInside(note, object)) movingNotes.add(note.id)
  }
  if (lead.kind === "object") movingObjects.delete(lead.id)
  else movingNotes.delete(lead.id)
  return { objects: movingObjects, notes: movingNotes }
}

export function normaliseRect(a: CanvasPoint, b: CanvasPoint): CanvasRect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  }
}

export function rectsTouch(a: CanvasRect, b: CanvasRect): boolean {
  return (
    a.x <= b.x + b.width &&
    b.x <= a.x + a.width &&
    a.y <= b.y + b.height &&
    b.y <= a.y + a.height
  )
}

export interface SelectableRect extends CanvasRect {
  key: string
}

/**
 * What a selection rectangle picks: everything it touches. A frame is only
 * picked when the rectangle takes it whole, so sweeping across a section to
 * gather its contents does not grab the section too.
 */
export function itemsInMarquee(
  marquee: CanvasRect,
  items: readonly (SelectableRect & { frame?: boolean })[]
): string[] {
  return items
    .filter((item) =>
      item.frame ? rectInside(item, marquee) : rectsTouch(item, marquee)
    )
    .map((item) => item.key)
}

export function boundsOf(rects: readonly CanvasRect[]): CanvasRect | null {
  if (!rects.length) return null
  const left = Math.min(...rects.map((rect) => rect.x))
  const top = Math.min(...rects.map((rect) => rect.y))
  const right = Math.max(...rects.map((rect) => rect.x + rect.width))
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export const ALIGN_MODES = [
  "left",
  "center",
  "right",
  "top",
  "middle",
  "bottom",
] as const
export type AlignMode = (typeof ALIGN_MODES)[number]

/** New top-left corners that line the items up along one edge or axis. */
export function alignRects(
  items: readonly SelectableRect[],
  mode: AlignMode
): Map<string, CanvasPoint> {
  const bounds = boundsOf(items)
  const placed = new Map<string, CanvasPoint>()
  if (!bounds) return placed
  for (const item of items) {
    let { x, y } = item
    if (mode === "left") x = bounds.x
    else if (mode === "right") x = bounds.x + bounds.width - item.width
    else if (mode === "center") x = bounds.x + (bounds.width - item.width) / 2
    else if (mode === "top") y = bounds.y
    else if (mode === "bottom") y = bounds.y + bounds.height - item.height
    else y = bounds.y + (bounds.height - item.height) / 2
    placed.set(item.key, { x: Math.round(x), y: Math.round(y) })
  }
  return placed
}

/**
 * Even gaps between the items along one axis, the outermost two staying
 * put. Fewer than three items have nothing to distribute.
 */
export function distributeRects(
  items: readonly SelectableRect[],
  axis: "horizontal" | "vertical"
): Map<string, CanvasPoint> {
  const placed = new Map<string, CanvasPoint>()
  if (items.length < 3) return placed
  const horizontal = axis === "horizontal"
  const start = (rect: CanvasRect) => (horizontal ? rect.x : rect.y)
  const size = (rect: CanvasRect) => (horizontal ? rect.width : rect.height)
  const sorted = [...items].sort((a, b) => start(a) - start(b))
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const span = start(last) + size(last) - start(first)
  const filled = sorted.reduce((total, rect) => total + size(rect), 0)
  const gap = (span - filled) / (sorted.length - 1)
  let cursor = start(first)
  for (const item of sorted) {
    placed.set(
      item.key,
      horizontal
        ? { x: Math.round(cursor), y: item.y }
        : { x: item.x, y: Math.round(cursor) }
    )
    cursor += size(item) + gap
  }
  return placed
}

/** A line drawn while something snaps, in board coordinates. */
export interface SnapGuide {
  axis: "x" | "y"
  /** Where the line runs: an x for a vertical line, a y for a horizontal. */
  at: number
  from: number
  to: number
}

/**
 * Pulls a moving rectangle onto the nearest edge or centre of the others
 * when one is within `threshold`, separately on each axis, and returns the
 * guides that show what it lined up with.
 */
export function snapRect(
  moving: CanvasRect,
  others: readonly CanvasRect[],
  threshold: number
): { dx: number; dy: number; guides: SnapGuide[] } {
  const lines = (rect: CanvasRect, axis: "x" | "y") =>
    axis === "x"
      ? [rect.x, rect.x + rect.width / 2, rect.x + rect.width]
      : [rect.y, rect.y + rect.height / 2, rect.y + rect.height]
  const best = (axis: "x" | "y") => {
    let shift = 0
    let distance = threshold + 1
    for (const other of others)
      for (const target of lines(other, axis))
        for (const own of lines(moving, axis)) {
          const gap = target - own
          if (Math.abs(gap) < distance) {
            distance = Math.abs(gap)
            shift = gap
          }
        }
    return distance <= threshold ? shift : null
  }
  const dx = best("x")
  const dy = best("y")
  const snapped = {
    ...moving,
    x: moving.x + (dx ?? 0),
    y: moving.y + (dy ?? 0),
  }
  // One guide per line, running across everything that sits on it.
  const merged = new Map<string, SnapGuide>()
  for (const axis of ["x", "y"] as const) {
    if ((axis === "x" ? dx : dy) === null) continue
    const own = lines(snapped, axis)
    for (const other of others)
      for (const target of lines(other, axis)) {
        if (!own.some((line) => Math.abs(line - target) <= 1)) continue
        const span =
          axis === "x"
            ? [
                snapped.y,
                snapped.y + snapped.height,
                other.y,
                other.y + other.height,
              ]
            : [
                snapped.x,
                snapped.x + snapped.width,
                other.x,
                other.x + other.width,
              ]
        const key = `${axis}:${Math.round(target * 2) / 2}`
        const known = merged.get(key)
        merged.set(key, {
          axis,
          at: target,
          from: Math.min(...span, known?.from ?? Infinity),
          to: Math.max(...span, known?.to ?? -Infinity),
        })
      }
  }
  const guides = [...merged.values()]
  return { dx: dx ?? 0, dy: dy ?? 0, guides }
}

/** The clipboard format the board writes, so a paste can tell its own. */
export const CANVAS_CLIPBOARD_TYPE = "application/x-betterc0de-canvas"

export interface CanvasClipboard {
  version: 1
  objects: CanvasObject[]
  notes: CanvasNote[]
  /** Only the lines running between two copied items. */
  connections: CanvasConnection[]
}

/**
 * The copied part of the board. Notes are passed in where they are shown, so
 * a pinned note copies to its place beside the card; the copy itself stands
 * on its own, since the card may not want a second one.
 */
export function writeClipboard(
  objects: readonly CanvasObject[],
  notes: readonly CanvasNote[],
  connections: readonly CanvasConnection[]
): CanvasClipboard {
  const copied = new Set([
    ...objects.map((object) => objectKey(object.id)),
    ...notes.map((note) => noteKey(note.id)),
  ])
  return {
    version: 1,
    objects: [...objects],
    notes: notes.map((note) => {
      const loose = { ...note }
      delete loose.pinnedTo
      delete loose.pinOffset
      return loose
    }),
    connections: connections.filter(
      (edge) =>
        copied.has(anchorKey(edge.from)) && copied.has(anchorKey(edge.to))
    ),
  }
}

export function readClipboard(raw: string): CanvasClipboard | null {
  try {
    const parsed = JSON.parse(raw) as Partial<CanvasClipboard>
    if (
      parsed?.version !== 1 ||
      !Array.isArray(parsed.objects) ||
      !Array.isArray(parsed.notes)
    )
      return null
    // Read back through the board's own readers, so a hand-made or
    // half-copied payload cannot put a broken object on the board.
    return {
      version: 1,
      objects: readCanvasObjects(JSON.stringify(parsed.objects)),
      notes: readCanvasNotes(JSON.stringify(parsed.notes)),
      connections: readCanvasConnections(
        JSON.stringify(parsed.connections ?? [])
      ),
    }
  } catch {
    return null
  }
}

/**
 * Fresh copies of a clipboard, shifted by `offset`, with new ids throughout
 * and the lines between them rewired to the copies. Copies are unlocked, as
 * a duplicate is.
 */
export function cloneClipboard(
  clip: CanvasClipboard,
  offset: CanvasPoint,
  makeId: () => string
): CanvasClipboard {
  const renamed = new Map<string, string>()
  const objects = clip.objects.map((object) => {
    const id = makeId()
    renamed.set(objectKey(object.id), id)
    return {
      ...object,
      id,
      x: Math.round(object.x + offset.x),
      y: Math.round(object.y + offset.y),
      locked: false,
    }
  })
  const notes = clip.notes.map((note) => {
    const id = makeId()
    renamed.set(noteKey(note.id), id)
    return {
      ...note,
      id,
      x: Math.round(note.x + offset.x),
      y: Math.round(note.y + offset.y),
    }
  })
  const connections = clip.connections.flatMap((edge) => {
    const from = renamed.get(anchorKey(edge.from))
    const to = renamed.get(anchorKey(edge.to))
    if (!from || !to) return []
    return [
      {
        id: `edge-${makeId()}`,
        from: { ...edge.from, id: from },
        to: { ...edge.to, id: to },
      },
    ]
  })
  return { version: 1, objects, notes, connections }
}

/** The keys a pasted or duplicated set is selected by. */
export function clipboardKeys(clip: CanvasClipboard): string[] {
  return [
    ...clip.objects.map((object) => objectKey(object.id)),
    ...clip.notes.map((note) => noteKey(note.id)),
  ]
}

/** Words a copied selection leaves for apps that cannot read the board. */
export function clipboardText(
  objects: readonly CanvasObject[],
  notes: readonly CanvasNote[]
): string {
  const words: string[] = []
  for (const object of objects) {
    if (object.kind === "text" || object.kind === "shape")
      words.push(object.text)
    else if (object.kind === "frame" || object.kind === "task")
      words.push(object.title)
    else if (object.kind === "embed" && object.url) words.push(object.url)
  }
  for (const note of notes) words.push(note.text)
  return words.filter((word) => word.trim()).join("\n\n")
}
