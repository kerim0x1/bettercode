import { useCallback, useEffect, useRef, useState } from "react"
import {
  recordHistory,
  redoHistory,
  startHistory,
  undoHistory,
  type CanvasHistory,
} from "@/lib/canvas-history"

/**
 * Keeps an undo history of a board snapshot.
 *
 * Changes are recorded once they settle, so a word typed letter by letter,
 * a resize dragged across fifty frames or a click that moved nothing each
 * become one step or none. Applying an undo does not record itself.
 */
export function useCanvasHistory<T>(
  snapshot: T,
  apply: (snapshot: T) => void,
  delay = 450
) {
  const history = useRef<CanvasHistory<T>>(startHistory(snapshot))
  const presentKey = useRef(JSON.stringify(snapshot))
  const latest = useRef(snapshot)
  const applying = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [, setVersion] = useState(0)
  latest.current = snapshot

  const record = useCallback((next: T) => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const key = JSON.stringify(next)
    if (key === presentKey.current) return false
    history.current = recordHistory(history.current, next)
    presentKey.current = key
    setVersion((version) => version + 1)
    return true
  }, [])
  const commit = useCallback(() => record(latest.current), [record])

  useEffect(() => {
    if (applying.current) {
      applying.current = false
      return
    }
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(commit, delay)
  }, [snapshot, commit, delay])

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )

  const step = useCallback(
    (move: typeof undoHistory) => {
      // A change still settling is part of what the user wants undone.
      if (timer.current) commit()
      const next = move(history.current)
      if (!next) return false
      history.current = next
      presentKey.current = JSON.stringify(next.present)
      applying.current = true
      apply(next.present)
      setVersion((version) => version + 1)
      return true
    },
    [apply, commit]
  )

  const undo = useCallback(() => step(undoHistory), [step])
  const redo = useCallback(() => step(redoHistory), [step])

  /** One agent batch owns its own undo step, even between two quick edits. */
  const applyBatch = useCallback(
    (next: T) => {
      commit()
      if (!record(next)) return
      applying.current = true
      apply(next)
    },
    [apply, commit, record]
  )

  /** Every state the history can still bring back, present included. */
  const snapshots = useCallback(
    (): T[] => [
      ...history.current.past,
      history.current.present,
      ...history.current.future,
    ],
    []
  )

  return {
    applyBatch,
    undo,
    redo,
    canUndo: history.current.past.length > 0 || timer.current !== null,
    canRedo: history.current.future.length > 0,
    snapshots,
  }
}
