import { afterEach, describe, expect, it } from "vitest"
import {
  useDemo,
  addTurn,
  selectChat,
  showAgents,
  showProjectPlan,
  stageFiles,
  showReport,
  examples,
  markReviewed,
  showOverlay,
  toggleArchive,
  togglePin,
} from "./demo"
import { agentRun, projectFiles, projectSteps } from "./workspace-data"
import { moveStep } from "./plan"
import { changesFor, diffLines } from "./patches"

afterEach(() => useDemo.setState(useDemo.getInitialState(), true))

describe("Browser preview examples", () => {
  it("preserves the research conversation when exploring the agent views", () => {
    const { examples, pinned } = useDemo.getState()
    const id = examples.findIndex((item) => item.research === "lisbon")
    expect(pinned).toContain(id)
    selectChat(id)
    showAgents("Queue")
    expect(useDemo.getState()).toMatchObject({
      overlay: "Agents",
      agentView: "Queue",
    })
    showOverlay(null)
    expect(useDemo.getState()).toMatchObject({ id, overlay: null })
  })
  it("keeps follow-ups in the selected sample conversation", () => {
    selectChat(0)
    addTurn("First")
    selectChat(1)
    addTurn("Second", "Answer")
    expect(useDemo.getState().turns[0]?.[0]?.question).toBe("First")
    expect(useDemo.getState().turns[1]).toEqual([
      { question: "Second", answer: "Answer" },
    ])
  })
  it("creates a local chat from a blank prompt without rewriting the example", () => {
    const before = useDemo.getState().examples
    selectChat(null)
    addTurn("Try another prompt")
    const { examples, id } = useDemo.getState()
    expect(id).toBe(before.length)
    expect(examples.at(-1)).toMatchObject({
      draft: true,
      prompt: "Try another prompt",
    })
    expect(examples.slice(0, -1)).toEqual(before)
  })
  it("closes an archived chat and keeps its pin on restore", () => {
    selectChat(1)
    togglePin(1)
    toggleArchive(1)
    expect(useDemo.getState().id).toBeNull()
    expect(useDemo.getState().archived).toContain(1)
    toggleArchive(1)
    expect(useDemo.getState().archived).not.toContain(1)
    expect(useDemo.getState().pinned).toContain(1)
  })
})

describe("Preview plan", () => {
  const steps = ["Read", "Write", "Review"].map((label, id) => ({
    label,
    id,
    detail: "",
    tool: "",
  }))
  it("moves each step together with its metadata without editing the original", () => {
    const moved = moveStep(steps, 0, 2)
    expect(moved).toEqual([steps[1], steps[2], steps[0]])
    expect(moveStep(moved, 2, 0)).toEqual(steps)
    expect(steps[0]?.label).toBe("Read")
  })
  it("stops keyboard reordering at the ends of the list", () => {
    expect(moveStep(steps, 0, -1)).toBe(steps)
    expect(moveStep(steps, 2, 3)).toBe(steps)
  })
})

describe("Preview reports and file review", () => {
  it("keeps the range across tabs and closes the report on chat selection", () => {
    showReport("tokens", "7d")
    showReport("cost")
    expect(useDemo.getState()).toMatchObject({ range: "7d", report: "cost" })
    selectChat(0)
    expect(useDemo.getState().report).toBeNull()
  })
  it("keeps review progress separate across chats", () => {
    const first = changesFor(examples[0]!).map((d) => d.path)
    const second = changesFor(examples[1]!).map((d) => d.path)
    markReviewed(first, true)
    markReviewed(second, true)
    markReviewed(first, false)
    expect(useDemo.getState().reviewed).toEqual(second)
  })
  it.each(examples)(
    "matches file totals and line numbers for $title",
    (chat) => {
      const files = changesFor(chat)
      expect(files.reduce((a, f) => a + f.added, 0)).toBe(chat.additions)
      expect(files.reduce((a, f) => a + f.removed, 0)).toBe(chat.removed)
      for (const file of files) {
        const lines = diffLines(file)
        for (const field of ["oldNo", "newNo"] as const) {
          const nums = lines.map((l) => l[field]).filter((n) => n !== null)
          expect(nums).toEqual(nums.map((_, i) => file.start + i))
        }
      }
    }
  )
})

describe("Preview workspace", () => {
  it.each(examples)(
    "links the plan and the file preview to the diff for $title",
    (chat) => {
      const files = projectFiles(chat)
      expect(new Set(files.map((f) => f.path)).size).toBe(files.length)
      const edits = projectSteps(chat).filter((step) => step.view === "Changes")
      expect(edits.map((step) => step.detail)).toEqual(
        changesFor(chat).map((f) => f.path)
      )
      for (const patch of changesFor(chat)) {
        const file = files.find((f) => f.path === patch.path)!
        const after = diffLines(patch).filter((line) => line.newNo !== null)
        expect(file.lines).toEqual(after.map((line) => line.text))
        expect(file.start).toBe(after[0]!.newNo)
      }
    }
  )
  it.each(examples)(
    "covers the run duration without gaps for $title",
    (chat) => {
      const [first, second, last] = agentRun(chat)
      expect([first.start, first.end, second.end, last.end]).toEqual([
        0,
        second.start,
        last.start,
        chat.seconds * 10,
      ])
    }
  )
  it("keeps staged and reviewed files independent", () => {
    const [first, second] = changesFor(examples[0]!).map((f) => f.path)
    stageFiles([first!], true)
    stageFiles([first!, second!], true)
    expect(useDemo.getState().staged).toEqual([first, second])
    markReviewed([first!], true)
    stageFiles([first!], false)
    expect(useDemo.getState()).toMatchObject({
      staged: [second],
      reviewed: [first],
    })
  })
  it("keeps the project plan through a run and clears it on close", () => {
    showProjectPlan(examples[1]!)
    showAgents("Run")
    expect(useDemo.getState()).toMatchObject({
      agentView: "Run",
      projectPlan: examples[1],
    })
    showOverlay(null)
    expect(useDemo.getState().projectPlan).toBeNull()
  })
})
