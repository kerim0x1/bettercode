import { useState } from "react"
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  ArrowDownRight,
  ChartColumn,
  ChartSpline,
  ChevronDown,
  ChevronRight,
  Coins,
  Download,
  Gauge,
  Layers,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import type { UsageView } from "@/components/usage-page"
import { USAGE_RANGES, type UsageMetric } from "@/lib/usage-overview"
import { showReport, useDemo } from "./demo"
import { Mark } from "./marks"
import {
  budget,
  categories,
  count,
  dayLabel,
  labels,
  models,
  month,
  reportCsv,
  reportFor,
  sum,
  usd,
  valueOfMetric,
  week,
  type Meter,
  type Report,
} from "./metering"
import { TrendChart } from "./trend-chart"

const views = [
  ["tokens", "Token usage", Layers],
  ["cost", "API costs", Coins],
  ["limits", "Limits", Gauge],
] as const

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

function Overview({ metric, report }: { metric: UsageMetric; report: Report }) {
  const [lines, setLines] = useState(metric === "cost")
  const { total, rows, previous } = report
  const cost = metric === "cost"
  const change = previous ? (total[metric] / previous[metric] - 1) * 100 : null
  const parts = categories.map((key) =>
    cost
      ? report.byModel.reduce(
          (acc, row, i) => acc + row[key] * models[i]![key],
          0
        )
      : total[key]
  )
  return (
    <section className="usage-overview">
      <div className="usage-top">
        <div>
          <span>{cost ? "Estimated API cost" : "Total tokens"}</span>
          <div className="usage-total">
            <strong>{valueOfMetric(metric, total[metric])}</strong>
            {change !== null && (
              <span
                className="usage-trend"
                title={"Compared with the preceding " + rows.length + " days"}
              >
                {change > 0 ? <ArrowUpRight /> : <ArrowDownRight />}
                {Math.abs(change).toFixed(1)}%
              </span>
            )}
          </div>
        </div>
        <div className="usage-display" role="group" aria-label="Chart style">
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Stacked bars"
            title="Stacked bars"
            aria-pressed={!lines}
            onClick={() => setLines(false)}
          >
            <ChartColumn />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Line chart"
            title="Line chart"
            aria-pressed={lines}
            onClick={() => setLines(true)}
          >
            <ChartSpline />
          </Button>
        </div>
      </div>
      <div className="usage-sub">
        {dayLabel(rows[0]!.date)} – {dayLabel(rows.at(-1)!.date)} <span>·</span>{" "}
        {valueOfMetric(metric, total[metric] / rows.length, cost)} per day
      </div>
      <TrendChart key={rows.length} rows={rows} lines={lines} metric={metric} />
      <div className="usage-components">
        {labels.map((label, i) => (
          <div key={label}>
            <span>
              <i data-series={i} />
              {label}
            </span>
            <b>{cost ? usd(parts[i]!, 3) : count(parts[i]!)}</b>
          </div>
        ))}
      </div>
    </section>
  )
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
      <div
        className="budget-dial"
        role="meter"
        aria-label={cost ? "API budget used" : "Token budget used"}
        aria-valuenow={Number(percent.toFixed(1))}
        aria-valuemax={100}
        aria-valuemin={0}
      >
        <svg viewBox="0 0 240 126" aria-hidden="true">
          {Array.from({ length: 64 }, (_, i) => (
            <path
              key={i}
              d="M12 120 H28"
              transform={"rotate(" + (180 * i) / 63 + " 120 120)"}
              stroke={
                i < Math.round(percent * 0.64)
                  ? "currentColor"
                  : "var(--ui-line)"
              }
              strokeWidth={3.1}
              strokeLinecap="round"
            />
          ))}
        </svg>
        <div>
          <strong>
            {percent.toFixed(1)}
            <small>%</small>
          </strong>
          <span>Used</span>
        </div>
      </div>
      <div className="budget-details">
        <div>
          Budget <b>{valueOfMetric(metric, cap)}</b>
        </div>
        <div>
          Remaining <b>{valueOfMetric(metric, left)}</b>
        </div>
        <div title="Based on the last 7 days">
          At current pace <b>~{Math.floor(left / perDay)} days left</b>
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

function BreakdownRow({
  name,
  mark,
  data,
  metric,
  total,
  index,
  model,
}: {
  name: string
  mark: string
  data: Meter
  metric: UsageMetric
  total: number
  index: number
  model?: (typeof models)[number]
}) {
  const [open, setOpen] = useState(false)
  const share = (data[metric] / total) * 100
  const cost = metric === "cost"
  return (
    <div className="usage-breakdown-row">
      <button
        className="usage-columns"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>
          <Mark name={mark} />
          {name}
        </span>
        <span className="usage-share">
          <span>
            <i data-series={index} style={{ width: share + "%" }} />
          </span>
          {Math.round(share)}%
        </span>
        <span>{count(data.calls)}</span>
        <span data-main={!cost}>{count(data.tokens)}</span>
        <span data-main={cost}>{usd(data.cost, 3)}</span>
        {open ? <ChevronDown /> : <ChevronRight />}
      </button>
      {open && (
        <div className="usage-details">
          {categories.map((key, i) => (
            <div key={key}>
              <span>{labels[i]} tokens</span>
              <strong>{count(data[key])}</strong>
              {model && (
                <small>
                  {usd(data[key] * model[key], 4)} at ${model[key]}/M
                </small>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Breakdown({
  metric,
  report,
}: {
  metric: UsageMetric
  report: Report
}) {
  const [by, setBy] = useState("model")
  const { total, byModel } = report
  const providers = [
    { name: "Anthropic", mark: "Claude" },
    { name: "OpenAI", mark: "OpenAI" },
  ]
  const rows =
    by === "model"
      ? models.map((m, i) => ({ ...m, model: m, data: byModel[i]! }))
      : providers.map((p) => ({
          ...p,
          model: undefined,
          data: sum(byModel.filter((_, i) => models[i]!.provider === p.name)),
        }))
  return (
    <section className="usage-breakdown">
      <div className="usage-section-title">
        <h2>{metric === "cost" ? "Cost breakdown" : "Token breakdown"}</h2>
        <Tabs value={by} onValueChange={setBy}>
          <TabsList aria-label="Group usage">
            <TabsTrigger value="model">Models</TabsTrigger>
            <TabsTrigger value="provider">Providers</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="usage-list">
        <div className="usage-columns">
          <span>{by === "model" ? "Model" : "Provider"}</span>
          <span>{metric === "cost" ? "Cost share" : "Token share"}</span>
          <span>Requests</span>
          <span>Tokens</span>
          <span>API cost</span>
          <span />
        </div>
        {rows.map((row, i) => (
          <BreakdownRow
            {...row}
            key={by + row.name}
            metric={metric}
            total={total[metric]}
            index={i}
          />
        ))}
      </div>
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
  const report = reportFor(range)
  return (
    <main className="usage-page">
      <header>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Back to chat"
          onClick={() => showReport(null)}
        >
          <ArrowLeft />
        </Button>
        <h1>Usage & costs</h1>
        <span>
          Pulse <small>Demo</small>
        </span>
        {view !== "limits" && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => exportReport(report)}
            aria-label="Export CSV"
          >
            <Download />
            <span>Export CSV</span>
          </Button>
        )}
      </header>
      <div className="usage-scroll">
        <Tabs
          className="usage-shell"
          value={view}
          onValueChange={(v) => showReport(v as UsageView)}
        >
          <div className="usage-toolbar">
            <TabsList variant="line" aria-label="Usage view">
              {views.map(([key, label, Icon]) => (
                <TabsTrigger key={key} value={key}>
                  <Icon />
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
            {view !== "limits" && (
              <div
                className="usage-display"
                role="group"
                aria-label="Day range"
              >
                {USAGE_RANGES.map((r) => (
                  <button
                    key={r.id}
                    aria-pressed={range === r.id}
                    onClick={() => showReport(view, r.id)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <TabsContent value={view}>
            {view === "limits" ? (
              <Limits />
            ) : (
              <>
                <div className="usage-grid">
                  <Overview key={view} metric={view} report={report} />
                  <Budget metric={view} />
                </div>
                <Breakdown metric={view} report={report} />
              </>
            )}
            <p className="usage-caption">
              <Activity />
              Demo data · API costs use illustrative USD rates. No charges are
              made.
            </p>
          </TabsContent>
        </Tabs>
      </div>
    </main>
  )
}
