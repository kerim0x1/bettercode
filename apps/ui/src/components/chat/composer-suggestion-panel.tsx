import type { ComponentProps, ReactNode } from "react"
import { cn } from "@/lib/utils"

/**
 * The panel above the composer for slash commands, skills and @-mentions:
 * one header row (a filter or the title, then the count), the list, and an
 * optional note at the foot. Arrows, Enter or Tab and Escape are the usual
 * list keys, so the panel does not spell them out.
 *
 * The header pads by the list's inset, so a filter's first button lines up
 * with the rows' highlight below it.
 */
export function ComposerSuggestionPanel({
  title,
  detail,
  toolbar,
  className,
  children,
  notice,
}: {
  title: string
  detail?: string
  className?: string
  toolbar?: ReactNode
  children: ReactNode
  notice?: ReactNode
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        "overflow-hidden rounded-2xl border border-border/60 bg-sidebar text-foreground shadow-[0_12px_32px_-16px_rgba(0,0,0,0.6)]",
        className
      )}
    >
      <div
        data-suggestion-header
        className="flex h-9 items-center gap-2 border-b border-border/40 pr-4 pl-1.5"
      >
        {toolbar ?? (
          <span className="pl-2.5 text-[11px] font-medium text-muted-foreground">
            {title}
          </span>
        )}
        {detail && (
          <span className="ml-auto text-[11px] text-muted-foreground/70 tabular-nums">
            {detail}
          </span>
        )}
      </div>
      <div
        data-suggestion-list
        className="max-h-72 overflow-y-auto overscroll-contain p-1.5"
      >
        {children}
      </div>
      {notice}
    </section>
  )
}

export function ComposerSuggestionItem({
  selected,
  className,
  ...props
}: ComponentProps<"button"> & { selected: boolean }) {
  return (
    <button
      type="button"
      data-selected={selected || undefined}
      className={cn(
        "group flex min-h-8 w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-left transition-colors duration-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground/40",
        selected ? "bg-foreground/[0.08]" : "hover:bg-foreground/[0.04]",
        className
      )}
      {...props}
    />
  )
}
