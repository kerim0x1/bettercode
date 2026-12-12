/**
 * Undo and redo for the board, as plain snapshots.
 *
 * The board is small enough to copy whole, and a snapshot cannot drift from
 * what was on screen the way a list of inverse operations can.
 */

export interface CanvasHistory<T> {
  past: T[]
  present: T
  future: T[]
}

export const CANVAS_HISTORY_LIMIT = 100

export function startHistory<T>(present: T): CanvasHistory<T> {
  return { past: [], present, future: [] }
}

/** A new state: the old one becomes undoable and redo is gone. */
export function recordHistory<T>(
  history: CanvasHistory<T>,
  next: T,
  limit = CANVAS_HISTORY_LIMIT
): CanvasHistory<T> {
  return {
    past: [...history.past, history.present].slice(-limit),
    present: next,
    future: [],
  }
}

export function undoHistory<T>(
  history: CanvasHistory<T>
): CanvasHistory<T> | null {
  const previous = history.past.at(-1)
  if (previous === undefined) return null
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  }
}

export function redoHistory<T>(
  history: CanvasHistory<T>
): CanvasHistory<T> | null {
  const [next, ...rest] = history.future
  if (next === undefined) return null
  return {
    past: [...history.past, history.present],
    present: next,
    future: rest,
  }
}
