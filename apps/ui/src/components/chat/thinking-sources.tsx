import { useId, useState } from "react"
import { Globe, Search } from "lucide-react"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  TooltipProvider,
  useHasTooltipProvider,
} from "@/components/ui/tooltip"
import { openSourceTarget } from "@/lib/source-opener"
import type { ThinkingSource } from "@/lib/thinking-sources"
import { Mark } from "@/preview/marks"
import { AppMark } from "@/preview/app-badge"
import { resolveAppMark } from "@/preview/app-mark"

export type SourceChip = ThinkingSource & { excerpt?: string }

function SourceMark({ name }: { name: string }) {
  if (resolveAppMark(name)) return <AppMark name={name} size={14} />
  if (name.includes(".") && name !== "Booking.com") {
    return <Globe aria-hidden="true" />
  }
  return <Mark name={name} />
}

function SearchChip({ source }: { source: SourceChip }) {
  const { brand, label, href, excerpt } = source
  const prefix = brand && brand !== label ? brand : null
  const text = prefix ? prefix + " – " + label : label
  const children = (
    <>
      {brand ? (
        <SourceMark name={brand} />
      ) : href ? (
        <Globe aria-hidden="true" />
      ) : (
        <Search aria-hidden="true" />
      )}
      {prefix && (
        <span
          className="thought-domain"
          dir={href && prefix.includes(".") ? "rtl" : "auto"}
        >
          {prefix}
        </span>
      )}
      <span className="thought-label" dir="auto">
        {label}
      </span>
    </>
  )
  if (href) {
    return (
      <Tooltip delayDuration={260}>
        <TooltipTrigger asChild>
          <a
            className="thought-source"
            aria-label={text}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => {
              if (
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
              )
                return
              event.preventDefault()
              void openSourceTarget({ kind: "external", url: href })
            }}
          >
            {children}
          </a>
        </TooltipTrigger>
        <TooltipContent sideOffset={5}>
          <span className="break-all">
            {text}
            <br />
            {href}
          </span>
        </TooltipContent>
      </Tooltip>
    )
  }
  if (!excerpt) {
    return (
      <span className="thought-source" title={text}>
        {children}
      </span>
    )
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="thought-source" aria-label={text}>
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent className="citation-detail" sideOffset={7} align="start">
        <div>
          {brand && <SourceMark name={brand} />}
          {brand}
          <small>Demo source</small>
        </div>
        <strong>{label}</strong>
        <p>{excerpt}</p>
      </PopoverContent>
    </Popover>
  )
}

const VISIBLE_SOURCES = 4

export function ThinkingSources({
  sources,
}: {
  sources: readonly SourceChip[]
}) {
  const [all, setAll] = useState(false)
  const listId = useId()
  const provided = useHasTooltipProvider()
  const extra = sources.length - VISIBLE_SOURCES
  const chips = (
    <div className="thought-sources" data-expanded={all || undefined}>
      <div className="thought-source-list" id={listId}>
        {(all ? sources : sources.slice(0, VISIBLE_SOURCES)).map((source) => (
          <SearchChip
            key={source.href ?? [source.brand, source.label].join("/")}
            source={source}
          />
        ))}
      </div>
      {extra > 0 && (
        <button
          type="button"
          aria-expanded={all}
          aria-controls={listId}
          className="thought-more"
          onClick={() => setAll((show) => !show)}
        >
          {all ? "Show less" : "+" + extra + " more"}
        </button>
      )}
    </div>
  )
  return provided ? chips : <TooltipProvider>{chips}</TooltipProvider>
}
