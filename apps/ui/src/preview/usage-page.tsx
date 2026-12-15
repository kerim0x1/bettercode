import { ChevronRight } from "lucide-react"
import type { UsageView } from "@/components/usage-page"
import {
  Breakdown,
  HistoryCard,
  UsageDial,
  UsageFrame,
} from "@/components/usage/usage-dashboard"
import type { UsageMetric } from "@/lib/usage-overview"
import type { UsageReport, UsageLine } from "@/lib/usage-report"
import { showReport, useDemo } from "./demo"
import {
  budget,
  categories,
  labels,
  models,
  month,
  reportCsv,
  reportFor,
  sum,
  valueOfMetric,
  week,
  type Meter,
  type Report,
} from "./metering"

// Only the fixtures are demo-specific. The dashboard renders the same report
// interface as a host with provider history, with monetary values in USD.
function demoReport(report: Report, metric: UsageMetric): UsageReport {
  const dollars = (v: number) => v / 1e6
  const value = (m: Meter) => (metric === "tokens" ? m.tokens : dollars(m.cost))
  function parts(meters: Meter[], indices: number[], cost: boolean) {
    return categories.map((key) =>
      indices.reduce(
        (total, i) =>
          total +
          (cost ? dollars(meters[i]![key] * models[i]![key]) : meters[i]![key]),
        0
      )
    )
  }
  const split = ([input, cacheRead, output]: number[]) => ({
    input: input!,
    cacheRead: cacheRead!,
    cacheWrite: 0,
    output: output!,
  })
  function row(name: string, indices: number[]): UsageLine {
    const total = sum(indices.map((i) => report.byModel[i]!))
    const first = models[indices[0]!]!
    return {
      key: name,
      name,
      provider: first.provider === "OpenAI" ? "codex" : "claude",
      tokens: total.tokens,
      cost: dollars(total.cost),
      requests: total.calls,
      days: report.rows.length,
      breakdown: split(parts(report.byModel, indices, false)),
      charges: split(parts(report.byModel, indices, true)),
      rates:
        indices.length === 1 ? categories.map((key) => first[key]) : undefined,
    }
  }
  const all = models.map((_, i) => i)
  const providers = [...new Set(models.map((m) => m.provider))]
  return {
    total: value(report.total),
    previous: report.previous ? value(report.previous) : null,
    rows: report.rows.map((day) => ({
      date: day.date,
      value: value(day.total),
      parts: parts(day.models, all, metric === "cost"),
    })),
    labels,
    totals: parts(report.byModel, all, metric === "cost"),
    models: models.map((m, i) => row(m.name, [i])),
    providers: providers.map((p) =>
      row(
        p,
        all.filter((i) => models[i]!.provider === p)
      )
    ),
    partialCost: false,
    limitedHistory: false,
  }
}

function exportReport(report: Report) {
  const href = URL.createObjectURL(
    new Blob([reportCsv(report)], { type: "text/csv;charset=utf-8" })
  )
  const link = document.createElement("a")
  link.href = href
  link.download =
    "pulse-demo-" +
    report.rows[0]!.date +
    "-" +
    report.rows.at(-1)!.date +
    ".csv"
  link.click()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

function Budget({
  metric,
  limits = false,
}: {
  metric: UsageMetric
  limits?: boolean
}) {
  const spent = month.total[metric],
    cap = budget[metric]
  const percent = (spent / cap) * 100
  const left = cap - spent
  const perDay = week.total[metric] / 7
  const cost = metric === "cost"
  return (
    <section className="usage-budget" data-cost={cost}>
      <div className="usage-budget-title">
        {cost ? "API budget" : "Token budget"} <span>30 days</span>
      </div>
      <UsageDial
        percent={percent}
        label={cost ? "API budget used" : "Token budget used"}
      />
      <div className="budget-details">
        <div>
          Budget <b>{valueOfMetric(metric, cap)}</b>
        </div>
        <div>
          Remaining <b>{valueOfMetric(metric, left)}</b>
        </div>
        <div>
          7-day average <b>{valueOfMetric(metric, Math.round(perDay))}/day</b>
        </div>
      </div>
      <button onClick={() => showReport(limits ? metric : "limits")}>
        {limits
          ? cost
            ? "View API costs"
            : "View token usage"
          : "View limits"}
        <ChevronRight />
      </button>
    </section>
  )
}

function Limits() {
  return (
    <>
      <div className="usage-grid" data-limits="">
        <Budget metric="tokens" limits />
        <Budget metric="cost" limits />
      </div>
      <section className="usage-breakdown">
        <div className="usage-section-title">
          <h2>Workspace limits</h2>
          <span>Pulse · Pro</span>
        </div>
        <div className="usage-list">
          {[
            { name: "Session time", value: "2h 15m of 5h", percent: 45 },
            { name: "Parallel agents", value: "3 of 5", percent: 60 },
            { name: "Cloud tasks", value: "24 of 100", percent: 24 },
          ].map(({ name, value, percent }, i) => (
            <div className="usage-cap" key={name}>
              <div>
                {name}
                <span>{value}</span>
              </div>
              <div
                role="meter"
                aria-label={name}
                aria-valuenow={percent}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <i data-series={i} style={{ width: percent + "%" }} />
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  )
}

export default function DemoUsagePage({ view }: { view: UsageView }) {
  const range = useDemo((s) => s.range)
  const data = reportFor(range)
  const report = demoReport(data, view === "cost" ? "cost" : "tokens")
  return (
    <UsageFrame
      view={view}
      range={range}
      onClose={() => showReport(null)}
      onView={showReport}
      onRange={(r) => showReport(view, r)}
      status={
        <>
          Pulse <small>Demo</small>
        </>
      }
      onExport={() => exportReport(data)}
      caption="Demo data · API costs use illustrative USD rates. No charges are made."
    >
      {view === "limits" ? (
        <Limits />
      ) : (
        <>
          <div className="usage-grid">
            <HistoryCard key={view} metric={view} report={report} />
            <Budget metric={view} />
          </div>
          <Breakdown metric={view} report={report} />
        </>
      )}
    </UsageFrame>
  )
}
