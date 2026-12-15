import { describe, expect, it } from "vitest"
import {
  flattenColumns,
  MAX_COLUMNS,
  MAX_PANES,
  MAX_ROWS_PER_COLUMN,
} from "@/lib/pane-layout"
import {
  activeSample,
  closeSample,
  placeSample,
  sampleId,
  sampleLayout,
  sampleTab,
} from "./sample-panes"

describe("browser sample panes", () => {
  const start = sampleLayout(sampleTab(0))
  const left = start.activePaneId
  const side = placeSample(start, sampleTab(1), left, "right")
  const right = side.activePaneId

  it("adds a column or a row around the target with independent active tabs", () => {
    const stacked = placeSample(side, sampleTab(2), left, "top")
    expect(
      stacked.columns.map((c) => c.map((p) => sampleId(p.activeTabId)))
    ).toEqual([[2, 0], [1]])
    expect(activeSample(stacked)).toBe(2)
    const tabbed = placeSample(stacked, sampleTab(3), right, "into")
    expect(tabbed.columns[1]![0]!.tabs.map((t) => sampleId(t.id))).toEqual([
      1, 3,
    ])
    expect(activeSample(tabbed)).toBe(3)
    const moved = placeSample(tabbed, sampleTab(3), left, "bottom")
    expect(
      moved.columns.map((c) => c.map((p) => sampleId(p.activeTabId)))
    ).toEqual([[2, 0, 3], [1]])
    expect(side.columns.map((c) => c.length)).toEqual([1, 1])
  })

  it("focuses an existing tab, replaces only the active chat and never duplicates an open sample", () => {
    const more = placeSample(side, sampleTab(2), right, "into")
    const focused = placeSample(more, sampleTab(1))
    expect(activeSample(focused)).toBe(1)
    expect(focused.activePaneId).toBe(right)
    const replaced = placeSample(focused, sampleTab(3))
    expect(
      flattenColumns(replaced.columns).flatMap((p) =>
        p.tabs.map((t) => sampleId(t.id))
      )
    ).toEqual([0, 3, 2])
    const combined = placeSample(replaced, sampleTab(0), right, "into")
    expect(combined.columns).toHaveLength(1)
    expect(combined.columns[0]![0]!.tabs).toHaveLength(3)
    expect(activeSample(combined)).toBe(0)
  })

  it("moves tabs into their own pane, closes that pane, and preserves the remaining chat", () => {
    const two = placeSample(start, sampleTab(1), left, "into")
    const split = placeSample(two, sampleTab(0), left, "left")
    expect(split.columns).toHaveLength(2)
    const remaining = closeSample(split, split.activePaneId)
    expect(activeSample(remaining)).toBe(1)
    expect(closeSample(remaining, "stale")).toBe(remaining)
    expect(activeSample(closeSample(remaining, left))).toBeNull()
  })

  it("falls back to tabs at the shared pane limits without dropping a chat", () => {
    let layout = start
    for (let i = 1; i <= 12; i++)
      layout = placeSample(
        layout,
        sampleTab(i),
        left,
        i <= 4 ? "left" : "bottom"
      )
    expect(layout.columns).toHaveLength(MAX_COLUMNS)
    expect(layout.columns.every((c) => c.length <= MAX_ROWS_PER_COLUMN)).toBe(
      true
    )
    const panes = flattenColumns(layout.columns)
    expect(panes.length).toBeLessThanOrEqual(MAX_PANES)
    expect(new Set(panes.flatMap((p) => p.tabs.map((t) => t.id))).size).toBe(13)
    expect(
      panes.every(
        (p) =>
          p.primaryThreadId === null && p.tabs.every((t) => t.threadId === null)
      )
    ).toBe(true)
  })
})
