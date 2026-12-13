import { useState } from "react"
import { Globe } from "lucide-react"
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
  return resolveAppMark(name) ? (
    <AppMark name={name} size={14} />
  ) : (
    <Mark name={name} />
  )
}

function SearchChip({ source }: { source: SourceChip }) {
  const { brand, label, href, excerpt } = source
  const text = brand && brand !== label ? brand + " – " + label : label
  const children = (
    <>
      {brand ? <SourceMark name={brand} /> : <Globe aria-hidden="true" />}
      <span>{text}</span>
    </>
  )
  if (href) {
    return (
      <Tooltip delayDuration={260}>
        <TooltipTrigger asChild>
          <a
            className="thought-source"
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
        <button type="button" className="thought-source">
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
  const provided = useHasTooltipProvider()
  const extra = sources.length - VISIBLE_SOURCES
  const chips = (
    <div className="thought-sources">
      {(all ? sources : sources.slice(0, VISIBLE_SOURCES)).map((source) => (
        <SearchChip
          key={source.href ?? [source.brand, source.label].join("/")}
          source={source}
        />
      ))}
      {extra > 0 && (
        <button
          type="button"
          aria-expanded={all}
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
