import type {
  ProviderUsageReport,
  UsageEntry,
  UsagePricing,
  UsageProviderId,
} from "@/services/backend/coreApi"
import {
  dayRows,
  incompleteDayPrice,
  previousPeriodTotal,
  providerTotals,
  rangeDays,
  USAGE_RANGES,
  type DayUsageRow,
  type UsageMetric,
  type UsageRangeId,
} from "./usage-overview"

type Split = UsagePricing["breakdown"]
export interface UsageLine {
  key: string
  name: string
  provider: UsageProviderId
  tokens: number
  cost: number | null
  days: number
  sessions?: number
  requests?: number
  breakdown?: Split
  charges?: Split
  partialCost?: boolean
  rates?: readonly number[]
}
export interface UsagePlotDay {
  date: string
  value: number | null
  parts: number[]
  missing?: boolean
  priced?: boolean
}
export interface UsageReport {
  total: number | null
  previous: number | null
  rows: UsagePlotDay[]
  labels: string[]
  totals: number[]
  models: UsageLine[]
  providers: UsageLine[]
  partialCost: boolean
  limitedHistory: boolean
}

export const splitLabels = ["Input", "Cached", "Output"]

// Cache writes are new input, cache reads are reused input. Reasoning is
// already included in output by the provider and must not be added again.
export function splitValues(split: Split) {
  return [split.input + split.cacheWrite, split.cacheRead, split.output]
}
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const combined = (values: (number | null)[]) =>
  values.every((value) => value === null)
    ? null
    : sum(values.map((value) => value ?? 0))

function addSplit(first: Split | undefined, next: Split | undefined) {
  if (!next) return first
  if (!first) return { ...next }
  first.input += next.input
  first.output += next.output
  first.cacheRead += next.cacheRead
  first.cacheWrite += next.cacheWrite
  return first
}
function addModel(line: UsageLine, entry: UsageEntry) {
  line.tokens += entry.value
  if (entry.cost !== undefined) line.cost = (line.cost ?? 0) + entry.cost
  line.breakdown = addSplit(line.breakdown, entry.breakdown)
  line.charges = addSplit(line.charges, entry.charges)
}
function matches(value: number, parts: number[]) {
  return Math.abs(value - sum(parts)) < 0.0000001
}

/** Use the host's priced amounts, including local overrides. Old hosts and
 * pruned days can retain a total with no model or category attribution. */
export function usageReport(
  reports: readonly ProviderUsageReport[],
  metric: UsageMetric,
  range: UsageRangeId,
  now: number
): UsageReport {
  const count = USAGE_RANGES.find((item) => item.id === range)!.days
  const dates = rangeDays(reports, count, now)
  const wanted = new Set(dates)
  const all = range === "all"
  const observed = reports.filter(
    (r) => r.status === "ready" || r.daily.length || r.summary.totalTokens
  )
  const byModel = new Map<string, UsageLine>()
  const byDay = new Map(
    dates.map((date) => [
      date,
      {
        parts: [0, 0, 0],
        byProvider: observed.map(() => 0),
        unpriced: false,
        priced: false,
      },
    ])
  )
  const field = metric === "cost" ? "charges" : "breakdown"
  let partialCost = false
  let splitAvailable = true
  const providers = observed.map((report, index) => {
    const { provider } = report
    const base = providerTotals(report, all ? null : wanted)
    const line: UsageLine = {
      key: provider,
      provider,
      name: report.label,
      tokens: base.tokens,
      cost: base.cost,
      sessions: base.sessions,
      days: 0,
    }
    const addEntry = (entry: UsageEntry, daily: boolean) => {
      const key = provider + ":" + entry.id
      const model = byModel.get(key) ?? {
        key,
        name: entry.label,
        provider,
        tokens: 0,
        cost: null,
        days: 0,
      }
      if (daily && (entry.value || entry.cost)) model.days++
      if (daily !== all) addModel(model, entry)
      byModel.set(key, model)
    }
    for (const point of report.daily) {
      const day = byDay.get(point.date)
      // The chart is bounded, but All model totals and active-day counts
      // include every recorded date, including days before the chart.
      if (!day && !all) continue
      for (const entry of point.models ?? []) addEntry(entry, true)
      if (!day) continue
      if (point.tokens || point.sessions || point.cost) line.days++
      if (incompleteDayPrice(point)) day.unpriced = true
      if (point.cost != null) day.priced = true
      day.byProvider[index] = point[metric] ?? 0
      const values = [0, 0, 0]
      for (const entry of point.models ?? []) {
        const split = entry[field]
        if (split)
          splitValues(split).forEach((value, i) => {
            values[i] += value
          })
        if (!all) {
          line.breakdown = addSplit(line.breakdown, entry.breakdown)
          line.charges = addSplit(line.charges, entry.charges)
        }
      }
      if (!matches(day.byProvider[index], values)) splitAvailable = false
      values.forEach((value, i) => {
        day.parts[i] += value
      })
    }
    if (all) {
      for (const entry of report.models) addEntry(entry, false)
      line.breakdown = { ...report.summary.tokens }
      line.charges = report.pricing?.breakdown
      line.days = report.summary.activeDays
      line.partialCost =
        Boolean(report.pricing?.unpricedTokens) ||
        (report.pricing?.pricedTokens ?? 0) !== line.tokens
    } else {
      line.partialCost = base.unpricedDays > 0
    }
    if (line.partialCost) partialCost = true
    return line
  })

  // A quiet provider with a known zero must not make another provider's
  // unpriced usage look free.
  const active = providers.filter((p) => p.tokens || p.cost)
  const total = combined(
    (active.length ? active : providers).map((p) => p[metric])
  )
  const rows = [...byDay].map(([date, day]) => ({
    date,
    value:
      metric === "cost" && day.unpriced && !day.priced
        ? null
        : sum(day.byProvider),
    missing: metric === "cost" && day.unpriced,
    priced: metric === "cost" && day.priced,
    parts: splitAvailable ? day.parts : day.byProvider,
  }))
  const sortByMetric = (a: UsageLine, b: UsageLine) =>
    (b[metric] ?? -1) - (a[metric] ?? -1) || b.tokens - a.tokens
  const models = [...byModel.values()]
    .filter((r) => r.tokens > 0 || r.cost != null)
    .sort(sortByMetric)
  const labels = splitAvailable ? splitLabels : providers.map((p) => p.name)
  const totals = labels.map((_, index) => sum(rows.map((r) => r.parts[index]!)))
  const limitedHistory = all && total !== null && !matches(total, totals)
  return {
    total,
    rows,
    labels,
    totals,
    providers,
    models,
    partialCost,
    limitedHistory,
    previous:
      (metric === "cost" && partialCost) || total == null
        ? null
        : previousPeriodTotal(
            observed,
            providers.map((p) => p.provider),
            count,
            now,
            metric
          ),
  }
}

// Opening a session can create an active day without any tokens to price.
// Keep explicit zero rates on days with usage and count mixed days only once.
export function pricingCoverage(rows: readonly DayUsageRow[]) {
  const usage = rows.filter((d) => d.tokens > 0 || (d.cost ?? 0) > 0)
  const missingDays = usage.filter((d) => d.cost === null || d.partialCost)
  return {
    usageDays: usage.length,
    pricedDays: usage.length - missingDays.length,
    missingDays,
  }
}

export function usagePeriod(
  reports: readonly ProviderUsageReport[],
  now: number
) {
  const days = dayRows(reports, rangeDays(reports, 30, now), "tokens")
  const week = new Set(rangeDays(reports, 7, now))
  const recent = days.filter((day) => week.has(day.date))
  const costs = (rows: typeof days) => combined(rows.map((d) => d.cost))
  const tokens = (rows: typeof days) => sum(rows.map((d) => d.tokens))
  return {
    tokens: {
      value: days.length ? tokens(days) : null,
      lastWeek: days.length ? tokens(recent) : null,
    },
    cost: {
      value: costs(days),
      lastWeek: !recent.length && days.length ? 0 : costs(recent),
      partial: days.some((day) => day.partialCost),
      lastWeekPartial: recent.some((day) => day.partialCost),
    },
    activeDays: days.length,
    ...pricingCoverage(days),
  }
}
