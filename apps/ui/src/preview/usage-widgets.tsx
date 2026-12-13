import { useState } from "react"
import { ArrowUpRight, Coins, ChevronRight } from "lucide-react"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { UsageMetric } from "@/lib/usage-overview"
import { showReport, useDemo } from "./demo"
import {
  budget,
  compact,
  count,
  dayLabel,
  models,
  month,
  usd,
  week,
} from "./metering"
import { Mark } from "./marks"

export function Quota() {
  const view = useDemo((s) => s.report)
  const max = Math.max(...month.rows.map((r) => r.total.tokens))
  return (
    <div className="quota-links">
      <button
        className="sample-quota"
        aria-current={view === "tokens" ? "page" : undefined}
        aria-label="Usage and limits"
        onClick={() => showReport("tokens", "30d")}
      >
        <span>
          Token usage <ArrowUpRight />
        </span>
        <strong>
          {compact(month.total.tokens)}{" "}
          <small>/ {compact(budget.tokens)}</small>
        </strong>
        <span className="mini-chart" aria-hidden="true">
          {month.rows.slice(-17).map((r) => (
            <i
              key={r.date}
              style={{ height: (r.total.tokens / max) * 100 + "%" }}
            />
          ))}
        </span>
      </button>
      <button
        className="quota-cost"
        aria-current={view === "cost" ? "page" : undefined}
        onClick={() => showReport("cost", "30d")}
      >
        <Coins />
        API costs <strong>{usd(month.total.cost)}</strong>
        <ChevronRight />
      </button>
    </div>
  )
}

export function UsageChart() {
  const [range, setRange] = useState<"7d" | "30d">("30d")
  const [metric, setMetric] = useState<UsageMetric>("tokens")
  const [hover, inspect] = useState<number | null>(null)
  const report = range === "30d" ? month : week
  const max = Math.max(...report.rows.map((r) => r.total[metric]))
  const day = hover === null ? null : report.rows[hover]
  const current = day?.total ?? report.total
  const change = (report.total[metric] / report.previous![metric] - 1) * 100
  const format = (n: number) =>
    metric === "cost" ? usd(n, day ? 3 : 2) : day ? count(n) : compact(n)
  return (
    <div className="sample-stats">
      <div className="stat-label">
        <Tabs value={metric} onValueChange={(v) => setMetric(v as UsageMetric)}>
          <TabsList aria-label="Preview metric">
            <TabsTrigger value="tokens">Tokens</TabsTrigger>
            <TabsTrigger value="cost">API costs</TabsTrigger>
          </TabsList>
        </Tabs>
        <Tabs
          value={range}
          onValueChange={(v) => {
            setRange(v === "7d" ? "7d" : "30d")
            inspect(null)
          }}
        >
          <TabsList aria-label="Preview range">
            <TabsTrigger value="7d">7D</TabsTrigger>
            <TabsTrigger value="30d">30D</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="stat-total">
        {format(current[metric])}
        <span>
          {day ? (
            dayLabel(day.date)
          ) : (
            <>
              <ArrowUpRight />
              {change.toFixed(1)}%
            </>
          )}
        </span>
      </div>
      <div
        className="day-chart"
        tabIndex={0}
        role="slider"
        aria-label="Daily usage"
        aria-valuemin={1}
        aria-valuemax={report.rows.length}
        aria-valuenow={(hover ?? report.rows.length - 1) + 1}
        aria-valuetext={
          day
            ? dayLabel(day.date) + " " + format(current[metric])
            : "Period total " + format(current[metric])
        }
        onFocus={() => inspect(report.rows.length - 1)}
        onBlur={() => inspect(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault()
            inspect(
              Math.max(
                0,
                Math.min(
                  report.rows.length - 1,
                  (hover ?? report.rows.length - 1) +
                    (e.key === "ArrowLeft" ? -1 : 1)
                )
              )
            )
          }
        }}
        onMouseLeave={() => inspect(null)}
      >
        {report.rows.map((r, i) => (
          <div
            key={r.date}
            onMouseEnter={() => inspect(i)}
            data-on={hover === i}
          >
            <span style={{ height: (r.total[metric] / max) * 100 + "%" }}>
              {r.models.map((m, k) => (
                <i
                  key={k}
                  style={{ height: (m[metric] / r.total[metric]) * 100 + "%" }}
                />
              ))}
            </span>
          </div>
        ))}
      </div>
      <div className="chart-labels">
        <span>{dayLabel(report.rows[0]!.date)}</span>
        <span>
          {dayLabel(report.rows[Math.floor(report.rows.length / 2)]!.date)}
        </span>
        <span>Today</span>
      </div>
      <div className="model-split">
        <h4>By model</h4>
        {models.map((m, i) => {
          const value = (day?.models ?? report.byModel)[i]![metric]
          return (
            <div key={m.name}>
              <i />
              <Mark name={m.mark} />
              {m.name}
              <strong>{format(value)}</strong>
              <small>{Math.round((value / current[metric]) * 100)}%</small>
            </div>
          )
        })}
      </div>
      <button
        className="expand-usage"
        onClick={() => showReport(metric, range)}
      >
        View {metric === "cost" ? "API costs" : "token usage"}
        <ArrowUpRight />
      </button>
    </div>
  )
}
