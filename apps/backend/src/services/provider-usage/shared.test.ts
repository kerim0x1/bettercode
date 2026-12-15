import { describe, expect, it } from "vitest"
import { parseLimits } from "./claude"
import {
  addDay,
  addDayModel,
  type DayBucket,
  countMax,
  localDay,
  modelLabel,
  percent,
  streaks,
  summarize,
  topEntries,
} from "./shared"
import { emptyTokenBreakdown } from "./types"

type DayMap = Map<
  string,
  { tokens: number; messages: number; sessions: number }
>

function daysBefore(count: number): string {
  const date = new Date()
  date.setDate(date.getDate() - count)
  return localDay(date)
}

describe("streaks", () => {
  it("counts a run that ends today", () => {
    expect(streaks([daysBefore(0), daysBefore(1), daysBefore(2)])).toEqual({
      current: 3,
      longest: 3,
    })
  })

  it("keeps yesterday's streak alive before today is worked on", () => {
    expect(streaks([daysBefore(1), daysBefore(2)])).toEqual({
      current: 2,
      longest: 2,
    })
  })

  it("stops the current streak at the first missing day", () => {
    const runs = streaks([daysBefore(0), daysBefore(2), daysBefore(3)])
    expect(runs.current).toBe(1)
    expect(runs.longest).toBe(2)
  })

  it("ignores duplicates and unordered input", () => {
    expect(
      streaks(["2026-03-02", "2026-03-01", "2026-03-02", "2026-03-03"]).longest
    ).toBe(3)
  })
})

describe("summarize", () => {
  it("totals tokens and finds the peak day among days that used tokens", () => {
    const daily: DayMap = new Map()
    addDay(daily, "2026-03-01", { tokens: 10, messages: 2, sessions: 1 })
    addDay(daily, "2026-03-02", { tokens: 40, messages: 1, sessions: 1 })
    addDay(daily, "2026-03-03", { tokens: 0, messages: 0, sessions: 1 })
    const summary = summarize({
      daily,
      tokens: emptyTokenBreakdown(),
      sessions: 3,
      messages: 3,
      longestSessionMs: 900_000,
    })
    expect(summary.totalTokens).toBe(50)
    expect(summary.peakDayDate).toBe("2026-03-02")
    expect(summary.peakDayTokens).toBe(40)
    // A day with sessions but no tokens is still an active day.
    expect(summary.activeDays).toBe(3)
    expect(summary.firstActivity).toBe("2026-03-01")
    expect(summary.lastActivity).toBe("2026-03-03")
  })

  it("reports no peak when nothing used tokens", () => {
    const daily: DayMap = new Map()
    addDay(daily, "2026-03-01", { sessions: 1 })
    const summary = summarize({
      daily,
      tokens: emptyTokenBreakdown(),
      sessions: 1,
      messages: 0,
      longestSessionMs: 0,
    })
    expect(summary.peakDayDate).toBeNull()
    expect(summary.totalTokens).toBe(0)
  })
})

describe("topEntries and countMax", () => {
  it("ranks by value and reports each share", () => {
    const counts = new Map([
      ["vercel", 30],
      ["other", 10],
      ["unused", 0],
    ])
    const entries = topEntries(counts)
    expect(entries.map((entry) => entry.id)).toEqual(["vercel", "other"])
    expect(entries[0]?.share).toBeCloseTo(0.75)
  })

  it("returns the dominant key with its share", () => {
    expect(
      countMax(
        new Map([
          ["xhigh", 3],
          ["high", 1],
        ])
      )
    ).toEqual({
      key: "xhigh",
      value: 3,
      share: 0.75,
    })
    expect(countMax(new Map())).toBeNull()
  })
})

describe("percent", () => {
  it("rounds above ten and keeps one decimal below", () => {
    expect(percent(0.639)).toBe("64%")
    expect(percent(0.054)).toBe("5.4%")
    expect(percent(0)).toBe("0%")
  })
})

describe("parseLimits", () => {
  const raw = [
    "You are currently using your subscription to power your Claude Code usage",
    "",
    "Current session: 9% used · resets Sep 22, 7pm (Europe/Berlin)",
    "Current week (all models): 81% used · resets Sep 22, 4pm (Europe/Berlin)",
    "Current week (Fable): 100% used · resets Sep 22, 3:59pm (Europe/Berlin)",
    "",
    "What's contributing to your limits usage?",
    "Last 24h · 957 requests · 10 sessions",
    "  94% of your usage was at >150k context",
  ].join("\n")

  it("reads every window with its reset text", () => {
    const parsed = parseLimits(raw)
    expect(parsed.limits.map((limit) => limit.label)).toEqual([
      "Current session",
      "Current week (all models)",
      "Current week (Fable)",
    ])
    expect(parsed.limits[1]?.usedPercent).toBe(81)
    expect(parsed.limits[0]?.resetLabel).toBe(
      "resets Sep 22, 7pm (Europe/Berlin)"
    )
  })

  it("keeps the plan line and the contribution block apart", () => {
    const parsed = parseLimits(raw)
    expect(parsed.plan).toBe("Subscription")
    // Indentation is preserved so the renderer can nest the detail lines.
    expect(parsed.contributions).toEqual([
      "Last 24h · 957 requests · 10 sessions",
      "  94% of your usage was at >150k context",
    ])
  })

  it("survives output without any percentages", () => {
    expect(parseLimits("Nothing to report").limits).toEqual([])
  })
})

describe("modelLabel", () => {
  it.each([
    ["claude-opus-5-5", "Claude Opus 5.5"],
    ["claude-haiku-4-5-20251001", "Claude Haiku 4.5"],
    ["claude-fable-5", "Claude Fable 5"],
    ["claude-3-5-sonnet-20241022", "Claude 3.5 Sonnet"],
    ["gpt-5.6-sol", "GPT-5.6 Sol"],
    ["gpt-6-astra", "GPT-6 Astra"],
    ["gpt-5.3-codex-spark", "GPT-5.3 Codex Spark"],
    ["o4-mini", "o4 Mini"],
    ["grok-4.7-build-fast", "Grok 4.7 Build Fast"],
    ["coding-codex", "Coding Codex"],
  ])("names %s as %s", (id, label) => {
    expect(modelLabel(id)).toBe(label)
  })
})
describe("daily model attribution", () => {
  it("combines versions once and keeps indexed tokens separate from priced parts", () => {
    const daily = new Map<string, DayBucket>()
    const today = daysBefore(0)
    addDay(daily, today, { tokens: 145, sessions: 3, messages: 5 })
    addDayModel(daily, today, "claude-sonnet-4-20251001", 100)
    addDayModel(daily, today, "claude-sonnet-4", 45)
    const detail = {
      breakdown: { input: 20, cacheRead: 10, cacheWrite: 5, output: 25 },
      charges: { input: 1, cacheRead: 0.25, cacheWrite: 0.5, output: 4 },
    }
    addDayModel(daily, today, "claude-sonnet-4", 0, detail)
    addDayModel(daily, today, "claude-sonnet-4", 0, detail)
    expect(daily.get(today)).toMatchObject({
      sessions: 3,
      messages: 5,
      tokens: 145,
      cost: 11.5,
      models: [
        {
          id: "claude-sonnet-4",
          value: 145,
          cost: 11.5,
          breakdown: { input: 40, cacheRead: 20, cacheWrite: 10, output: 50 },
          charges: { input: 2, cacheRead: 0.5, cacheWrite: 1, output: 8 },
        },
      ],
    })
    expect(detail.breakdown.input).toBe(20)
  })
  it("keeps missing rates distinct from a known zero charge", () => {
    const daily = new Map<string, DayBucket>()
    addDayModel(daily, "2026-02-02", "unknown", 28)
    addDayModel(daily, "2026-02-03", "custom", 100, {
      charges: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    })
    expect(daily.get("2026-02-02")?.cost).toBeUndefined()
    expect(daily.get("2026-02-02")?.models?.[0]?.cost).toBeUndefined()
    expect(daily.get("2026-02-03")?.cost).toBe(0)
    expect(daily.get("2026-02-03")?.models?.[0]?.cost).toBe(0)
  })
})
