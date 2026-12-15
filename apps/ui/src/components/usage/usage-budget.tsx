import { useId, useState } from "react"
import { ChevronRight, CircleAlert, PencilLine, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover"
import type { UsageMetric } from "@/lib/usage-overview"
import type { pricingCoverage, usagePeriod } from "@/lib/usage-report"
import { formatUsage } from "@/preview/trend-chart"
import { UsageDial } from "./usage-dashboard"

function readBudget(key: string) {
  try {
    const n = Number(localStorage.getItem(key))
    return n > 0 && Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

function PriceGaps({
  days,
}: {
  days: ReturnType<typeof pricingCoverage>["missingDays"]
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          className="justify-start px-0 text-muted-foreground"
        >
          <CircleAlert className="text-[var(--sample-amber)]" />
          {days.length} {days.length === 1 ? "day" : "days"} with missing data
          <ChevronRight className="ml-auto" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="preview-menu w-80 max-w-[calc(100vw-1.5rem)]"
        collisionPadding={12}
        aria-label="Missing price data"
      >
        <div className="p-2 text-xs">
          <h3 className="font-medium">Missing price data</h3>
          <p className="mt-1 text-muted-foreground">
            Totals include only costs we can calculate.
          </p>
        </div>
        <ul
          className="max-h-64 divide-y divide-border overflow-y-auto px-2 text-xs"
          tabIndex={0}
          aria-label="Days with missing data"
        >
          {days.map(({ date, priceGaps }) => (
            <li className="grid gap-1 py-2" key={date}>
              <time className="font-medium tabular-nums" dateTime={date}>
                {date}
              </time>
              {priceGaps?.map((gap, i) => (
                <span key={i} className="break-words text-muted-foreground">
                  {gap}
                </span>
              ))}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

/** Personal targets do not change a provider's plan or enforce spend. */
export function UsageBudget({
  metric,
  scope,
  scopeLabel,
  period,
  coverage,
  onLimits,
}: {
  metric: UsageMetric
  scope: string
  scopeLabel: string
  period: ReturnType<typeof usagePeriod>
  coverage: ReturnType<typeof pricingCoverage> & { days: number | null }
  onLimits: () => void
}) {
  const key = "betterc0de.usage.budget." + scope + "." + metric
  const cost = metric === "cost"
  const [cap, setCap] = useState(() => readBudget(key))
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const input = useId()
  const { activeDays } = period
  // Only saved budgets are tied to the rolling 30-day window.
  const { usageDays, pricedDays, missingDays } =
    cap === null ? coverage : period
  const { value, lastWeek } = period[metric]
  const partial = cost && period.cost.partial
  const left = !partial && cap !== null && value !== null ? cap - value : null
  const over = cap !== null && value !== null && value > cap
  const priced = usageDays ? pricedDays + " of " + usageDays : "—"
  const save = (next: number | null) => {
    try {
      if (next === null) localStorage.removeItem(key)
      else localStorage.setItem(key, String(next))
      setCap(next)
      setOpen(false)
    } catch {
      setFailed(true)
    }
  }
  const name = cost ? "API budget" : "Token budget"
  const display = (amount: number | null) => formatUsage(metric, amount)
  const percent =
    cap !== null
      ? value === null
        ? null
        : (value * 100) / cap
      : cost
        ? usageDays
          ? (pricedDays * 100) / usageDays
          : null
        : activeDays
          ? (activeDays * 100) / 30
          : null
  const caption =
    cap !== null
      ? partial
        ? "Priced usage"
        : "Used"
      : cost
        ? "Fully priced days"
        : "Days active"
  return (
    <section className="usage-budget" data-cost={cost} data-over={over}>
      <div className="usage-budget-title">
        {cap ? name : cost ? "Pricing coverage" : "Activity"}
        <Popover
          open={open}
          onOpenChange={(v) => {
            setOpen(v)
            setFailed(false)
          }}
        >
          <PopoverTrigger asChild>
            <Button variant="ghost" size="xs" className="usage-edit-budget">
              {cap ? <PencilLine /> : <Plus />}
              {cap ? "Edit budget" : "Set budget"}
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="preview-menu w-72"
            collisionPadding={12}
          >
            <form
              className="flex flex-col gap-3 p-2 text-xs"
              onSubmit={(event) => {
                event.preventDefault()
                const next = Number(
                  new FormData(event.currentTarget).get("budget")
                )
                if (next > 0 && Number.isFinite(next)) save(next)
              }}
            >
              <div>
                <h3 className="font-medium text-foreground">
                  {name} · {scopeLabel}
                </h3>
                <p className="mt-1.5 leading-relaxed text-muted-foreground">
                  Track a rolling 30-day target on this device. This does not
                  change your provider limits.
                </p>
              </div>
              <div className="grid gap-1.5">
                <label htmlFor={input}>
                  {cost ? "Budget in USD" : "Token budget"}
                </label>
                <Input
                  id={input}
                  name="budget"
                  type="number"
                  step={cost ? "0.01" : 1}
                  min={cost ? "0.01" : 1}
                  max={Number.MAX_SAFE_INTEGER}
                  defaultValue={cap ?? ""}
                  required
                />
              </div>
              {failed && (
                <p role="alert" className="text-destructive">
                  Could not save this budget on this device.
                </p>
              )}
              <div className="flex justify-end gap-1">
                {cap !== null && (
                  <Button
                    type="button"
                    className="mr-auto"
                    variant="ghost"
                    size="sm"
                    onClick={() => save(null)}
                  >
                    Remove
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setOpen(false)}
                >
                  Cancel
                </Button>
                <Button size="sm" type="submit">
                  Save
                </Button>
              </div>
            </form>
          </PopoverContent>
        </Popover>
      </div>
      <UsageDial
        percent={percent}
        label={cap ? name : caption}
        caption={caption}
      />
      <div className="budget-details">
        {cap !== null ? (
          <>
            <div>
              30-day budget <b>{display(cap)}</b>
            </div>
            {partial ? (
              <>
                <div>
                  Known cost <b>{display(value)}</b>
                </div>
                <div>
                  Fully priced days <b>{priced}</b>
                </div>
              </>
            ) : (
              <>
                <div>
                  {over ? "Over budget" : "Remaining"}{" "}
                  <b>{display(left === null ? null : Math.abs(left))}</b>
                </div>
                <div>
                  7-day average{" "}
                  <b>
                    {lastWeek === null ? "—" : display(lastWeek / 7) + "/day"}
                  </b>
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <div>
              {cost
                ? coverage.days === null
                  ? "All time"
                  : `Last ${coverage.days} days`
                : "Active days"}{" "}
              <b>{cost ? priced : activeDays ? activeDays + " of 30" : "—"}</b>
            </div>
            <div>
              {partial
                ? "30 days · known"
                : cost
                  ? "30-day cost"
                  : "Last 30 days"}{" "}
              <b>{display(value)}</b>
            </div>
            <div>
              {cost && period.cost.lastWeekPartial
                ? "7 days · known"
                : cost
                  ? "7-day cost"
                  : "Last 7 days"}{" "}
              <b>{display(lastWeek)}</b>
            </div>
          </>
        )}
        {cost && missingDays.length > 0 && <PriceGaps days={missingDays} />}
      </div>
      <button type="button" onClick={onLimits}>
        View limits <ChevronRight />
      </button>
    </section>
  )
}
