import {
  formatCompact,
  USAGE_RANGES,
  type UsageMetric,
  type UsageRangeId,
} from "@/lib/usage-overview"

// Fictional demo rates in USD per million tokens. Keeping cost in microdollars
// lets the daily rows, CSV and provider totals add up before display rounding.
export const models = [
  {
    name: "Claude Sonnet",
    mark: "Claude",
    provider: "Anthropic",
    input: 8,
    cache: 2,
    output: 28,
  },
  {
    name: "GPT-5.4",
    mark: "OpenAI",
    provider: "OpenAI",
    input: 6,
    cache: 1,
    output: 22,
  },
  {
    name: "Claude Haiku",
    mark: "Claude",
    provider: "Anthropic",
    input: 2,
    cache: 1,
    output: 8,
  },
] as const
export const budget = { tokens: 100_000, cost: 1_000_000 }
export const categories = ["input", "cache", "output"] as const
export const labels = ["Input", "Cached", "Output"]
export type Meter = {
  input: number
  cache: number
  output: number
  tokens: number
  cost: number
  calls: number
}
export type Day = { date: string; models: Meter[]; total: Meter }
export function sum(rows: Meter[]): Meter {
  const result = { input: 0, cache: 0, output: 0, tokens: 0, cost: 0, calls: 0 }
  for (const row of rows) {
    result.tokens += row.tokens
    result.cost += row.cost
    result.calls += row.calls
    for (const key of categories) result[key] += row[key]
  }
  return result
}

// Distribute each period's exact model totals across uneven sample days.
function allocate(value: number, weights: number[]) {
  const total = weights.reduce((a, b) => a + b, 0)
  let used = 0
  return weights.map((w) => {
    const before = Math.round((used * value) / total)
    used += w
    return Math.round((used * value) / total) - before
  })
}
function makeDays() {
  const records: Day[] = []
  const today = new Date()
  const date = new Date(
    Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() - 179)
  )
  function period(days: number, counts: [number, number, number]) {
    const series = models.map((_, m) =>
      allocate(
        counts[m]!,
        Array.from({ length: days }, (_, i) => {
          const d = records.length + i
          return (
            40 +
            14 * Math.cos(d * 0.93) +
            10 * Math.sin(d * 0.39) +
            13 * Math.sin(d * (m + 1) * 1.32 + m) +
            (d % 7 === 1 ? 17 : 0)
          )
        })
      )
    )
    for (let i = 0; i < days; i++) {
      const rows = models.map((rates, m) => {
        const tokens = series[m]![i]!
        const output = Math.round(tokens * (0.25 + 0.08 * Math.sin(i + 3 * m)))
        const cache = Math.round(
          tokens * (0.16 + 0.09 * Math.cos(i * 0.72 + m))
        )
        const input = tokens - output - cache
        const cost =
          input * rates.input + cache * rates.cache + output * rates.output
        return {
          tokens,
          input,
          cache,
          output,
          cost,
          calls: Math.ceil(tokens / (245 + m * 65)),
        }
      })
      records.push({
        date: date.toISOString().slice(0, 10),
        models: rows,
        total: sum(rows),
      })
      date.setUTCDate(date.getUTCDate() + 1)
    }
  }
  period(90, [56231, 49236, 34218])
  period(30, [21204, 17083, 9891])
  period(30, [24822, 19324, 13526])
  period(16, [13830, 9899, 8450])
  period(7, [7842, 6037, 3142])
  period(7, [9792, 5952, 3456])
  return records
}
const history = makeDays()
export function reportFor(range: UsageRangeId) {
  const days = USAGE_RANGES.find((r) => r.id === range)?.days ?? history.length
  const rows = history.slice(-days)
  const previous = history.slice(-days * 2, -days)
  return {
    rows,
    total: sum(rows.map((r) => r.total)),
    previous: previous.length ? sum(previous.map((r) => r.total)) : null,
    byModel: models.map((_, i) => sum(rows.map((r) => r.models[i]!))),
  }
}
export type Report = ReturnType<typeof reportFor>
export const month = reportFor("30d")
export const week = reportFor("7d")
export const count = (n: number) => Math.round(n).toLocaleString("en-US")
export const compact = (n: number) => formatCompact(n).toLowerCase()
export const usd = (micro: number, decimals = 2) =>
  "$" + (micro / 1e6).toFixed(decimals)
export const valueOfMetric = (metric: UsageMetric, n: number, small = false) =>
  metric === "cost" ? usd(n, small ? 3 : 2) : small ? compact(n) : count(n)
const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
})
export const dayLabel = (date: string) => dateFormat.format(new Date(date))
export function reportCsv(report: Report) {
  return [
    "Date,Model,Input,Cached,Output,Tokens,Requests,Estimated USD (demo)",
    ...report.rows.flatMap((day) =>
      day.models.map((m, i) =>
        [
          day.date,
          models[i]!.name,
          m.input,
          m.cache,
          m.output,
          m.tokens,
          m.calls,
          (m.cost / 1e6).toFixed(6),
        ].join(",")
      )
    ),
  ].join("\r\n")
}
