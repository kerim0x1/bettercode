import { describe, expect, it } from "vitest"
import {
  appendChecklistItem,
  checklistProgress,
  continueList,
  parseNoteText,
  toggleNoteCheck,
} from "@/lib/canvas-note-text"

const NOTE = "# Plan\n- [ ] ship\n- [x] test\n* bullet\n[ ] bare\n\nplain"

describe("parseNoteText", () => {
  it("reads headings, checkboxes, bullets, gaps and plain lines", () => {
    expect(parseNoteText(NOTE)).toEqual([
      { kind: "heading", text: "Plan", index: 0 },
      { kind: "check", done: false, text: "ship", index: 1 },
      { kind: "check", done: true, text: "test", index: 2 },
      { kind: "bullet", text: "bullet", index: 3 },
      { kind: "check", done: false, text: "bare", index: 4 },
      { kind: "blank", index: 5 },
      { kind: "text", text: "plain", index: 6 },
    ])
  })

  it("leaves a hash without a space and a link in brackets as text", () => {
    expect(parseNoteText("#tag\n[docs](x)").map((line) => line.kind)).toEqual([
      "text",
      "text",
    ])
  })
})

describe("toggleNoteCheck", () => {
  it("flips only the box on the given line", () => {
    const ticked = toggleNoteCheck(NOTE, 1).split("\n")
    expect(ticked[1]).toBe("- [x] ship")
    expect(ticked[2]).toBe("- [x] test")
    expect(toggleNoteCheck(NOTE, 2).split("\n")[2]).toBe("- [ ] test")
  })

  it("ignores a line that is not there", () => {
    expect(toggleNoteCheck(NOTE, 99)).toBe(NOTE)
  })
})

describe("checklistProgress", () => {
  it("counts done items, and has nothing to say without a checklist", () => {
    expect(checklistProgress(parseNoteText(NOTE))).toEqual({
      done: 1,
      total: 3,
    })
    expect(checklistProgress(parseNoteText("just words"))).toBeNull()
  })
})

describe("appendChecklistItem", () => {
  it("adds an open item on its own line and puts the caret after it", () => {
    expect(appendChecklistItem("hi  \n")).toEqual({
      text: "hi\n- [ ] ",
      caret: 9,
    })
    expect(appendChecklistItem("")).toEqual({ text: "- [ ] ", caret: 6 })
  })
})

describe("continueList", () => {
  it("starts the next item open, whatever the last one was", () => {
    expect(continueList("- [x] done", 10)).toEqual({
      text: "- [x] done\n- [ ] ",
      caret: 17,
    })
    expect(continueList("* one", 5)).toEqual({ text: "* one\n* ", caret: 8 })
  })

  it("ends the list on an empty item and leaves other lines alone", () => {
    expect(continueList("a\n- [ ] ", 8)).toEqual({ text: "a\n", caret: 2 })
    expect(continueList("plain", 5)).toBeNull()
  })
})
