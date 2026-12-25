import { describe, expect, it } from "vitest"
import {
  DEFAULT_MONACO_FONT_FAMILY,
  computeLineDiff,
  resolveMonacoFontFamily,
} from "./editor-helpers"

describe("computeLineDiff", () => {
  it("marks kept, added and removed lines against the new text", () => {
    expect(computeLineDiff("a\nb\nc", "a\nx\nc")).toEqual([
      { type: "same", newLine: 1 },
      { type: "remove", beforeNewLine: 2, text: "b" },
      { type: "add", newLine: 2 },
      { type: "same", newLine: 3 },
    ])
  })

  it("falls back to an unchanged diff for pathologically large inputs", () => {
    const text = Array.from({ length: 1500 }, (_, i) => `line ${i}`).join("\n")
    const changed = text.replaceAll("line", "changed")
    const ops = computeLineDiff(text, changed)
    expect(ops).toHaveLength(1500)
    expect(ops.every((op) => op.type === "same")).toBe(true)
  })

  it("marks a local change in a long file", () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `line ${i}`)
    const changed = lines.toSpliced(2500, 1, "changed", "added")
    const ops = computeLineDiff(lines.join("\n"), changed.join("\n"))
    expect(ops.filter((op) => op.type !== "same")).toEqual([
      { type: "remove", beforeNewLine: 2501, text: "line 2500" },
      { type: "add", newLine: 2501 },
      { type: "add", newLine: 2502 },
    ])
    // Every line of the new text once, in order.
    expect(
      ops.flatMap((op) => (op.type === "remove" ? [] : [op.newLine]))
    ).toEqual(changed.map((_, i) => i + 1))
  })

  it.each([
    ["a\na\na", "a\na", 1, 0],
    ["a\na", "a\na\na", 0, 1],
    ["a\nb", "a\nb", 0, 0],
    ["", "x", 1, 1],
  ])("counts repeated lines once from %j to %j", (from, to, removed, added) => {
    const ops = computeLineDiff(from, to)
    expect(ops.filter((op) => op.type === "remove")).toHaveLength(removed)
    expect(ops.filter((op) => op.type === "add")).toHaveLength(added)
    expect(ops.filter((op) => op.type !== "remove")).toHaveLength(
      to.split("\n").length
    )
  })
})

describe("resolveMonacoFontFamily", () => {
  it("puts the chosen font first and keeps the default stack as fallback", () => {
    expect(resolveMonacoFontFamily("  ")).toBe(DEFAULT_MONACO_FONT_FAMILY)
    expect(resolveMonacoFontFamily("Iosevka")).toBe(
      `'Iosevka', ${DEFAULT_MONACO_FONT_FAMILY}`
    )
    expect(resolveMonacoFontFamily("O'Font")).toBe(
      `'O\\'Font', ${DEFAULT_MONACO_FONT_FAMILY}`
    )
  })
})
