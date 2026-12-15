import { describe, expect, it } from "vitest"
import { usagePeriod, usageReport } from "./usage-report"
import type {
  ProviderUsageReport,
  UsageEntry,
} from "@/services/backend/coreApi"
import {
  activityStreaks,
  dailySeries,
  dayRows,
  formatMoney,
  formatShare,
  modelRows,
  providerTotals,
  rangeDays,
  usageTotals,
} from "./usage-overview"

function report(
  partial: Partial<ProviderUsageReport> & Pick<ProviderUsageReport, "provider">
): ProviderUsageReport {
  return {
    label: partial.provider,
    status: "ready",
    installed: true,
    authenticated: true,
    version: null,
    plan: null,
    source: "",
    fetchedAt: "2026-10-15T12:00:00.000Z",
    scannedMs: 0,
    summary: {
      totalTokens: 0,
      tokens: {
        input: 0,
        output: 0,
        reasoning: 0,
        cacheRead: 0,
        cacheWrite: 0,
      },
      peakDayTokens: 0,
      peakDayDate: null,
      longestSessionMs: 0,
      currentStreakDays: 0,
      longestStreakDays: 0,
      sessions: 0,
      messages: 0,
      activeDays: 0,
      firstActivity: null,
      lastActivity: null,
      cost: null,
    },
    daily: [],
    pricing: null,
    pricesFile: null,
    models: [],
    insights: [],
    lists: [],
    limits: [],
    limitsObservedAt: null,
    limitNotes: [],
    notes: [],
    ...partial,
  }
}

const now = new Date("2026-10-15T15:00:00").getTime()

const claude = report({
  provider: "claude",
  daily: [
    { date: "2026-09-01", tokens: 900, messages: 0, sessions: 1 },
    { date: "2026-10-14", tokens: 300, messages: 0, sessions: 2, cost: 6 },
    { date: "2026-10-15", tokens: 100, messages: 0, sessions: 1, cost: 2 },
  ],
  pricing: {
    currency: "USD",
    total: 40,
    breakdown: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    pricedTokens: 0,
    unpricedTokens: 0,
    unpricedModels: [],
    hasOverrides: false,
    notes: [],
    cacheSavings: 12,
  },
  models: [
    { id: "claude-opus-5", label: "claude-opus-5", value: 1000, cost: 30 },
    { id: "claude-haiku-4-5", label: "claude-haiku-4-5", value: 300, cost: 10 },
  ],
})
const codex = report({
  provider: "codex",
  daily: [
    { date: "2026-10-15", tokens: 600, messages: 0, sessions: 3, cost: 2 },
  ],
  models: [{ id: "gpt-6-sol", label: "gpt-6-sol", value: 600 }],
})

describe("rangeDays", () => {
  it("ends today and counts calendar days", () => {
    const days = rangeDays([claude], 7, now)
    expect(days).toHaveLength(7)
    expect(days.at(0)).toBe("2026-10-09")
    expect(days.at(-1)).toBe("2026-10-15")
  })

  it("starts All at the first day any report has", () => {
    expect(rangeDays([codex, claude], null, now).at(0)).toBe("2026-09-01")
  })
})

describe("dailySeries", () => {
  it("gives every day a value per provider, 0 where nothing was recorded", () => {
    const rows = dailySeries(
      [claude, codex],
      ["2026-10-13", "2026-10-15"],
      "cost"
    )
    expect(rows).toEqual([
      { date: "2026-10-13", claude: 0, codex: 0 },
      { date: "2026-10-15", claude: 2, codex: 2 },
    ])
    expect(dailySeries([codex], ["2026-10-15"], "tokens")).toEqual([
      { date: "2026-10-15", codex: 600 },
    ])
  })
})

describe("providerTotals", () => {
  it("sums a range and counts days that recorded tokens without a cost", () => {
    const days = new Set(rangeDays([claude], 90, now))
    expect(providerTotals(claude, days)).toEqual({
      provider: "claude",
      cost: 8,
      tokens: 1300,
      sessions: 4,
      unpricedDays: 1,
    })
  })

  it("uses the all-time totals for All", () => {
    expect(providerTotals(claude, null).cost).toBe(40)
  })

  it("keeps cost unknown for a provider without rates", () => {
    expect(providerTotals(report({ provider: "codex" }), new Set()).cost).toBe(
      null
    )
  })
})

describe("modelRows", () => {
  it("ranks every provider's models by cost with their share", () => {
    const rows = modelRows([claude, codex], "cost")
    expect(rows.map((row) => row.label)).toEqual([
      "claude-opus-5",
      "claude-haiku-4-5",
      "gpt-6-sol",
    ])
    expect(rows[0].share).toBeCloseTo(0.75)
    expect(rows[2].cost).toBeNull()
  })

  it("ranks by tokens in the Tokens view", () => {
    expect(modelRows([claude, codex], "tokens").at(1)?.label).toBe("gpt-6-sol")
  })
})

describe("dayRows", () => {
  it("lists active days newest first with their share of the range", () => {
    const rows = dayRows([claude, codex], rangeDays([], 7, now), "tokens")
    expect(rows.map((row) => row.date)).toEqual(["2026-10-15", "2026-10-14"])
    expect(rows[0]).toMatchObject({ cost: 4, tokens: 700, sessions: 4 })
    expect(rows[0].share).toBeCloseTo(0.7)
  })
})

describe("usageTotals", () => {
  it("adds the token split and the cache savings that are reported", () => {
    expect(usageTotals([claude, codex]).cacheSavings).toBe(12)
    expect(usageTotals([codex]).cacheSavings).toBeNull()
  })
})

describe("formats", () => {
  it("writes money and shares the way the tables show them", () => {
    expect(formatMoney(9833.47)).toBe("$9,833.47")
    expect(formatMoney(0.004)).toBe("<$0.01")
    expect(formatShare(0.332)).toBe("33.2%")
    expect(formatShare(0.0004)).toBe("<0.1%")
  })
})

describe("activityStreaks", () => {
  it("counts the current run back from today and keeps the longest", () => {
    const points = (dates: string[]) =>
      dates.map((date) => ({ date, tokens: 1, messages: 0, sessions: 1 }))
    const reports = [
      report({
        provider: "claude",
        daily: points(["2026-09-01", "2026-09-02", "2026-09-03", "2026-10-14"]),
      }),
      report({ provider: "codex", daily: points(["2026-10-13"]) }),
    ]
    // Today (10-15) is quiet, so the run ending yesterday still counts.
    expect(activityStreaks(reports, now)).toEqual({
      current: 2,
      longest: 3,
      longestEnd: "2026-09-03",
    })
  })
})
describe("Provider reporting for the dashboard", () => {
  const entry: UsageEntry = {
    id: "m1",
    label: "Model 1",
    value: 135,
    cost: 0.625,
    breakdown: { input: 80, cacheRead: 30, cacheWrite: 15, output: 10 },
    charges: {
      input: 0.25,
      cacheRead: 0.125,
      cacheWrite: 0.125,
      output: 0.125,
    },
  }
  const point = {
    date: "2026-10-15",
    sessions: 2,
    messages: 5,
    tokens: 135,
    cost: 0.625,
    models: [entry],
  }
  const split = report({
    provider: "codex",
    daily: [
      { ...point, date: "2026-10-01" },
      { ...point, date: "2026-10-14" },
      point,
    ],
  })

  it("uses daily splits and costs in USD, counting cache writes once", () => {
    const result = usageReport([split], "tokens", "7d", now)
    expect(result.total).toBe(270)
    expect(result.totals).toEqual([190, 60, 20])
    expect(result.models).toMatchObject([
      { name: "Model 1", days: 2, cost: 1.25, tokens: 270 },
    ])
    expect(result.providers).toMatchObject([{ days: 2, sessions: 4 }])
    const costs = usageReport([split], "cost", "7d", now)
    expect(costs.total).toBe(1.25)
    expect(costs.totals).toEqual([0.75, 0.25, 0.25])
    expect(usageReport([split], "cost", "30d", now).total).toBe(1.875)
    expect(entry.breakdown?.input).toBe(80)
  })

  it("keeps models with identical names on different providers distinct", () => {
    const result = usageReport(
      [split, { ...split, provider: "claude" }],
      "tokens",
      "7d",
      now
    )
    expect(result.models.map((m) => m.key)).toEqual(["codex:m1", "claude:m1"])
    expect(result.total).toBe(540)
  })

  it("retains the indexed provider total if the token split was pruned", () => {
    const data = report({
      provider: "codex",
      daily: [{ ...point, tokens: 200, models: [{ ...entry, value: 200 }] }],
    })
    const result = usageReport([data], "tokens", "7d", now)
    expect(result.totals).toEqual([200])
    expect(result.labels).toEqual(["codex"])
    expect(result.rows.at(-1)?.value).toBe(200)
  })

  it("marks the cost as partial when two sessions share a model but only one has a retained split", () => {
    const data = report({
      provider: "codex",
      summary: { ...codex.summary, totalTokens: 200 },
      pricing: { ...claude.pricing!, total: 0.625, pricedTokens: 135 },
      daily: [{ ...point, tokens: 200, models: [{ ...entry, value: 200 }] }],
      models: [{ ...entry, value: 200 }],
    })
    for (const range of ["7d", "all"] as const) {
      const costs = usageReport([data], "cost", range, now)
      expect(costs).toMatchObject({
        total: 0.625,
        partialCost: true,
        previous: null,
      })
      expect(costs.rows.at(-1)).toMatchObject({ value: 0.625, missing: true })
      expect(costs.providers[0]).toMatchObject({
        tokens: 200,
        partialCost: true,
      })
    }
    expect(usagePeriod([data], now)).toMatchObject({
      cost: { partial: true, lastWeekPartial: true },
      activeDays: 1,
      pricedDays: 0,
    })
  })

  it("groups pricing gaps by date and identifies the provider, model and missing inputs", () => {
    const partial = report({
      provider: "codex",
      daily: [{ ...point, tokens: 200, models: [{ ...entry, value: 200 }] }],
    })
    const unknown = report({
      provider: "claude",
      daily: [
        {
          ...point,
          cost: undefined,
          models: [
            { ...entry, label: "Model 2", cost: undefined, charges: undefined },
          ],
        },
      ],
    })
    const period = usagePeriod([partial, unknown], now)
    expect(period.usageDays).toBe(1)
    expect(period.pricedDays).toBe(0)
    expect(period.missingDays).toMatchObject([
      {
        date: point.date,
        priceGaps: [
          "codex · Model 1 · Incomplete token split",
          "claude · Model 2 · Missing rate",
        ],
      },
    ])
    expect(period.cost.value).toBe(point.cost)
  })

  it("does not compare cost against a partially priced previous period", () => {
    const previous = {
      ...point,
      date: "2026-10-04",
      tokens: 235,
      models: [entry, { id: "other", label: "Other", value: 100 }],
    }
    const data = report({ provider: "codex", daily: [previous, point] })
    expect(usageReport([data], "cost", "7d", now)).toMatchObject({
      total: 0.625,
      partialCost: false,
      previous: null,
    })
    expect(usageReport([data], "tokens", "7d", now).previous).toBe(235)
    expect(usagePeriod([data], now)).toMatchObject({
      cost: { partial: true, lastWeekPartial: false },
      activeDays: 2,
      pricedDays: 1,
    })
  })

  it("catches tokens without a model and incomplete coverage across providers", () => {
    const data = report({
      provider: "codex",
      daily: [{ ...point, tokens: 155 }],
    })
    expect(usageReport([data], "cost", "7d", now).partialCost).toBe(true)
    const other = report({
      provider: "claude",
      daily: [{ ...point, cost: undefined, models: [] }],
    })
    expect(usagePeriod([split, other], now)).toMatchObject({
      activeDays: 3,
      pricedDays: 2,
      cost: { partial: true, lastWeekPartial: true },
    })
    const quiet = report({ provider: "codex", pricing: claude.pricing })
    expect(usageReport([quiet, other], "cost", "7d", now)).toMatchObject({
      total: null,
      partialCost: true,
    })
  })

  it("counts model days older than the chart and honors older hosts with daily prices only", () => {
    const history = report({
      provider: "codex",
      daily: [{ ...point, date: "2021-01-01" }, point],
      models: [{ ...entry, value: 270 }],
    })
    expect(
      usageReport([history], "tokens", "all", now).models[0]
    ).toMatchObject({ days: 2, tokens: 270 })
    const legacy = report({
      provider: "codex",
      daily: [{ ...point, models: undefined }],
    })
    expect(usageReport([legacy], "cost", "7d", now)).toMatchObject({
      total: 0.625,
      partialCost: false,
    })
    expect(usagePeriod([legacy], now).pricedDays).toBe(1)
  })

  it("distinguishes days with missing prices from free days and incomplete totals", () => {
    const unpriced = report({
      provider: "claude",
      pricing: claude.pricing,
      daily: [{ ...point, cost: undefined, models: [] }],
    })
    expect(usageReport([unpriced], "cost", "7d", now)).toMatchObject({
      total: null,
      partialCost: true,
      previous: null,
    })
    expect(
      usageReport([unpriced], "cost", "7d", now).rows.at(-1)?.value
    ).toBeNull()
    const result = usageReport([unpriced, split], "cost", "7d", now)
    expect(result.total).toBe(1.25)
    expect(result.rows.at(-1)).toMatchObject({ value: 0.625, missing: true })
    expect(
      usageReport(
        [{ ...unpriced, daily: [{ ...point, cost: 0, models: [] }] }],
        "cost",
        "7d",
        now
      ).total
    ).toBe(0)
    expect(usagePeriod([unpriced], now).cost.value).toBeNull()
    expect(usagePeriod([], now).tokens.lastWeek).toBeNull()
  })

  it("uses all-time provider totals, even if some daily history is no longer available", () => {
    const result = usageReport([claude], "cost", "all", now)
    expect(result.total).toBe(40)
    expect(result.models.map((m) => m.cost)).toEqual([30, 10])
    expect(result.limitedHistory).toBe(true)
    const future = report({
      provider: "codex",
      daily: [{ ...point, date: "2030-10-14" }],
    })
    expect(usageReport([future], "tokens", "all", now).rows).toHaveLength(1)
  })
})
