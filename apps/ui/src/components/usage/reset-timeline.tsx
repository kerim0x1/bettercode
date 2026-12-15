import type { CSSProperties } from "react"
import { ArrowRightIcon, CalendarClockIcon } from "lucide-react"
import { ProviderIcon } from "@/components/provider-icon"
import {
  describeCountdown,
  formatCountdown,
  resetTimelineScale,
  type LimitTone,
} from "@/lib/limits"
import { cn } from "@/lib/utils"
import type { UsageProviderId } from "@/services/backend/coreApi"
import {
  CARD,
  DETAIL_ICON,
  ENTER,
  USAGE_PROVIDER_COLOR,
  USAGE_PROVIDER_LABEL,
  usageProviderIcon,
} from "./usage-surface"
import "./reset-timeline.css"

interface UpcomingReset {
  provider: UsageProviderId
  limit: { id: string; label: string }
  resetAt: number
  tone: LimitTone
}

const date = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
})
const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
})
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" })

function resetColor({ provider, tone }: UpcomingReset) {
  if (tone === "low") return "var(--warning)"
  if (tone === "critical") return "var(--destructive)"
  if (provider === "claude")
    return `var(--sample-amber, ${USAGE_PROVIDER_COLOR.claude})`
  if (provider === "codex")
    return `var(--demo-grape, ${USAGE_PROVIDER_COLOR.codex})`
  return USAGE_PROVIDER_COLOR[provider]
}

/** Keep simultaneous resets on distinct tracks, all measured from the same instant. */
export function ResetTimelineCard({
  windows,
  now,
  style,
}: {
  windows: readonly UpcomingReset[]
  now: number
  style: CSSProperties
}) {
  const items = [...windows].sort((a, b) => a.resetAt - b.resetAt)
  const last = items.at(-1)
  if (!last) return null
  const scale = resetTimelineScale(now, last.resetAt)
  return (
    <section
      aria-label="Resets ahead"
      style={style}
      className={cn(ENTER, CARD, "usage-resets")}
    >
      <div className="reset-heading">
        <h2 className="flex items-center gap-2 text-[13px] font-semibold">
          <CalendarClockIcon
            aria-hidden="true"
            className={DETAIL_ICON}
            strokeWidth={1.5}
          />
          Resets ahead
          <span aria-hidden="true" className="reset-count">
            {items.length}
          </span>
        </h2>
        <span>{scale.label}</span>
      </div>
      <div className="reset-plot">
        <ol>
          {items.map((item) => {
            const { provider, limit, resetAt } = item
            const icon = usageProviderIcon(provider)
            const remaining = resetAt - now
            return (
              <li
                key={`${provider}:${limit.id}`}
                className="reset-entry"
                style={{ "--reset-color": resetColor(item) } as CSSProperties}
              >
                <div className="reset-name">
                  <span className="reset-logo" aria-hidden="true">
                    {icon && (
                      <ProviderIcon provider={icon} className="size-4" />
                    )}
                  </span>
                  <div>
                    <strong>{USAGE_PROVIDER_LABEL[provider]}</strong>
                    <span>{limit.label}</span>
                  </div>
                </div>
                <div className="reset-track" aria-hidden="true">
                  <div
                    className="reset-duration"
                    style={{
                      width: `${Math.min(1, remaining / scale.span) * 100}%`,
                    }}
                  >
                    {remaining > scale.span ? (
                      <ArrowRightIcon className="reset-beyond" size={15} />
                    ) : (
                      <span className="reset-point" />
                    )}
                  </div>
                </div>
                <div className="reset-when">
                  <strong aria-hidden="true">
                    {formatCountdown(remaining)}
                  </strong>
                  <span className="sr-only">
                    Resets in {describeCountdown(remaining)},{" "}
                  </span>
                  <time dateTime={new Date(resetAt).toISOString()}>
                    {date.format(resetAt)}
                    <span className="reset-separator"> · </span>
                    <span className="inline-block">
                      {clock.format(resetAt)}
                    </span>
                  </time>
                </div>
              </li>
            )
          })}
        </ol>
        <div className="reset-scale" aria-hidden="true">
          <div>
            <span>Now</span>
            {scale.ticks.map((at) => {
              const position = (at - now) / scale.span
              // Reserve enough room for "Now" if a boundary is imminent.
              if (position < (scale.hourly ? 0.13 : 0.05)) return null
              return (
                <span
                  key={at}
                  data-near-start={position < 0.1 || undefined}
                  style={{ left: `${position * 100}%` }}
                >
                  {scale.hourly && new Date(at).getHours() !== 0
                    ? clock.format(at)
                    : weekday.format(at)}
                </span>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}
