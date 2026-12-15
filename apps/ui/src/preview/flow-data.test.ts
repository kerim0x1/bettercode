import { describe, it, expect } from "vitest"
import {
  draftNode,
  flowStates,
  flows,
  graphFor,
  layout,
  removeLeaf,
  type FlowType,
} from "./flow-data"

describe("Workflow preview", () => {
  it.each(Object.keys(flows) as FlowType[])(
    "keeps the %s graph clear of overlaps",
    (page) => {
      const items = graphFor(page)
      const { w, h } = layout(page)
      for (const [i, node] of items.entries()) {
        if (node.parent !== -1) expect(items[node.parent]).toBeDefined()
        for (const other of items.slice(i + 1)) {
          expect(
            Math.abs(other.x - node.x) >= w || Math.abs(other.y - node.y) >= h
          ).toBe(true)
        }
      }
    }
  )
  it("reconnects indices after removing a leaf and keeps non-leaf nodes intact", () => {
    const base = graphFor("workflow-builder")
    const expanded = [...base, draftNode(base, 5, "Send email", "Actions")]
    const edited = removeLeaf(expanded, 4)
    expect(edited[edited[edited.length - 1]!.parent]?.name).toBe(
      "Create record"
    )
    expect(removeLeaf(edited, 4)).toBe(edited)
    expect(graphFor("workflow-builder")).toEqual(base)
  })
  it("resolves the HubSpot blocker without changing the other agents", () => {
    const page = "ai-chat-agents",
      items = graphFor(page)
    expect(flowStates(page, items, 1, "running", true)).toEqual([
      "Running",
      "Needs you",
      "Queued",
      "Queued",
      "Queued",
    ])
    expect(flowStates(page, items, 1, "paused", true).slice(0, 2)).toEqual([
      "Paused",
      "Paused",
    ])
    expect(flowStates(page, items, 1, "running", false)[1]).toBe("Running")
  })
  it("keeps the failed claim and its retry visible after approval", () => {
    const page = "agent-orchestration",
      items = graphFor(page)
    const review = flowStates(page, items, 11, "running", false)
    expect(review[11]).toBe("Needs you")
    expect(review.slice(14, 16)).toEqual(["Failed", "Running"])
    expect(flowStates(page, items, 12, "running", false).slice(14, 16)).toEqual(
      ["Failed", "Running"]
    )
    expect(flowStates(page, items, 16, "done", false).slice(14, 16)).toEqual([
      "Failed",
      "Done",
    ])
  })
})
