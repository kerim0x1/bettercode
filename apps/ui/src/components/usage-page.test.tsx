import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import type { ProviderUsageReport } from "@/services/backend/coreApi"
import { TooltipProvider } from "@/components/ui/tooltip"
import { dayRows, localDayKey, rangeDays } from "@/lib/usage-overview"
import * as usageReports from "@/lib/usage-report"
import { pricingCoverage, usagePeriod, usageReport } from "@/lib/usage-report"
import { HistoryCard } from "./usage/usage-dashboard"
import { UsageBudget } from "./usage/usage-budget"

const state = vi.hoisted(() => ({
  reports: [] as ProviderUsageReport[],
  loading: false,
  refreshing: false,
  error: null as string | null,
  loadedAt: 0,
  load: vi.fn(() => Promise.resolve()),
}))
vi.mock("@/lib/usage-store", () => {
  const useUsageStore = (selector?: (value: typeof state) => unknown) =>
    selector ? selector(state) : state
  useUsageStore.getState = () => state
  return { useUsageStore }
})
import { UsagePage, type UsageView } from "./usage-page"

function render(view: UsageView = "cost") {
  return renderToStaticMarkup(
    <TooltipProvider>
      <UsagePage onClose={() => {}} view={view} onViewChange={() => {}} />
    </TooltipProvider>
  )
}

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
    fetchedAt: new Date().toISOString(),
    scannedMs: 0,
    summary: {
      totalTokens: 1000,
      tokens: {
        input: 100,
        output: 100,
        reasoning: 0,
        cacheRead: 700,
        cacheWrite: 100,
      },
      peakDayTokens: 0,
      peakDayDate: null,
      longestSessionMs: 0,
      currentStreakDays: 0,
      longestStreakDays: 0,
      sessions: 3,
      messages: 0,
      activeDays: 1,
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

describe("usage estimates", () => {
  const now = new Date("2026-10-15T12:00:00").getTime()
  const point = {
    date: "2026-10-15",
    tokens: 4200,
    sessions: 2,
    messages: 3,
    cost: 7,
  }
  const priced = report({ provider: "codex", daily: [point] })
  const missing = report({
    provider: "claude",
    daily: [{ ...point, cost: undefined }],
  })
  const budget = (reports: ProviderUsageReport[], days: number | null = 30) =>
    renderToStaticMarkup(
      <UsageBudget
        metric="cost"
        scope="all"
        scopeLabel="All providers"
        onLimits={() => {}}
        period={usagePeriod(reports, now)}
        coverage={{
          ...pricingCoverage(
            dayRows(reports, rangeDays(reports, days, now), "tokens")
          ),
          days,
        }}
      />
    )

  afterEach(() => vi.unstubAllGlobals())

  it("counts days with token usage in the selected range and keeps the budget at 30 days", () => {
    const data = report({
      provider: "codex",
      daily: [
        { ...point, date: "2026-09-01", cost: 5 },
        { ...point, date: "2026-10-01", cost: undefined },
        { ...point, date: "2026-10-13", cost: undefined, tokens: 0 },
        { ...point, date: "2026-10-14", cost: 0 },
        point,
      ],
    })
    const week = budget([data], 7)
    expect(week).toContain('aria-valuenow="100"')
    expect(week).toContain("2 of 2")
    expect(week).not.toContain("with missing data")
    expect(budget([data], 30)).toContain("1 day with missing data")
    expect(budget([data], 30)).toContain("2 of 3")
    expect(budget([data], 90)).toContain("3 of 4")
    expect(budget([data], null)).toContain("3 of 4")
    vi.stubGlobal("localStorage", { getItem: () => "100" })
    const capped = budget([data], 7)
    expect(capped).toContain("2 of 3")
    expect(capped).toContain("$7.00")
    expect(capped).not.toContain("Remaining")
  })

  it("leaves coverage empty for sessions without tokens and shows zero for unpriced tokens", () => {
    const empty = report({
      provider: "codex",
      daily: [{ ...point, tokens: 0, cost: undefined }],
    })
    expect(budget([empty])).not.toContain('role="meter"')
    expect(budget([missing])).toContain('aria-valuenow="0"')
  })

  it("uses a 7-day average instead of projecting a fixed end date for a rolling budget", () => {
    vi.stubGlobal("localStorage", { getItem: () => "100" })
    const html = budget([priced])
    expect(html).toContain("$93.00")
    expect(html).toContain("$1.00/day")
    expect(html).not.toContain("days left")
  })

  it("shows known costs and coverage instead of a misleading balance", () => {
    vi.stubGlobal("localStorage", { getItem: () => "100" })
    const html = budget([priced, missing])
    expect(html).toContain("$7.00")
    expect(html).toContain("Fully priced days")
    expect(html).toContain("0 of 1")
    expect(html).not.toContain("Remaining")
    expect(html).not.toContain("$93.00")
  })

  it("identifies both years on a history that crosses New Year", () => {
    const data = report({
      provider: "codex",
      daily: [{ ...point, date: "2025-12-18" }, point],
    })
    const history = renderToStaticMarkup(
      <HistoryCard
        metric="cost"
        report={usageReport([data], "cost", "all", now)}
      />
    )
    expect(history).toContain("Dec 18, 2025 – Oct 15, 2026")
  })

  it("distinguishes known free activity from missing prices and no activity", () => {
    const history = (reports: ProviderUsageReport[]) =>
      renderToStaticMarkup(
        <HistoryCard
          metric="cost"
          report={usageReport(reports, "cost", "7d", now)}
        />
      )
    expect(
      history([report({ provider: "codex", daily: [{ ...point, cost: 0 }] })])
    ).toContain("Estimated API cost is $0.00")
    expect(history([missing])).toContain("No prices for this period")
    expect(history([])).toContain("No recorded usage")
  })
})

describe("usage page", () => {
  beforeEach(() => {
    state.reports = []
    state.loading = false
    state.refreshing = false
    state.error = null
  })

  it("skips cost and period calculations while checking limits", () => {
    const history = vi.spyOn(usageReports, "usageReport")
    const period = vi.spyOn(usageReports, "usagePeriod")
    try {
      state.reports = [report({ provider: "claude" })]
      render("limits")
      expect(history).not.toHaveBeenCalled()
      expect(period).not.toHaveBeenCalled()
    } finally {
      history.mockRestore()
      period.mockRestore()
    }
  })

  it("offers Cost, Tokens and Limits and shows both providers' logos while loading", () => {
    state.loading = true
    const html = render()
    expect(html).toContain('role="tablist"')
    for (const label of ["Cost", "Tokens", "Limits"]) {
      expect(html).toContain(`>${label}</button>`)
    }
    expect(html).toContain('src="/icons/providers/claude.svg"')
    expect(html).toContain('src="/icons/providers/openai.svg"')
    expect(html).toContain("dark:invert")
    expect(html).not.toContain("Grok")
    expect(html).toContain('aria-busy="true"')
  })

  it("keeps the shown reports and says so while newer ones are read", () => {
    state.reports = [report({ provider: "claude" })]
    state.refreshing = true
    const html = render()
    expect(html).toContain("Updating…")
    expect(html).toContain("motion-safe:animate-spin")
    expect(html).not.toContain('aria-busy="true"')
  })

  it("exposes request errors above the views", () => {
    state.error = "Could not update usage. Try refreshing again."
    const html = render()
    expect(html).toContain('role="alert"')
    expect(html).toContain(state.error)
  })

  it("adds the providers into one total with their share", () => {
    const today = localDayKey(Date.now())
    const day = (tokens: number) => [
      { date: today, tokens, messages: 0, sessions: 1 },
    ]
    state.reports = [
      report({ provider: "claude", daily: day(3000) }),
      report({ provider: "codex", daily: day(1000) }),
    ]
    const html = render("tokens")
    // Today's 3K + 1K tokens in the 30-day range, Claude's share of them.
    expect(html).toContain("4K")
    expect(html).toContain("75.0%")
    expect(html).toContain("Where the tokens go")
  })

  it("uses the time of a real limit reading, even if a provider without limits refreshed more recently", () => {
    state.reports = [
      report({ provider: "claude", limits: [] }),
      report({
        provider: "codex",
        limitsObservedAt: new Date(Date.now() - 6 * 3_600_000).toISOString(),
        limits: [
          {
            id: "weekly",
            label: "Weekly limit",
            usedPercent: 20,
            resetsAt: null,
            resetLabel: null,
          },
        ],
      }),
    ]
    const output = render("limits")
    expect(output).toContain("Latest reading 6 h ago")
    expect(output).not.toContain("Live · checked just now")
  })

  it.each([
    [0, "Available"],
    [75, "Getting close"],
    [95, "Almost at limit"],
    [100, "Limit reached"],
  ])(
    "gives a %s percent used limit an accessible meter and a text status",
    (usedPercent, status) => {
      state.reports = [
        report({
          provider: "codex",
          limits: [
            {
              id: "weekly",
              label: "Weekly limit",
              usedPercent,
              resetsAt: null,
              resetLabel: "Resets someday",
            },
          ],
        }),
      ]
      const html = render("limits")
      expect(html).toContain('role="meter"')
      expect(html).toContain(`aria-valuenow="${100 - usedPercent}"`)
      expect(html).toContain(status)
      expect(html).toContain("someday")
    }
  )
})
