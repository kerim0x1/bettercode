import { describe, expect, it } from "vitest"
import { hasAnsi, parseAnsiLines, stripAnsi } from "./ansi-text"

describe("ansi text", () => {
  it("turns color codes into styled spans", () => {
    const lines = parseAnsiLines(
      "Up 27 seconds\nBot logged in as \u001b[36mMain#0850\u001b[39m"
    )
    expect(lines[1]).toEqual([
      { text: "Bot logged in as ", style: {} },
      { text: "Main#0850", style: { fg: 6 } },
    ])
  })

  it("drops other escape sequences and keeps the last drawn progress", () => {
    expect(
      stripAnsi("\u001b[31m[ERROR]\u001b[0m done\u001b]0;title\u0007\u001b[2K")
    ).toBe("[ERROR] done")
    expect(stripAnsi("10%\r50%\r100% done\r\n")).toBe("100% done\n")
  })

  it("reads 256 and true colors and carries a style across lines", () => {
    const [first, second] = parseAnsiLines(
      "\u001b[38;5;196mA\u001b[38;2;10;20;300;1mB\nC"
    )
    expect(first).toEqual([
      { text: "A", style: { fg: "rgb(255, 0, 0)" } },
      { text: "B", style: { fg: "rgb(10, 20, 255)", bold: true } },
    ])
    expect(second).toEqual([
      { text: "C", style: { fg: "rgb(10, 20, 255)", bold: true } },
    ])
  })

  it("knows text without escapes", () => {
    expect(hasAnsi("plain")).toBe(false)
    expect(hasAnsi("\u001b[1mbold")).toBe(true)
  })
})
