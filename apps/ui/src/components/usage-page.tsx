import { useEffect, useState } from "react"
import {
  DownloadIcon,
  ArrowLeftIcon,
  CoinsIcon,
  GaugeIcon,
  LayersIcon,
  RefreshCwIcon,
  type LucideIcon,
} from "lucide-react"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { LimitsView } from "@/components/usage/limits-view"
import { UsageOverview } from "@/components/usage/usage-overview"
import { useUsageStore } from "@/lib/usage-store"
import {
  dayRows,
  rangeDays,
  USAGE_RANGES,
  type DayUsageRow,
  type UsageRangeId,
} from "@/lib/usage-overview"
import { cn } from "@/lib/utils"

export type UsageView = "cost" | "tokens" | "limits"

const VIEWS: ReadonlyArray<{ id: UsageView; label: string; icon: LucideIcon }> =
  [
    { id: "cost", label: "Cost", icon: CoinsIcon },
    { id: "tokens", label: "Tokens", icon: LayersIcon },
    { id: "limits", label: "Limits", icon: GaugeIcon },
  ]

export function usageCsv(rows: readonly DayUsageRow[]) {
  // A missing rate must remain distinguishable from a zero-dollar day.
  return [
    "date,tokens,sessions,known_cost_usd",
    ...rows.map(({ date, tokens, sessions, cost }) =>
      [
        date,
        tokens,
        sessions,
        cost == null ? "" : Number(cost.toFixed(10)),
      ].join(",")
    ),
  ].join("\r\n")
}

function downloadUsage(rows: readonly DayUsageRow[], range: UsageRangeId) {
  const blob = new Blob([usageCsv(rows)], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = `betterc0de-usage-${range}.csv`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** How long ago something was read, so a stale page is obvious. */
function formatAge(iso: string): string {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return ""
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000))
  if (seconds < 60) return "just now"
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`
}

/**
 * Usage as a page in the main area: Cost and Tokens show what Claude Code
 * and Codex used, side by side, over a day range; Limits shows their live
 * limit windows. All three read the same `/usage/providers` reports.
 */
export function UsagePage({
  onClose,
  view = "cost",
  onViewChange,
}: {
  onClose: () => void
  view?: UsageView
  onViewChange?: (view: UsageView) => void
}) {
  const { reports, loading, refreshing, error, load } = useUsageStore()
  // The backend answers at once and reads newer reports behind it.
  const busy = loading || refreshing
  const [localView, setLocalView] = useState<UsageView>(view)
  const [range, setRange] = useState<UsageRangeId>("30d")
  const active = onViewChange ? view : localView
  const setView = onViewChange ?? setLocalView

  useEffect(() => {
    void load()
  }, [load])

  const newest = reports.reduce(
    (best, report) => (report.fetchedAt > best ? report.fetchedAt : best),
    ""
  )

  const days = USAGE_RANGES.find((option) => option.id === range)?.days ?? null
  const rows = dayRows(reports, rangeDays(reports, days, Date.now()), "tokens")

  return (
    <main className="usage-page live-usage">
      <header>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label="Back to chat"
        >
          <ArrowLeftIcon />
        </Button>
        <h1>Usage &amp; costs</h1>
        <span role="status">
          {busy
            ? reports.length > 0
              ? "Updating…"
              : "Reading local usage…"
            : newest
              ? `Updated ${formatAge(newest)}`
              : ""}
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void load(true)}
          disabled={busy}
          aria-label="Refresh usage"
        >
          <RefreshCwIcon
            className={cn("size-3.5", busy && "motion-safe:animate-spin")}
            strokeWidth={1.5}
          />
          <span>Refresh</span>
        </Button>
        {active !== "limits" && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadUsage(rows, range)}
            disabled={!rows.length}
            aria-label="Export CSV"
          >
            <DownloadIcon />
            <span>Export CSV</span>
          </Button>
        )}
      </header>
      <div className="usage-scroll">
        <Tabs
          className="usage-shell @container/usage"
          value={active}
          onValueChange={(v) => setView(v as UsageView)}
        >
          <div className="usage-toolbar">
            <TabsList variant="line" aria-label="Usage view">
              {VIEWS.map((item) => (
                <TabsTrigger key={item.id} value={item.id}>
                  <item.icon aria-hidden="true" />
                  {item.label}
                </TabsTrigger>
              ))}
            </TabsList>
            {active !== "limits" && (
              <div
                role="group"
                aria-label="Day range"
                className="usage-display"
              >
                {USAGE_RANGES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={range === item.id}
                    onClick={() => setRange(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-xs text-foreground"
            >
              <span className="min-w-0 flex-1">{error}</span>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => void load(true)}
                disabled={loading}
                className="rounded-md text-[11px]"
              >
                Retry
              </Button>
            </div>
          )}

          <TabsContent value={active}>
            {active === "limits" ? (
              <LimitsView />
            ) : (
              <UsageOverview
                reports={reports}
                loading={loading}
                metric={active}
                range={range}
              />
            )}
          </TabsContent>
        </Tabs>
      </div>
    </main>
  )
}
