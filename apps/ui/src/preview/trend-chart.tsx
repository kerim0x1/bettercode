import { useId, useState } from "react"
import { formatCompact, type UsageMetric } from "@/lib/usage-overview"
import type { UsagePlotDay } from "@/lib/usage-report"

const calendar = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
})
export const dayLabel = (date: string) => calendar.format(new Date(date))

export function daySpan(start: string, end: string) {
  if (start === end) return dayLabel(start)
  const acrossYears = start.slice(0, 4) !== end.slice(0, 4)
  const label = (day: string) =>
    dayLabel(day) + (acrossYears ? ", " + day.slice(0, 4) : "")
  return label(start) + " – " + label(end)
}

export function formatUsage(
  metric: UsageMetric,
  value: number | null,
  detailed = false
) {
  if (value === null) return "—"
  if (metric === "tokens") return Math.round(value).toLocaleString("en-US")
  if (value > 0 && value < 0.001) return "<$0.001"
  const digits = detailed || (value > 0 && value < 0.01) ? 3 : 2
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

function groupDays(rows: UsagePlotDay[]) {
  const size = Math.max(1, Math.ceil(rows.length / 30))
  const result = []
  for (let i = 0; i < rows.length; i += size) {
    const group = rows.slice(i, i + size)
    const start = group[0]!.date
    const end = group.at(-1)!.date
    const priced = group.some(
      (r) => r.priced || (r.value !== null && r.value > 0)
    )
    const missing = group.some((r) => r.value === null || r.missing)
    result.push({
      date: dayLabel(start),
      title: daySpan(start, end),
      value:
        missing && !priced
          ? null
          : group.reduce((sum, row) => sum + (row.value ?? 0), 0),
      parts: group[0]!.parts.map((_, k) =>
        group.reduce((sum, row) => sum + row.parts[k]!, 0)
      ),
      missing,
    })
  }
  return result
}

export function TrendChart({
  rows,
  labels,
  metric,
  lines,
}: {
  rows: UsagePlotDay[]
  labels: string[]
  metric: UsageMetric
  lines: boolean
}) {
  const [active, inspect] = useState<number | null>(null)
  const gradient = useId()
  const series = groupDays(rows)
  if (!series.length) return null
  const high =
    Math.max(...series.map((d) => d.value ?? 0)) ||
    (metric === "cost" ? 1 : 100)
  const unit = Math.pow(10, Math.floor(Math.log10(high / 4))) / 4
  const ceiling = Math.ceil(high / 4 / unit) * unit * 4
  const ratio = (n: number) => (n + 0.5) / series.length
  const x = (n: number) => ratio(n) * 720
  const y = (n: number) => 180 - ((series[n]!.value ?? 0) / ceiling) * 180
  // Leave actual gaps for days missing a rate. Connecting them to zero
  // would turn unavailable price information into a free day.
  const paths: { start: number; end: number; d: string }[] = []
  series.forEach((point, i) => {
    if (point.value === null) return
    const last = paths.at(-1)
    if (!last || last.end !== i - 1) {
      paths.push({ start: i, end: i, d: "M" + x(i) + " " + y(i) })
    } else {
      const mid = (x(i) + x(i - 1)) / 2
      last.d +=
        " C" +
        mid +
        " " +
        y(i - 1) +
        " " +
        mid +
        " " +
        y(i) +
        " " +
        x(i) +
        " " +
        y(i)
      last.end = i
    }
  })
  const show = (v: number | null) => formatUsage(metric, v, true)
  const axis = (value: number) =>
    metric === "cost" && value < 1000
      ? "$" + Number(value.toPrecision(3))
      : (metric === "cost" ? "$" : "") + formatCompact(value).toLowerCase()
  const selected = Math.min(active ?? series.length - 1, series.length - 1)
  const hovered = series[selected]!
  const tickCount = Math.min(5, series.length)
  return (
    <div className="trend-chart">
      <div className="trend-grid">
        {[4, 3, 2, 1, 0].map((n) => (
          <div key={n}>
            <span>{n === 0 ? "0" : axis((ceiling * n) / 4)}</span>
          </div>
        ))}
      </div>
      <div
        className="trend-plot"
        role="slider"
        aria-label={metric === "cost" ? "API cost history" : "Token history"}
        tabIndex={0}
        aria-valuemin={1}
        aria-valuemax={series.length}
        aria-valuenow={selected + 1}
        aria-valuetext={
          hovered.title +
          ", " +
          show(hovered.value) +
          (hovered.missing ? ", Missing price data" : "")
        }
        onFocus={() => inspect(selected)}
        onBlur={() => inspect(null)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && active !== null) {
            e.preventDefault()
            e.stopPropagation()
            inspect(null)
            return
          }
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key))
            return
          e.preventDefault()
          inspect(
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? series.length - 1
                : Math.max(
                    0,
                    Math.min(
                      series.length - 1,
                      selected + (e.key === "ArrowLeft" ? -1 : 1)
                    )
                  )
          )
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== "touch") inspect(null)
        }}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          inspect(
            Math.max(
              0,
              Math.min(
                series.length - 1,
                Math.floor(((e.clientX - rect.x) * series.length) / rect.width)
              )
            )
          )
        }}
      >
        {lines && (
          <svg
            viewBox="0 0 720 180"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".27" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
              </linearGradient>
            </defs>
            {paths.map((path) => (
              <g key={path.start}>
                <path
                  d={path.d + " V180 H" + x(path.start) + "Z"}
                  fill={"url(#" + gradient + ")"}
                />
                <path
                  d={path.d}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            ))}
          </svg>
        )}
        {series.map((d, i) => (
          <div
            key={d.title + "-" + i}
            className="trend-slot"
            data-muted={active !== null && i !== active}
            onPointerDown={() => inspect(i)}
          >
            {lines ? (
              d.value !== null &&
              (i === selected ||
                (!series[i - 1]?.value &&
                  !series[i + 1]?.value &&
                  d.value > 0)) && (
                <span
                  className="trend-dot"
                  style={{ bottom: ((d.value ?? 0) / ceiling) * 100 + "%" }}
                />
              )
            ) : (
              <div
                className="trend-bar"
                style={{ height: ((d.value ?? 0) / ceiling) * 100 + "%" }}
              >
                {d.parts.map(
                  (part, k) =>
                    part > 0 && (
                      <i key={k} data-series={k} style={{ flex: part }} />
                    )
                )}
              </div>
            )}
          </div>
        ))}
        {active !== null && (
          <div
            className="trend-tooltip"
            style={{
              left: `clamp(var(--tooltip-half), ${ratio(selected) * 100}%, 100% - var(--tooltip-half))`,
            }}
          >
            <strong>
              {hovered.title}
              <span>{show(hovered.value)}</span>
            </strong>
            {hovered.missing && <span>Missing price data</span>}
            {hovered.value !== null &&
              hovered.parts.map((amount, i) => (
                <span key={i}>
                  <i data-series={i} />
                  {labels[i]}
                  <b>{show(amount)}</b>
                </span>
              ))}
          </div>
        )}
      </div>
      <div className="trend-axis">
        {Array.from({ length: tickCount }, (_, i) => (
          <span key={i}>
            {i === tickCount - 1
              ? dayLabel(rows.at(-1)!.date)
              : series[Math.round(((series.length - 1) * i) / (tickCount - 1))]!
                  .date}
          </span>
        ))}
      </div>
    </div>
  )
}
