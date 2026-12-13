import { useId, useState } from "react"
import type { UsageMetric } from "@/lib/usage-overview"
import {
  categories,
  dayLabel,
  labels,
  models,
  sum,
  valueOfMetric,
  type Day,
} from "./metering"

function groupDays(rows: Day[]) {
  const size = rows.length > 30 ? Math.ceil(rows.length / 30) : 1
  const result = []
  for (let i = 0; i < rows.length; i += size) {
    const group = rows.slice(i, i + size)
    const start = dayLabel(group[0]!.date)
    const end = dayLabel(group.at(-1)!.date)
    result.push({
      date: start,
      title: size === 1 ? start : start + " – " + end,
      total: sum(group.map((d) => d.total)),
      models: models.map((_, m) => sum(group.map((d) => d.models[m]!))),
    })
  }
  return result
}

export function TrendChart({
  rows,
  metric,
  lines,
}: {
  rows: Day[]
  metric: UsageMetric
  lines: boolean
}) {
  const [active, inspect] = useState<number | null>(null)
  const gradient = useId()
  const series = groupDays(rows)
  const high = Math.max(...series.map((d) => d.total[metric]))
  const unit = Math.pow(10, Math.floor(Math.log10(high / 4))) / 4
  const ceiling = Math.ceil(high / 4 / unit) * unit * 4
  const ratio = (n: number) => (n + 0.5) / series.length
  const x = (n: number) => ratio(n) * 720
  const y = (n: number) => 180 - (series[n]!.total[metric] / ceiling) * 180
  const path = series
    .map((_, i) => {
      if (!i) return "M" + x(0) + " " + y(0)
      const mid = (x(i) + x(i - 1)) / 2
      return (
        "C" +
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
      )
    })
    .join(" ")
  const parts = (n: number) =>
    categories.map((key) =>
      metric === "tokens"
        ? series[n]!.total[key]
        : series[n]!.models.reduce(
            (acc, m, i) => acc + m[key] * models[i]![key],
            0
          )
    )
  const show = (v: number) => valueOfMetric(metric, v, metric === "cost")
  const selected = active ?? series.length - 1
  const hovered = series[selected]!
  return (
    <div className="trend-chart">
      <div className="trend-grid">
        {[4, 3, 2, 1, 0].map((n) => (
          <div key={n}>
            <span>
              {n === 0 ? "0" : valueOfMetric(metric, (ceiling * n) / 4, true)}
            </span>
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
        aria-valuetext={hovered.title + ", " + show(hovered.total[metric])}
        onFocus={() => inspect(selected)}
        onBlur={() => inspect(null)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && active !== null) {
            e.preventDefault()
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
            <path
              d={path + " V180 H" + x(0) + "Z"}
              fill={"url(#" + gradient + ")"}
            />
            <path
              d={path}
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        )}
        {series.map((d, i) => (
          <div
            key={d.title}
            className="trend-slot"
            data-muted={active !== null && i !== active}
            onPointerDown={() => inspect(i)}
          >
            {lines ? (
              i === selected && (
                <span
                  className="trend-dot"
                  style={{ bottom: (d.total[metric] / ceiling) * 100 + "%" }}
                />
              )
            ) : (
              <div
                className="trend-bar"
                style={{ height: (d.total[metric] / ceiling) * 100 + "%" }}
              >
                {parts(i).map((part, k) => (
                  <i key={k} data-series={k} style={{ flex: part }} />
                ))}
              </div>
            )}
          </div>
        ))}
        {active !== null && (
          <div
            className="trend-tooltip"
            style={{
              left: "clamp(5.2rem," + ratio(active) * 100 + "%,100% - 5.2rem)",
            }}
          >
            <strong>
              {hovered.title}
              <span>{show(hovered.total[metric])}</span>
            </strong>
            {parts(active).map((amount, i) => (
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
        {Array.from({ length: 5 }, (_, i) => (
          <span key={i}>
            {i === 4
              ? dayLabel(rows.at(-1)!.date)
              : series[Math.round(((series.length - 1) * i) / 4)]!.date}
          </span>
        ))}
      </div>
    </div>
  )
}
