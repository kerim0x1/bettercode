import { describe, expect, it } from "vitest"
import { USAGE_RANGES } from "@/lib/usage-overview"
import { models, month, reportFor, reportCsv, sum, week } from "./metering"

describe("Pulse usage data", () => {
  it("uses the same totals as the pinned answer and comparison periods", () => {
    expect(month.total.tokens).toBe(68400)
    expect(week.total.tokens).toBe(19200)
    expect(
      month.byModel.map((m) =>
        Math.round((m.tokens / month.total.tokens) * 100)
      )
    ).toEqual([46, 32, 22])
    expect(
      ((month.total.tokens / month.previous!.tokens - 1) * 100).toFixed(1)
    ).toBe("18.6")
    expect(week.rows).toEqual(month.rows.slice(-7))
  })
  it.each(USAGE_RANGES)(
    "reconciles daily, model and CSV costs for $label",
    ({ id, days }) => {
      const report = reportFor(id)
      expect(report.rows).toHaveLength(days ?? 180)
      expect(sum(report.byModel)).toEqual(report.total)
      for (const [i, row] of report.byModel.entries()) {
        const rates = models[i]!
        expect(row.input + row.cache + row.output).toBe(row.tokens)
        expect(
          row.input * rates.input +
            row.cache * rates.cache +
            row.output * rates.output
        ).toBe(row.cost)
      }
      const csv = reportCsv(report).split("\r\n").slice(1)
      expect(csv.length).toBe(report.rows.length * models.length)
      expect(
        csv.reduce(
          (n, row) => n + Math.round(Number(row.split(",").at(-1)) * 1e6),
          0
        )
      ).toBe(report.total.cost)
    }
  )
})
