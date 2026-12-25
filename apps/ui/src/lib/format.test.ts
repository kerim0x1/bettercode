import { expect, it } from "vitest"
import { formatTime, formatTokens } from "./format"

it("shows nothing for a time that cannot be read", () => {
  expect(formatTime("")).toBe("")
  expect(formatTime("soon")).toBe("")
  expect(formatTime("2026-01-01T10:00:00Z")).toMatch(/\d/)
})

it("rounds token counts up to the next unit", () => {
  expect(formatTokens(999)).toBe("999")
  expect(formatTokens(999_499)).toBe("999k")
  expect(formatTokens(999_500)).toBe("1m")
  expect(formatTokens(1_500_000)).toBe("1.5m")
})
