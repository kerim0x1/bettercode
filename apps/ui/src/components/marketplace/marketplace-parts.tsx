/**
 * The Marketplace's building blocks: the card every list uses, the group
 * heading over a grid of cards, the side panel that shows one item, and the
 * small marks for "installed" and notes. One look for skills, MCP servers
 * and plugins, so the sections differ in content and not in chrome.
 */

import { useState, type ReactNode } from "react"
import {
  CheckIcon,
  PuzzleIcon,
  ServerIcon,
  SparklesIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { assetUrl } from "@/lib/asset-url"
import { DARK_SERVICE_ICONS, serviceIconName } from "@/lib/marketplace-view"
import { cn } from "@/lib/utils"

export type MarketplaceKind = "skill" | "mcp" | "plugin"

const KIND_ICON: Record<MarketplaceKind, LucideIcon> = {
  skill: SparklesIcon,
  mcp: ServerIcon,
  plugin: PuzzleIcon,
}

/**
 * A 36px tile with the service's logo when one ships with the app, else
 * the kind's icon. `size="lg"` is the side panel's 44px version.
 */
export function ItemTile({
  kind,
  name,
  icon,
  size = "md",
}: {
  kind: MarketplaceKind
  /** Matched against the bundled service logos when `icon` is not given. */
  name: string
  icon?: string
  size?: "md" | "lg"
}) {
  // The side panel shows one item after another in the same tile.
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const service = serviceIconName(name)
  const src =
    icon ?? (service ? assetUrl(`icons/services/${service}.svg`) : null)
  const Fallback = KIND_ICON[kind]
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg bg-muted/60",
        size === "lg" ? "size-11 rounded-xl" : "size-9"
      )}
    >
      {src && src !== failedSrc ? (
        <img
          src={src}
          alt=""
          className={cn(
            size === "lg" ? "size-6" : "size-[18px]",
            service && DARK_SERVICE_ICONS.has(service) && "dark:invert"
          )}
          onError={() => setFailedSrc(src)}
        />
      ) : (
        <Fallback
          className={cn(
            "text-muted-foreground",
            size === "lg" ? "size-5" : "size-4"
          )}
        />
      )}
    </span>
  )
}

/** Plain "Installed" with a check: a state, so it stays in the text colours. */
export function InstalledMark({ label = "Installed" }: { label?: string }) {
  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-1 px-1 text-xs text-muted-foreground">
      <CheckIcon className="size-3.5" />
      {label}
    </span>
  )
}

/**
 * One item in a grid. The body opens the item in the side panel; the
 * action (Install, a switch, Installed) sits beside it, so the two never
 * nest one button in another.
 */
export function MarketplaceCard({
  tile,
  title,
  badge,
  description,
  meta,
  action,
  selected = false,
  dimmed = false,
  onOpen,
}: {
  tile: ReactNode
  title: string
  /** Shown after the title, e.g. which CLI a plugin belongs to. */
  badge?: ReactNode
  description?: string
  meta?: ReactNode
  action?: ReactNode
  selected?: boolean
  /** Turned off: still listed, at reduced emphasis. */
  dimmed?: boolean
  onOpen: () => void
}) {
  return (
    <div
      data-selected={selected || undefined}
      className={cn(
        "flex items-start gap-3 rounded-xl border p-3 transition-colors duration-150",
        selected
          ? "border-foreground/20 bg-card/70"
          : "border-border/50 bg-card/30 hover:border-border hover:bg-card/60"
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${title}: details`}
        className="flex min-w-0 flex-1 items-start gap-3 rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground/40"
      >
        {tile}
        <span className={cn("min-w-0 flex-1", dimmed && "opacity-60")}>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[13px] font-medium text-foreground">
              {title}
            </span>
            {badge}
          </span>
          {description ? (
            <span className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              {description}
            </span>
          ) : null}
          {meta ? (
            <span className="mt-1 block truncate text-[11px] text-muted-foreground/70">
              {meta}
            </span>
          ) : null}
        </span>
      </button>
      {action ? (
        <div className="flex shrink-0 items-center pt-1.5">{action}</div>
      ) : null}
    </div>
  )
}

/** A titled grid of cards; renders nothing when it has no items. */
export function CardGroup({
  title,
  count,
  hint,
  children,
}: {
  title: string
  count?: number
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="space-y-2.5">
      <div className="flex items-baseline gap-2">
        <h3 className="text-[13px] font-medium text-foreground">{title}</h3>
        {count !== undefined && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {count}
          </span>
        )}
        {hint ? (
          <span className="ml-auto truncate text-xs text-muted-foreground">
            {hint}
          </span>
        ) : null}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2">
        {children}
      </div>
    </section>
  )
}

/** A quiet line for loading, empty and "could not reach" states. */
export function MarketplaceNote({
  icon,
  tone = "muted",
  children,
}: {
  icon?: ReactNode
  tone?: "muted" | "warning"
  children: ReactNode
}) {
  return (
    <p className="flex items-start gap-2 rounded-lg bg-muted/30 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
      {icon ? (
        <span
          className={cn(
            "mt-px shrink-0 [&>svg]:size-3.5",
            tone === "warning" && "text-warning"
          )}
        >
          {icon}
        </span>
      ) : null}
      <span className="min-w-0">{children}</span>
    </p>
  )
}

/**
 * The right-hand panel for the selected item: its tile, name and kind,
 * the actions, then whatever the kind has to say.
 */
export function DetailPanel({
  tile,
  title,
  subtitle,
  actions,
  onClose,
  children,
}: {
  tile: ReactNode
  title: string
  subtitle?: ReactNode
  actions?: ReactNode
  onClose: () => void
  children?: ReactNode
}) {
  return (
    <aside
      aria-label={title}
      className="flex w-[340px] shrink-0 flex-col border-l border-border/50"
    >
      <div className="flex items-start gap-3 px-5 pt-5">
        {tile}
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] font-semibold text-foreground">
            {title}
          </h3>
          {subtitle ? (
            <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              {subtitle}
            </div>
          ) : null}
        </div>
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={onClose}
          aria-label="Close details"
          title="Close details"
          className="-mt-0.5 -mr-1.5 text-muted-foreground"
        >
          <XIcon />
        </Button>
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2 px-5 pt-4">
          {actions}
        </div>
      ) : null}
      <div className="mt-4 min-h-0 flex-1 space-y-5 overflow-y-auto border-t border-border/40 px-5 py-4">
        {children}
      </div>
    </aside>
  )
}

/** Label / value rows in the side panel. Values may be mono (paths, commands). */
export function DetailFacts({
  facts,
}: {
  facts: ReadonlyArray<{ label: string; value: ReactNode; mono?: boolean }>
}) {
  const shown = facts.filter((fact) => fact.value !== "" && fact.value != null)
  if (shown.length === 0) return null
  return (
    <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
      {shown.map((fact) => (
        <div key={fact.label} className="contents">
          <dt className="text-muted-foreground">{fact.label}</dt>
          <dd
            className={cn(
              "min-w-0 [overflow-wrap:anywhere] text-foreground/90",
              fact.mono && "font-mono text-[11px]"
            )}
          >
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** A titled list in the side panel (a plugin's skills, agents, commands…). */
export function DetailList({
  title,
  items,
  limit = 12,
}: {
  title: string
  items: ReadonlyArray<{ name: string; description?: string }>
  limit?: number
}) {
  const [expanded, setExpanded] = useState(false)
  if (items.length === 0) return null
  const shown = expanded ? items : items.slice(0, limit)
  return (
    <section className="space-y-1.5">
      <h4 className="text-xs font-medium text-foreground">
        {title}{" "}
        <span className="font-normal text-muted-foreground tabular-nums">
          {items.length}
        </span>
      </h4>
      <ul className="space-y-1">
        {shown.map((item) => (
          <li key={item.name} className="text-xs">
            <span className="font-mono text-[11px] text-foreground/90">
              {item.name}
            </span>
            {item.description ? (
              <span className="mt-0.5 line-clamp-2 block text-muted-foreground">
                {item.description}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {items.length > limit && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          {expanded ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
    </section>
  )
}
