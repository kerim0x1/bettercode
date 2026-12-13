import { useState, type ReactNode } from "react"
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
import { ProviderIcon } from "@/components/provider-icon"
import { usageProviderIcon } from "./usage-surface"
import type { UsageView } from "@/components/usage-page"
import {
  formatCompact,
  formatShare,
  USAGE_RANGES,
  type UsageRangeId,
  type UsageMetric,
} from "@/lib/usage-overview"
import {
  splitLabels,
  splitValues,
  type UsageReport,
  type UsageLine,
} from "@/lib/usage-report"
import { dayLabel, formatUsage, TrendChart } from "@/preview/trend-chart"

const views = [
  ["tokens", "Token usage", Layers],
  ["cost", "API costs", Coins],
  ["limits", "Limits", Gauge],
] as const

export function UsageFrame({
  view,
  range,
  onClose,
  onView,
  onRange,
  onExport,
  status,
  actions,
  filter,
  alert,
  children,
  caption,
}: {
  view: UsageView
  range: UsageRangeId
  onClose: () => void
  onView: (view: UsageView) => void
  onRange: (range: UsageRangeId) => void
  onExport?: () => void
  status: ReactNode
  actions?: ReactNode
  filter?: ReactNode
  alert?: ReactNode
  children: ReactNode
  caption?: ReactNode
}) {
  return (
    <main className="usage-page" data-report={view}>
      <header>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Back to chat"
          onClick={onClose}
        >
          <ArrowLeft />
        </Button>
        <h1>Usage &amp; costs</h1>
        <span role="status">{status}</span>
        {actions}
        {view !== "limits" && (
          <Button
            variant="outline"
            size="sm"
            onClick={onExport}
            disabled={!onExport}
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
          onValueChange={(v) => onView(v as UsageView)}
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
              <div className="usage-filters">
                {filter}
                <div
                  className="usage-display"
                  role="group"
                  aria-label="Day range"
                >
                  {USAGE_RANGES.map((r) => (
                    <button
                      type="button"
                      key={r.id}
                      aria-pressed={range === r.id}
                      onClick={() => onRange(r.id)}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          {alert}
          <TabsContent value={view}>
            {children}
            {caption && (
              <p className="usage-caption">
                <Activity />
                {caption}
              </p>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </main>
  )
}

export function HistoryCard({
  metric,
  report,
  loading = false,
}: {
  metric: UsageMetric
  report: UsageReport
  loading?: boolean
}) {
  const [lines, setLines] = useState(metric === "cost")
  const { total, rows, previous, totals, labels, limitedHistory } = report
  const cost = metric === "cost"
  const change =
    previous && total !== null ? (total / previous - 1) * 100 : null
  const charted = rows.reduce((a, r) => a + (r.value ?? 0), 0)
  const display = formatUsage(metric, total)
  const quiet = loading
    ? "Reading usage…"
    : limitedHistory && total
      ? "No daily breakdown available"
      : cost && report.partialCost && total === null
        ? "No prices for this period"
        : cost && total === 0 && report.providers.some((p) => p.tokens > 0)
          ? report.partialCost
            ? "Known costs total $0.00"
            : "Estimated API cost is $0.00"
          : "No recorded usage in this period"
  return (
    <section
      className="usage-overview"
      aria-label={cost ? "Cost over time" : "Tokens over time"}
      aria-busy={loading}
    >
      <div className="usage-top">
        <div>
          <span>
            {cost
              ? report.partialCost && total !== null
                ? "Estimated API cost · partial"
                : "Estimated API cost"
              : "Total tokens"}
          </span>
          <div className="usage-total">
            <strong title={display}>
              {loading
                ? "…"
                : display.length > 14 && total !== null
                  ? (cost ? "$" : "") + formatCompact(total)
                  : display}
            </strong>
            {change !== null && change !== 0 && (
              <span
                className="usage-trend"
                title={"Compared with the preceding " + rows.length + " days"}
              >
                {change > 0 ? (
                  <ArrowUpRight aria-label="Increase" />
                ) : (
                  <ArrowDownRight aria-label="Decrease" />
                )}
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
        {dayLabel(rows[0]!.date)} – {dayLabel(rows.at(-1)!.date)}
        {total !== null && !(cost && report.partialCost) && !limitedHistory && (
          <>
            <span>·</span>
            {formatUsage(metric, charted / rows.length, cost)} per day
          </>
        )}
        {limitedHistory && <span>· Recorded days only</span>}
      </div>
      <div className="usage-plot">
        <TrendChart
          key={rows.length}
          rows={rows}
          lines={lines && charted > 0}
          labels={labels}
          metric={metric}
        />
        {!charted && (
          <div role="status" className="usage-quiet">
            {quiet}
          </div>
        )}
      </div>
      <div
        className="usage-components"
        style={{
          gridTemplateColumns: "repeat(" + labels.length + ", minmax(0, 1fr))",
        }}
      >
        {labels.map((label, i) => {
          const formatted = formatUsage(
            metric,
            total === null ? null : totals[i]!,
            cost
          )
          return (
            <div key={label}>
              <span>
                <i data-series={i} />
                {label}
              </span>
              <b title={formatted}>
                {formatted.length > 11
                  ? (cost ? "$" : "") + formatCompact(totals[i]!)
                  : formatted}
              </b>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function UsageDial({
  percent,
  label,
  caption = "Used",
  children,
}: {
  percent: number | null
  label: string
  caption?: string
  children?: ReactNode
}) {
  const filled = Math.max(0, Math.min(100, percent ?? 0))
  const value = Number(filled.toFixed(1))
  return (
    <div
      className="budget-dial"
      role={percent === null ? undefined : "meter"}
      aria-label={percent === null ? undefined : label}
      aria-valuenow={percent === null ? undefined : value}
      aria-valuemax={percent === null ? undefined : 100}
      aria-valuemin={percent === null ? undefined : 0}
      aria-valuetext={
        percent === null
          ? undefined
          : percent.toFixed(1) + "% " + caption.toLowerCase()
      }
    >
      <svg viewBox="0 0 240 126" aria-hidden="true">
        {Array.from({ length: 64 }, (_, i) => (
          <path
            key={i}
            d="M12 120 H28"
            transform={"rotate(" + (180 * i) / 63 + " 120 120)"}
            stroke={
              i < Math.round(filled * 0.64) ? "currentColor" : "var(--ui-line)"
            }
            strokeWidth={3.1}
            strokeLinecap="round"
          />
        ))}
      </svg>
      <div>
        {children ?? (
          <>
            <strong>
              {percent === null
                ? "—"
                : percent > 999
                  ? "999+"
                  : percent.toFixed(1)}
              {percent !== null && <small>%</small>}
            </strong>
            <span>{caption}</span>
          </>
        )}
      </div>
    </div>
  )
}

function BreakdownRow({
  line,
  index,
  metric,
  total,
  mode,
}: {
  line: UsageLine
  index: number
  metric: UsageMetric
  total: number | null
  mode: "days" | "sessions" | "requests"
}) {
  const [open, setOpen] = useState(false)
  const share = total && line[metric] !== null ? line[metric] / total : 0
  const icon = usageProviderIcon(line.provider)
  const incoming = line.breakdown && splitValues(line.breakdown)
  const charges = line.charges && splitValues(line.charges)
  // An older host can provide lifetime model totals without dated entries.
  const days = line.tokens && !line.days ? undefined : line.days
  const count = mode === "days" ? days : line[mode]
  const cost = metric === "cost"
  return (
    <div className="usage-breakdown-row">
      <button
        type="button"
        className="usage-columns"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>
          {icon && <ProviderIcon provider={icon} className="size-4 shrink-0" />}
          <span className="truncate" title={line.name}>
            {line.name}
          </span>
        </span>
        <span className="usage-share">
          <span>
            <i
              data-series={index % 3}
              style={{ width: Math.min(100, share * 100) + "%" }}
            />
          </span>
          {line[metric] === null ? "—" : formatShare(share)}
        </span>
        <span>{count?.toLocaleString("en-US") ?? "—"}</span>
        <span data-main={!cost} title={formatUsage("tokens", line.tokens)}>
          {line.tokens >= 1e8
            ? formatCompact(line.tokens)
            : formatUsage("tokens", line.tokens)}
        </span>
        <span data-main={cost} title={formatUsage("cost", line.cost, true)}>
          {line.cost !== null && line.cost >= 1e5
            ? "$" + formatCompact(line.cost)
            : formatUsage("cost", line.cost, true)}
        </span>
        {open ? <ChevronDown /> : <ChevronRight />}
      </button>
      {open && (
        <>
          <div className="usage-details">
            {incoming ? (
              splitLabels.map((label, i) => (
                <div key={label}>
                  <span>{label} tokens</span>
                  <strong>{formatUsage("tokens", incoming[i]!)}</strong>
                  {charges && (
                    <small>
                      {formatUsage("cost", charges[i]!, true)}
                      {line.rates && " at $" + line.rates[i] + "/M"}
                    </small>
                  )}
                </div>
              ))
            ) : (
              <>
                <div>
                  <span>Active days</span>
                  <strong>{days ?? "—"}</strong>
                </div>
                <div>
                  <span>Total tokens</span>
                  <strong>{formatUsage("tokens", line.tokens)}</strong>
                </div>
                <div>
                  <span>API cost</span>
                  <strong>{formatUsage("cost", line.cost, true)}</strong>
                </div>
              </>
            )}
          </div>
          {incoming && incoming.reduce((a, b) => a + b, 0) !== line.tokens ? (
            <p className="usage-row-note">
              The retained token split differs from the recorded total.
            </p>
          ) : (
            line.partialCost && (
              <p className="usage-row-note">
                Some recorded tokens have no price.
              </p>
            )
          )}
        </>
      )}
    </div>
  )
}

export function Breakdown({
  metric,
  report,
}: {
  metric: UsageMetric
  report: UsageReport
}) {
  const [by, setBy] = useState("model")
  const models = report.models.length > 0
  const current = models ? by : "provider"
  const rows = current === "model" ? report.models : report.providers
  const mode =
    rows[0]?.requests !== undefined
      ? "requests"
      : current === "model"
        ? "days"
        : "sessions"
  const value = rows.reduce((a, r) => a + (r[metric] ?? 0), 0)
  return (
    <section className="usage-breakdown">
      <div className="usage-section-title">
        <h2>{metric === "cost" ? "Cost breakdown" : "Token breakdown"}</h2>
        <Tabs value={current} onValueChange={setBy}>
          <TabsList aria-label="Group usage">
            <TabsTrigger value="model" disabled={!models}>
              Models
            </TabsTrigger>
            <TabsTrigger value="provider">Providers</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="usage-list">
        <div className="usage-columns">
          <span>{current === "model" ? "Model" : "Provider"}</span>
          <span>{metric === "cost" ? "Cost share" : "Token share"}</span>
          <span>
            {mode === "days"
              ? "Active days"
              : mode === "sessions"
                ? "Sessions"
                : "Requests"}
          </span>
          <span>Tokens</span>
          <span>API cost</span>
          <span />
        </div>
        {rows.map((row, i) => (
          <BreakdownRow
            line={row}
            mode={mode}
            key={current + row.key}
            metric={metric}
            total={report.total}
            index={i}
          />
        ))}
        {!rows.length && (
          <p className="usage-empty">No provider history available</p>
        )}
        {models &&
          current === "model" &&
          report.total !== null &&
          Math.abs(report.total - value) > 0.00001 && (
            <p className="usage-row-note">
              Only entries with a recorded model are listed.
            </p>
          )}
      </div>
    </section>
  )
}
