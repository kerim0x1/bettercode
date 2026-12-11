import { describe, expect, it } from "vitest"
import {
  recordHistory,
  redoHistory,
  startHistory,
  undoHistory,
} from "@/lib/canvas-history"

describe("canvas history", () => {
  it("undoes and redoes in order", () => {
    let history = startHistory("a")
    history = recordHistory(history, "b")
    history = recordHistory(history, "c")
    const undone = undoHistory(history)
    expect(undone).toEqual({ past: ["a"], present: "b", future: ["c"] })
    expect(redoHistory(undone!)).toEqual({
      past: ["a", "b"],
      present: "c",
      future: [],
    })
  })

  it("forgets the redo branch once something new happens", () => {
    const undone = undoHistory(recordHistory(startHistory(1), 2))!
    expect(recordHistory(undone, 3).future).toEqual([])
  })

  it("has nothing to undo or redo at the ends", () => {
    expect(undoHistory(startHistory(0))).toBeNull()
    expect(redoHistory(startHistory(0))).toBeNull()
  })

  it("keeps only the most recent steps", () => {
    let history = startHistory(0)
    for (let step = 1; step <= 5; step++)
      history = recordHistory(history, step, 3)
    expect(history.past).toEqual([2, 3, 4])
  })
})
