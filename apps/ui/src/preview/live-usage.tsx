import { useEffect, useMemo } from "react"
import { ArrowUpRight, Coins, ChevronRight } from "lucide-react"
import { useUsageStore } from "@/lib/usage-store"
import { isRemoteRuntime } from "@/services/backend/runtime"
import {
  dayRows,
  rangeDays,
  formatMoney,
  formatCompact,
} from "@/lib/usage-overview"
import { openLiveUsage } from "./live-navigation"

// Provider reports are shared with Usage. A missing price is unknown,
// including on hosts that report only token counts.
export function useUsageSummary(poll = false) {
  const { reports, loading, error, load, loadedAt } = useUsageStore()
  useEffect(() => {
    if (isRemoteRuntime()) return
    void load()
    if (!poll) return
    const refresh = () => {
      if (document.visibilityState === "visible") void load()
    }
    const timer = window.setInterval(refresh, 60000)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [load, poll])
  return useMemo(() => {
    const dates = rangeDays(reports, 30, Date.now())
    const days = dayRows(reports, dates, "tokens")
    const tokens = days.reduce((n, row) => n + row.tokens, 0)
    const cost = days.reduce<number | null>(
      (n, row) => (row.cost == null ? n : (n ?? 0) + row.cost),
      null
    )
    const byDate = new Map(days.map((row) => [row.date, row.tokens]))
    const bars = dates.slice(-17).map((date) => byDate.get(date) ?? 0)
    const status =
      isRemoteRuntime() && !reports.length
        ? "Desktop only"
        : error && !reports.length
          ? "Unavailable"
          : loading && !reports.length
            ? "Loading…"
            : "No data"
    return {
      days,
      bars,
      tokens,
      cost,
      partialCost: days.some((day) => day.partialCost),
      status,
      loadedAt,
    }
  }, [reports, loading, error, loadedAt])
}

export function LiveQuota() {
  const { days, bars, tokens, cost, partialCost, status } =
    useUsageSummary(true)
  const max = Math.max(1, ...bars)
  return (
    <div className="quota-links">
      <button
        className="sample-quota"
        type="button"
        onClick={() => openLiveUsage("tokens")}
        title="Token usage over the last 30 days"
      >
        <span>
          Token usage <ArrowUpRight />
        </span>
        <strong>
          {days.length ? (
            <>
              {formatCompact(tokens)} <small> / 30d</small>
            </>
          ) : (
            status
          )}
        </strong>
        <span className="mini-chart" aria-hidden="true">
          {bars.map((v, i) => (
            <i
              key={i}
              style={{ height: (v / max) * 100 + "%", opacity: v ? 1 : 0.14 }}
            />
          ))}
        </span>
      </button>
      <button
        className="quota-cost"
        type="button"
        title={
          partialCost && cost !== null
            ? "Partial estimate. Some usage has no recorded price."
            : "Estimated cost over the last 30 days"
        }
        onClick={() => openLiveUsage("cost")}
      >
        <Coins /> API costs{" "}
        <strong>
          {cost === null ? "—" : (partialCost ? "≥ " : "") + formatMoney(cost)}
        </strong>
        <ChevronRight />
      </button>
    </div>
  )
}
