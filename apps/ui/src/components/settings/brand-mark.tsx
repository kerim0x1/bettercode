import { providerBrand } from "@/lib/provider-brand"
import { cn } from "@/lib/utils"

const BRAND_NAMES: Record<string, string> = {
  t3code: "T3 Code",
  claude: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
  cursor: "Cursor",
  "grok-cli": "Grok CLI",
  grok_cli: "Grok CLI",
  anthropic: "Anthropic API",
  openai: "OpenAI API",
  grok: "xAI API",
  openrouter: "OpenRouter",
  lmstudio: "LM Studio",
}

/**
 * A provider's brand mark at text size, for settings rows that refer to a
 * specific CLI or API (CLAUDE.md, Codex skills, "Used by" strips). Unknown
 * ids render nothing. Pass `label` to show the name beside the mark.
 */
export function BrandMark({
  id,
  label = false,
  className,
}: {
  id: string
  label?: boolean
  className?: string
}) {
  const name = BRAND_NAMES[id] ?? id
  // T3 is a source of chat history, not a model provider in the catalog.
  if (id === "t3code") {
    return (
      <span
        className={cn("inline-flex shrink-0 items-center gap-1.5", className)}
        title={name}
      >
        <span
          aria-hidden={label || undefined}
          aria-label={label ? undefined : name}
          role="img"
          className="inline-grid size-3.5 place-items-center rounded-[3px] bg-foreground text-[10px] leading-none font-extrabold tracking-tighter text-background"
        >
          T3
        </span>
        {label ? <span>{name}</span> : null}
      </span>
    )
  }
  const brand = providerBrand(id)
  if (!brand) return null
  return (
    <span
      className={cn("inline-flex shrink-0 items-center gap-1.5", className)}
      title={name}
    >
      <img
        src={brand.logo}
        alt={label ? "" : name}
        className={cn(
          "size-3.5 shrink-0 object-contain",
          brand.invertDark && "dark:invert"
        )}
      />
      {label ? <span>{name}</span> : null}
    </span>
  )
}

/** Several marks in a row, e.g. which providers use a setting. */
export function BrandMarks({
  ids,
  className,
}: {
  ids: readonly string[]
  className?: string
}) {
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      {ids.map((id) => (
        <BrandMark key={id} id={id} />
      ))}
    </span>
  )
}
