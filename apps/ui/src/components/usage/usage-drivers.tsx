import { useMemo, type CSSProperties } from "react"
import {
  ActivityIcon,
  ArrowRightLeftIcon,
  BlocksIcon,
  BookOpenIcon,
  InfoIcon,
  LayersIcon,
  PlugIcon,
  ServerIcon,
  TimerIcon,
  TriangleAlertIcon,
  WorkflowIcon,
} from "lucide-react"
import { ProviderIcon } from "@/components/provider-icon"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { affectUI } from "@/lib/ui-preview"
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
import "./usage-drivers.css"

interface WindowHeading {
  title: string
  meta: string[]
}

interface Driver {
  text: string
  shares: (string | undefined)[]
}

interface Detail {
  period: string
  text: string
}

/** The CLI indents observations below each window and writes rankings as lists. */
function readDrivers(notes: readonly string[]) {
  const periods: WindowHeading[] = []
  const drivers: Driver[] = []
  const details: Detail[] = []
  const notesAbove: string[] = []
  const warnings: string[] = []
  for (const line of notes) {
    const text = line.trim()
    if (!text || (affectUI && /^(top )?skills?\s*:/i.test(text))) continue
    const period = periods.at(-1)
    if (/^warning:/i.test(text)) {
      warnings.push(text)
    } else if (period && /^\s/.test(line)) {
      const match = /^(\d+(?:\.\d+)?%)\s+(.+)$/.exec(text)
      if (!match) {
        details.push({ period: period.title, text })
        continue
      }
      // Only identical observations are comparable. Two different suggestions
      // can have the same short label, and a missing share is not zero.
      const [, share, observation] = match
      const index = periods.length - 1
      let row = drivers.find(
        (item) => item.text === observation && item.shares[index] === undefined
      )
      if (!row) {
        row = { text: observation, shares: [] }
        drivers.push(row)
      }
      row.shares[index] = share
    } else if (/^Last\b/.test(text)) {
      const [title, ...meta] = text.split(/\s*·\s*/)
      periods.push({ title, meta: meta.filter(Boolean) })
    } else {
      notesAbove.push(text)
    }
  }
  return { periods, drivers, details, notesAbove, warnings }
}

function driverInfo(text: string) {
  if (/switch tasks|run \/clear\b/i.test(text))
    return { title: "Task switching", icon: ArrowRightLeftIcon }
  if (/save workflows/i.test(text))
    return { title: "Large workflows", icon: BlocksIcon }
  if (/context/i.test(text)) return { title: "Large context", icon: LayersIcon }
  if (/subagent/i.test(text))
    return { title: "Subagent activity", icon: WorkflowIcon }
  if (/sessions active|hours/i.test(text))
    return { title: "Long sessions", icon: TimerIcon }
  return { title: text, icon: ActivityIcon }
}

function Guidance({ text }: { text: string }) {
  return text
    .split(/(\/clear\b|\/context\b|claude auth login|claude setup-token)/g)
    .map((part, index) =>
      index % 2 ? (
        <code
          key={index}
          className="rounded bg-foreground/[0.065] px-1 py-0.5 text-[0.72rem] whitespace-nowrap text-foreground"
        >
          {part}
        </code>
      ) : (
        part
      )
    )
}

function DriverRow({
  driver,
  periods,
}: {
  driver: Driver
  periods: WindowHeading[]
}) {
  const { title, icon: Icon } = driverInfo(driver.text)
  return (
    <TableRow>
      <TableHead scope="row">
        <div className="flex items-start gap-2.5">
          <Icon aria-hidden="true" className={cn(DETAIL_ICON, "mt-0.5")} />
          <div className="min-w-0">
            {title}
            {driver.text !== title && (
              <p className="mt-0.5 text-xs leading-relaxed font-normal text-foreground/75">
                <Guidance text={driver.text} />
              </p>
            )}
          </div>
        </div>
      </TableHead>
      {periods.map((period, index) => {
        const share = driver.shares[index]
        return (
          <TableCell key={period.title}>
            <div className="driver-value">
              <span className="driver-period" aria-hidden="true">
                {period.title.replace(/^Last\s+/, "")}
              </span>
              {share ? (
                <>
                  <span className="driver-track" aria-hidden="true">
                    <span style={{ width: share }} />
                  </span>
                  <span className="driver-share">{share}</span>
                </>
              ) : (
                <span className="ml-auto text-foreground/60">
                  <span aria-hidden="true">—</span>
                  <span className="sr-only">Not reported</span>
                </span>
              )}
            </div>
          </TableCell>
        )
      })}
    </TableRow>
  )
}

function DriverDetail({ detail }: { detail: Detail }) {
  const ranked = /^(Top\s+[^:]+):\s*(.+)$/i.exec(detail.text)
  const Icon = !ranked
    ? ActivityIcon
    : /subagents/i.test(ranked[1])
      ? WorkflowIcon
      : /MCP/i.test(ranked[1])
        ? ServerIcon
        : /plugin/i.test(ranked[1])
          ? PlugIcon
          : BookOpenIcon
  return (
    <li className="driver-detail">
      <span className="flex items-center gap-2.5 font-medium">
        <Icon aria-hidden="true" className={DETAIL_ICON} />
        {ranked ? ranked[1] : detail.text}
      </span>
      <span className="driver-detail-period text-xs text-foreground/70">
        {detail.period}
      </span>
      {ranked && (
        <ul className="flex min-w-0 flex-wrap gap-1.5">
          {ranked[2].split(/,\s*/).map((part, index) => {
            const item = /^(.*?)\s+(\d+(?:\.\d+)?%)$/.exec(part)
            return (
              <li
                key={index}
                className="flex max-w-full items-baseline gap-2 rounded-md bg-foreground/[0.055] px-2 py-1 text-xs"
              >
                <span className="min-w-0">{item ? item[1] : part}</span>
                {item && (
                  <span className="shrink-0 text-foreground/75">{item[2]}</span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </li>
  )
}

export function DriversCard({
  provider,
  notes,
  style,
}: {
  provider: UsageProviderId
  notes: readonly string[]
  style: CSSProperties
}) {
  const { periods, drivers, details, notesAbove, warnings } = useMemo(
    () => readDrivers(notes),
    [notes]
  )
  if (!periods.length && !notesAbove.length && !warnings.length) return null
  const heading = `What drives your ${USAGE_PROVIDER_LABEL[provider]} usage`
  const logo = usageProviderIcon(provider)
  return (
    <section
      aria-label={heading}
      style={
        {
          ...style,
          "--driver-color": USAGE_PROVIDER_COLOR[provider],
        } as CSSProperties
      }
      className={cn(ENTER, CARD, "usage-drivers")}
    >
      <div className="driver-heading">
        <h2 className="flex items-center gap-2.5 text-sm font-semibold">
          {logo && (
            <span aria-hidden="true">
              <ProviderIcon
                provider={logo}
                className="size-[1.125rem] shrink-0"
              />
            </span>
          )}
          {heading}
        </h2>
        {notesAbove.map((note) => (
          <p
            key={note}
            className="flex items-start gap-1.5 text-xs leading-relaxed text-foreground/70"
          >
            <InfoIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            {note}
          </p>
        ))}
      </div>
      {periods.length > 0 && (
        <Table
          aria-label="Usage drivers by period"
          className="driver-comparison"
          data-many={periods.length > 3 || undefined}
        >
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className="@max-[42rem]/drivers:sr-only">
                Usage driver
              </TableHead>
              {periods.map(({ title, meta }) => (
                <TableHead scope="col" key={title}>
                  {title}
                  <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs font-normal text-foreground/75">
                    {meta.map((part) => (
                      <span key={part}>
                        {part.replace(/^\d+(?=\s)/, (value) =>
                          Number(value).toLocaleString()
                        )}
                      </span>
                    ))}
                  </div>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {drivers.map((driver, index) => (
              <DriverRow key={index} driver={driver} periods={periods} />
            ))}
          </TableBody>
        </Table>
      )}
      {details.length > 0 && (
        <ul className="driver-details">
          {details.map((detail, index) => (
            <DriverDetail key={index} detail={detail} />
          ))}
        </ul>
      )}
      {warnings.map((warning) => (
        <p
          key={warning}
          className="mt-4 flex items-start gap-2.5 rounded-lg bg-warning/10 px-3 py-2.5 text-xs leading-relaxed"
        >
          <TriangleAlertIcon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-warning"
          />
          <span>
            <Guidance text={warning} />
          </span>
        </p>
      ))}
    </section>
  )
}
