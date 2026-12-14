/**
 * The compact composer's model panel: everything the model chip controls on
 * one surface, without flyouts.
 *
 *   ┌ 🔍 Search models ────────────────────────────────────┐
 *   │ Codex          │ Default (recommended)               │
 *   │ Claude       • │ CLAUDE 5.5                          │
 *   │ Grok           │ Opus 5.5                         ✓  │
 *   │ 🔒 Not set up 5 │ CLAUDE 5 · CLAUDE 4.5 …             │
 *   ├──────────────────────────────────────────────────────┤
 *   │ ▮ Extra High  Opus 5.5                          ↺   │
 *   │ ━━━━━━━━━━━━━━━━━━━━━━━━━━━━●───────────────         │
 *   └──────────────────────────────────────────────────────┘
 *
 * Models sit under their generation (Claude, GPT, Gemini) or tier instead of
 * repeating it on every row, each with its maker's logo; the chosen one
 * carries a tint and a filled check.
 * Typing searches every set-up provider at once; ↑/↓ move through the
 * results and Enter picks one. Every choice applies in place and keeps the
 * panel open.
 */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  LockIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  FlashIcon as FlashHugeIcon,
  Rocket01Icon,
} from "@hugeicons/core-free-icons"
import { cn } from "@/lib/utils"
import { affectUI } from "@/lib/ui-preview"
import { isDemoProvider } from "@/preview/demo-providers"
import { canonicalProviderKindAlias } from "@betterc0de/schema/provider-kind"
import { providerGroup } from "./model-provider-groups"
import { useModelMenu } from "./use-model-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { ProviderIcon } from "@/components/provider-icon"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { mapSortedModelsByProvider } from "@/lib/model-ordering"
import { formatContextTokens } from "@/lib/context-usage"
import { modelIconProvider } from "@/lib/model-vendor-logo"
import {
  isProviderUnconfigured,
  resolveProviderSetupHint,
} from "@/lib/provider-status-hint"
import {
  getModelThinkingOptions,
  getProviderModel,
  modelUltrafastOption,
  supportsModelFastMode,
} from "@/lib/model-capabilities"
import {
  composerSpeed,
  setComposerUltrafastMode,
  useComposerUltrafastMode,
  type ComposerSpeed,
} from "@/lib/composer-speed"
import { groupModelsByGeneration } from "@/lib/model-generations"
import type { UiProvider, UiProviderModel } from "@/lib/provider-types"
import { ThinkingEffortSlider } from "./thinking-effort-slider"
import {
  ComposerCompareHint,
  ComposerCompareMenuRows,
  type ComposerCompare,
} from "./composer-compare"

/** The panel's frame on `SimpleDropdown`; the rail takes a fixed share. */
export const MODEL_PANEL_CLASS = cn(
  "flex max-h-[calc(100vh-96px)] w-[448px] flex-col overflow-hidden rounded-[calc(var(--radius)+4px)]! p-0",
  affectUI && "preview-model-picker"
)

const ROW_HEIGHT = affectUI ? 30 : 32
const HEADING_HEIGHT = affectUI ? 24 : 26
const BODY_MIN = 5 * ROW_HEIGHT + 8
const BODY_MAX = affectUI ? 384 : 352

/** Shared with the chip's Fast bolt. */
export const FAST_COLOR = affectUI
  ? "text-[var(--sample-amber)]"
  : "text-blue-600 dark:text-blue-400"

const THIN_SCROLLBAR =
  "[scrollbar-width:thin] [scrollbar-color:var(--border)_transparent]"

const HEADING = affectUI
  ? "model-group-title"
  : "px-2.5 pt-1.5 pb-1 text-[10px] leading-3 font-medium tracking-wider text-muted-foreground/70 uppercase"

/** Tiers that only say where a model came from, not what it is for. */
const SOURCE_TIERS = new Set(["", "runtime", "project", "custom", "local"])

function modelTier(model: UiProviderModel): string {
  const tier = model.tier?.trim() ?? ""
  return SOURCE_TIERS.has(tier.toLowerCase()) ? "" : tier
}

interface ModelGroup {
  /** Heading, or `null` for the entries that lead without one. */
  readonly heading: string | null
  readonly models: ReadonlyArray<UiProviderModel>
}

/** A line separates generations already named on every row (GPT-6.2 Astra,
 * GPT-6.2 Sol). Keep headings that supply information, such as Claude 5. */
function showGroupHeading({ heading, models }: ModelGroup): boolean {
  if (!heading) return false
  if (!affectUI) return true
  const prefix = heading.toLowerCase()
  return models.some((model) => !model.name.toLowerCase().startsWith(prefix))
}

/** Unreported context sizes can carry a source label such as "runtime". */
function modelContextLabel(model: UiProviderModel): string | null {
  if (/\d/.test(model.context)) return model.context
  const tokens = model.catalog?.limit?.context
  return tokens && tokens > 0 ? formatContextTokens(tokens) : null
}

/**
 * Models under their tier ("Flagship", "Fast") in catalog order, untiered
 * ones (Default, runtime entries) first. A single group needs no heading.
 */
function groupByTier(models: ReadonlyArray<UiProviderModel>): ModelGroup[] {
  const groups = new Map<string, UiProviderModel[]>()
  for (const model of models) {
    const tier = modelTier(model)
    const group = groups.get(tier)
    if (group) group.push(model)
    else groups.set(tier, [model])
  }
  if (groups.size <= 1) return [{ heading: null, models }]
  const untiered = groups.get("")
  return [
    ...(untiered ? [{ heading: null, models: untiered }] : []),
    ...[...groups]
      .filter(([tier]) => tier !== "")
      .map(([tier, grouped]) => ({ heading: tier, models: grouped })),
  ]
}

/**
 * Claude and GPT catalogs by generation ("Claude 5.5", "GPT-6.2"), newest
 * first; any other catalog by tier.
 */
function groupModels(models: ReadonlyArray<UiProviderModel>): ModelGroup[] {
  return (
    groupModelsByGeneration(models)?.map((group) => ({
      heading: group.label,
      models: group.models,
    })) ?? groupByTier(models)
  )
}

function rowKey(providerId: string, modelId: string): string {
  return `${providerId}::${modelId}`
}

/** Match terms across the CLI account, model name and model ID. */
function matches(
  terms: ReadonlyArray<string>,
  provider: UiProvider,
  model: UiProviderModel
): boolean {
  const channel = affectUI ? providerGroup(provider) : ""
  const haystack =
    `${channel} ${provider.name} ${model.name} ${model.id}`.toLowerCase()
  return terms.every((term) => haystack.includes(term))
}

interface Section {
  readonly provider: UiProvider
  readonly groups: ReadonlyArray<ModelGroup>
}

/** What a row's click or Enter carries; mouse and keyboard events fit. */
interface PickEvent {
  readonly shiftKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  preventDefault: () => void
}

export interface ComposerModelPanelProps {
  threadId: string | null | undefined
  providers: UiProvider[]
  isFavorite: (providerId: string, modelId: string) => boolean
  currentProvider: UiProvider | undefined
  selectedModel: string
  currentModelName: string
  thinkingMode: string | null
  /** Omit when effort is already a separate picker in the composer. */
  setThinkingMode?: (mode: string | null, providerId?: string) => void
  fastMode: boolean
  setFastMode: (value: boolean) => void
  isLmStudio: boolean
  compare: ComposerCompare
  /** Selects a model, at `thinkingMode` where the model offers it. */
  onSelectModel: (
    provider: UiProvider,
    modelId: string,
    thinkingMode: string | null
  ) => void
}

// The provider rail already handles up/down. Cross between the two
// columns without tabbing through every model in a long catalog.
function navigateModelColumns(
  event: KeyboardEvent<HTMLDivElement>,
  list: HTMLDivElement | null,
  search: HTMLInputElement | null
) {
  if (!(event.target instanceof HTMLElement)) return
  if (!list) return
  const inModels = list.contains(event.target)
  if (!inModels && event.key === "ArrowRight") {
    const current = list.querySelector<HTMLElement>(
      "[data-model-key][aria-current]"
    )
    const row = current ?? list.querySelector<HTMLElement>("[data-model-key]")
    if (!row) return
    event.preventDefault()
    row.focus()
  } else if (inModels && event.key === "ArrowLeft") {
    event.preventDefault()
    const provider = event.currentTarget.querySelector<HTMLElement>(
      '[data-provider-id][aria-pressed="true"]'
    )
    const target = provider ?? search
    target?.focus()
  } else if (
    inModels &&
    (event.key === "ArrowDown" || event.key === "ArrowUp")
  ) {
    const rows = [...list.querySelectorAll<HTMLElement>("[data-model-key]")]
    const index = rows.indexOf(event.target)
    if (index < 0) return
    event.preventDefault()
    const step = event.key === "ArrowDown" ? 1 : -1
    rows[(index + step + rows.length) % rows.length]?.focus()
  }
}

/** Keep the height stable as the user switches accounts. Match the row,
 * heading and compact divider sizes in preview/model-picker.css. */
function modelPanelHeight(
  ready: UiProvider[],
  hasLocked: boolean,
  modelsOf: (provider: UiProvider) => ReadonlyArray<UiProviderModel>
) {
  const railHeight = affectUI
    ? ready.length * ROW_HEIGHT + (hasLocked ? ROW_HEIGHT + 4 : 0)
    : (ready.length + 1) * ROW_HEIGHT
  const tallest = Math.max(
    railHeight,
    ...ready.map(
      (provider) =>
        Math.max(1, provider.models.length) * ROW_HEIGHT +
        groupModels(modelsOf(provider)).reduce(
          (sum, group, index) =>
            sum +
            (showGroupHeading(group)
              ? HEADING_HEIGHT
              : affectUI && index
                ? 8
                : 0),
          0
        )
    )
  )
  return Math.min(BODY_MAX, Math.max(BODY_MIN, tallest + 8))
}

// Scrolls the list only: `scrollIntoView` would also move the page behind
// this fixed panel.
function scrollToRow(
  list: HTMLDivElement | null,
  key: string,
  align: "center" | "nearest"
) {
  const row = list?.querySelector<HTMLElement>(
    `[data-model-key="${CSS.escape(key)}"]`
  )
  if (!list || !row) return
  const top =
    row.getBoundingClientRect().top -
    list.getBoundingClientRect().top +
    list.scrollTop
  const bottom = top + row.offsetHeight
  if (align === "center")
    list.scrollTop = top - (list.clientHeight - row.offsetHeight) / 2
  else if (top < list.scrollTop) list.scrollTop = top - 28
  else if (bottom > list.scrollTop + list.clientHeight)
    list.scrollTop = bottom - list.clientHeight + 4
}

export function FastModeButton({
  threadId,
  currentProvider,
  selectedModel,
  fastMode,
  setFastMode,
  inDropdown = false,
}: Pick<
  ComposerModelPanelProps,
  "threadId" | "currentProvider" | "selectedModel" | "fastMode" | "setFastMode"
> & { inDropdown?: boolean }) {
  if (
    !selectedModel ||
    !supportsModelFastMode(currentProvider, selectedModel) ||
    (!inDropdown && modelUltrafastOption(currentProvider, selectedModel))
  )
    return null
  const kind = canonicalProviderKindAlias(
    currentProvider?.providerKind ?? currentProvider?.id
  )
  const isClaude = kind === "claude" || kind === "anthropic_cli"
  const fastHint = isClaude
    ? "Billed separately via the API or usage credits. Outside your plan allowance."
    : getProviderModel(
        currentProvider,
        selectedModel
      )?.capabilities?.optionDescriptors?.find(
        (option) => option.id === "fastMode" && option.type === "boolean"
      )?.description
  const button = (
    <button
      type="button"
      aria-label="Fast mode"
      aria-pressed={fastMode}
      aria-description={isClaude ? fastHint : undefined}
      className="model-fast mr-2 flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/70 p-0 text-muted-foreground transition-[color,background-color,border-color,transform] duration-150 hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring motion-safe:active:scale-95 motion-reduce:transition-none"
      onClick={() => {
        setComposerUltrafastMode(threadId, currentProvider?.id, false)
        setFastMode(!fastMode)
      }}
    >
      <ComposerSpeedIcon
        speed="fast"
        on={fastMode}
        className="size-[1.05rem]"
      />
    </button>
  )
  return (
    <TooltipProvider delayDuration={260}>
      <Tooltip>
        <TooltipTrigger asChild>
          {inDropdown ? (
            <DropdownMenuItem
              asChild
              className="p-0"
              onSelect={(event) => event.preventDefault()}
            >
              {button}
            </DropdownMenuItem>
          ) : (
            button
          )}
        </TooltipTrigger>
        <TooltipContent
          side={isClaude ? "right" : "top"}
          align={isClaude ? "start" : "end"}
          sideOffset={7}
          className="z-[150] max-w-60 flex-col items-start gap-0.5 px-3 py-2 motion-reduce:animate-none"
        >
          <strong className="font-medium">
            {isClaude ? "Claude Fast mode" : "Fast mode"} ·{" "}
            {fastMode ? "On" : "Off"}
          </strong>
          <span className="leading-4 opacity-85">
            {fastHint || "Faster responses may cost more."}
          </span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

export function ComposerModelPanel({
  threadId,
  providers: allProviders,
  isFavorite,
  currentProvider: selectedProvider,
  selectedModel,
  currentModelName,
  thinkingMode,
  setThinkingMode,
  fastMode,
  setFastMode,
  isLmStudio,
  compare,
  onSelectModel,
}: ComposerModelPanelProps) {
  const { providers, currentProvider } = useModelMenu({
    providers: allProviders,
    currentProvider: selectedProvider,
  })
  const [query, setQuery] = useState("")
  const [activeId, setActiveId] = useState(currentProvider?.id)
  const [highlight, setHighlight] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const sortedModels = useMemo(
    () => mapSortedModelsByProvider(providers, isFavorite),
    [providers, isFavorite]
  )
  const modelsOf = (provider: UiProvider) =>
    sortedModels.get(provider.id) ?? provider.models
  const ready = providers.filter(
    (provider) => !isProviderUnconfigured(provider)
  )

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const searching = terms.length > 0
  const activeProvider =
    providers.find((provider) => provider.id === activeId) ??
    ready[0] ??
    providers[0]

  // Search spans every provider that is set up; browsing shows one.
  const sections: Section[] = searching
    ? ready.flatMap((provider) => {
        const found = modelsOf(provider).filter((model) =>
          matches(terms, provider, model)
        )
        return found.length === 0
          ? []
          : [
              {
                provider,
                groups: [{ heading: null, models: found }],
              },
            ]
      })
    : activeProvider && !isProviderUnconfigured(activeProvider)
      ? [
          {
            provider: activeProvider,
            groups: groupModels(modelsOf(activeProvider)),
          },
        ]
      : []
  const matchCount = new Map(
    sections.map((section) => [
      section.provider.id,
      section.groups.reduce((sum, group) => sum + group.models.length, 0),
    ])
  )
  // The rows in the order they render, for ↑/↓ and Enter.
  const flat = sections.flatMap(({ provider, groups }) =>
    groups.flatMap((group) =>
      group.models.map((model) => ({
        key: rowKey(provider.id, model.id),
        provider,
        model,
      }))
    )
  )
  const selectedKey = currentProvider
    ? rowKey(currentProvider.id, selectedModel)
    : null
  const highlightKey = flat.some((entry) => entry.key === highlight)
    ? highlight
    : searching
      ? (flat[0]?.key ?? null)
      : null

  const bodyHeight = modelPanelHeight(
    ready,
    providers.length > ready.length,
    modelsOf
  )

  // Open on the model in use.
  useEffect(() => {
    if (selectedKey) scrollToRow(listRef.current, selectedKey, "center")
    // Only on open: later scrolling belongs to the user.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keep the panel open while adjusting reasoning or switching models.
  const pick = (event: PickEvent, provider: UiProvider, modelId: string) => {
    if (compare.handleModelClick(event, provider, modelId)) return
    onSelectModel(provider, modelId, thinkingMode)
  }

  const showProvider = (providerId: string) => {
    setActiveId(providerId)
    setQuery("")
    setHighlight(null)
    listRef.current?.scrollTo({ top: 0 })
  }

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      if (flat.length === 0) return
      const step = event.key === "ArrowDown" ? 1 : -1
      const from = flat.findIndex(
        (entry) => entry.key === (highlightKey ?? selectedKey)
      )
      const next =
        from < 0
          ? step > 0
            ? 0
            : flat.length - 1
          : (from + step + flat.length) % flat.length
      const entry = flat[next]
      if (!entry) return
      setHighlight(entry.key)
      scrollToRow(listRef.current, entry.key, "nearest")
      return
    }
    if (event.key === "Enter") {
      const entry = flat.find((candidate) => candidate.key === highlightKey)
      if (!entry) return
      event.preventDefault()
      pick(event, entry.provider, entry.model.id)
      return
    }
    // The first Escape clears the search; the menu closes on the next.
    if (event.key === "Escape" && query) {
      event.stopPropagation()
      setQuery("")
    }
  }

  return (
    <>
      <div className="flex shrink-0 items-center">
        <div
          className={cn(
            "flex h-11 min-w-0 flex-1 shrink-0 items-center gap-2.5 border-b border-border/40 px-3.5",
            affectUI && "model-search"
          )}
        >
          <SearchIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground/70"
            strokeWidth={1.75}
          />
          <input
            ref={searchRef}
            autoFocus
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setHighlight(null)
              listRef.current?.scrollTo({ top: 0 })
            }}
            onKeyDown={onSearchKeyDown}
            placeholder={
              affectUI ? "Search models and providers" : "Search models"
            }
            aria-label="Search models"
            spellCheck={false}
            autoComplete="off"
            className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground/55"
          />
          {affectUI && !query && <kbd aria-hidden="true">Esc</kbd>}
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQuery("")
                searchRef.current?.focus()
              }}
              className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <XIcon aria-hidden="true" className="size-3.5" />
            </button>
          )}
        </div>
        {currentProvider && !compare.active && (
          <FastModeButton
            threadId={threadId}
            currentProvider={currentProvider}
            selectedModel={selectedModel}
            fastMode={fastMode}
            setFastMode={setFastMode}
          />
        )}
      </div>

      {affectUI && (
        <div className="model-columns">
          <span>
            Providers <small>{providers.length}</small>
          </span>
          <span aria-live="polite" aria-atomic="true">
            {searching ? "Results" : "Models"} <small>{flat.length}</small>
            {sections.some(({ provider }) => isDemoProvider(provider)) && (
              <span title="Sample models and context windows in the browser preview">
                Demo
              </span>
            )}
          </span>
        </div>
      )}
      <div
        className={cn(
          "grid min-h-[120px] shrink grid-cols-[168px_minmax(0,1fr)]",
          affectUI && "model-browser"
        )}
        onKeyDown={
          affectUI
            ? (event) =>
                navigateModelColumns(event, listRef.current, searchRef.current)
            : undefined
        }
        style={{ height: affectUI ? `${bodyHeight / 16}rem` : bodyHeight }}
      >
        <ProviderRail
          providers={providers}
          activeId={searching ? undefined : activeProvider?.id}
          currentProviderId={currentProvider?.id}
          matchCount={searching ? matchCount : null}
          onShow={showProvider}
        />

        <div
          ref={listRef}
          aria-label={
            searching
              ? "Search results"
              : `${activeProvider?.name ?? "Provider"} models`
          }
          role="group"
          onMouseLeave={() => setHighlight(null)}
          className={cn(
            "min-h-0 overflow-y-auto overscroll-contain p-1",
            THIN_SCROLLBAR
          )}
        >
          {affectUI &&
          !searching &&
          flat.length === 0 &&
          activeProvider &&
          !isProviderUnconfigured(activeProvider) &&
          activeProvider.id === currentProvider?.id &&
          currentModelName ? (
            <div className="flex items-center gap-2 rounded-md bg-accent px-2.5 py-2 text-xs">
              <span className="flex-1 truncate" title={currentModelName}>
                {currentModelName}
              </span>
              <CheckIcon
                className="size-3.5 shrink-0"
                aria-label="Current model"
              />
            </div>
          ) : sections.length === 0 || (affectUI && flat.length === 0) ? (
            <EmptyList
              provider={searching ? undefined : activeProvider}
              query={query.trim()}
            />
          ) : (
            <SectionRows
              sections={sections}
              searching={searching}
              highlightKey={highlightKey}
              compare={compare}
              onHover={setHighlight}
              onPick={pick}
            />
          )}
        </div>
      </div>

      <ComposerCompareHint
        compare={compare}
        className="mt-0 shrink-0 px-3.5 py-1.5"
      />

      <PanelSettings
        threadId={threadId}
        currentProvider={currentProvider}
        selectedModel={selectedModel}
        currentModelName={currentModelName}
        thinkingMode={thinkingMode}
        setThinkingMode={setThinkingMode}
        fastMode={fastMode}
        setFastMode={setFastMode}
        isLmStudio={isLmStudio}
        compare={compare}
      />
    </>
  )
}

/** The list's sections: provider headings while searching, tier groups, rows. */
function SectionRows({
  sections,
  searching,
  highlightKey,
  compare,
  onHover,
  onPick,
}: {
  sections: ReadonlyArray<Section>
  searching: boolean
  highlightKey: string | null
  compare: ComposerCompare
  onHover: (key: string) => void
  onPick: (event: PickEvent, provider: UiProvider, modelId: string) => void
}) {
  return (
    <>
      {sections.map((section) => (
        <div
          key={section.provider.id}
          className={affectUI ? "model-section" : "mt-2 first:mt-0"}
        >
          {searching && (
            <div className={cn(HEADING, "flex items-center gap-1.5")}>
              <ProviderIcon
                provider={section.provider}
                className="!size-3 shrink-0"
              />
              {affectUI ? (
                <span className="truncate">
                  {providerShortName(section.provider)}
                </span>
              ) : (
                section.provider.name
              )}
            </div>
          )}
          {section.groups.map((group) => (
            <div
              key={group.heading ?? ""}
              className={affectUI ? "model-group" : "mt-2 first:mt-0"}
            >
              {showGroupHeading(group) && (
                <div className={HEADING}>{group.heading}</div>
              )}
              {group.models.map((model) => {
                const key = rowKey(section.provider.id, model.id)
                return (
                  <ModelRow
                    key={key}
                    rowKey={key}
                    provider={section.provider}
                    model={model}
                    // While comparing, every chosen model is checked.
                    selected={compare.isRowSelected(
                      section.provider.id,
                      model.id
                    )}
                    inUse={
                      !compare.active &&
                      compare.isRowSelected(section.provider.id, model.id)
                    }
                    highlighted={key === highlightKey}
                    onHover={() => onHover(key)}
                    onPick={(event) =>
                      onPick(event, section.provider, model.id)
                    }
                  />
                )
              })}
            </div>
          ))}
        </div>
      ))}
    </>
  )
}

/** Keep named API variants distinct from their CLI counterparts in one list. */
function providerShortName(provider: UiProvider) {
  return providerGroup(provider) === "CLI"
    ? provider.name.replace(/\s+(?:CLI|\(CLI\))$/i, "")
    : provider.name
}

/**
 * Providers that are set up, then the others folded under "Not set up";
 * a dot marks the provider in use, a count the matches while searching.
 */
function ProviderRail({
  providers,
  activeId,
  currentProviderId,
  matchCount,
  onShow,
}: {
  providers: ReadonlyArray<UiProvider>
  /** `undefined` while searching: the list then shows every provider. */
  activeId: string | undefined
  currentProviderId: string | undefined
  matchCount: ReadonlyMap<string, number> | null
  onShow: (providerId: string) => void
}) {
  const ready = providers.filter(
    (provider) => !isProviderUnconfigured(provider)
  )
  const locked = providers.filter(isProviderUnconfigured)
  const railRef = useRef<HTMLDivElement>(null)
  const [showLocked, setShowLocked] = useState(
    () =>
      ready.length === 0 || locked.some((provider) => provider.id === activeId)
  )
  // Keep the selected account in view when reopening a short menu.
  useEffect(() => {
    if (!affectUI) return
    const rail = railRef.current
    const active = rail?.querySelector<HTMLElement>(
      '[data-provider-id][aria-pressed="true"]'
    )
    if (!rail || !active) return
    const row = active.getBoundingClientRect()
    const bounds = rail.getBoundingClientRect()
    if (row.bottom > bounds.bottom)
      rail.scrollTop += row.bottom - bounds.bottom + 6
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    const tabs = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        "[data-provider-id]"
      ),
    ]
    const index = tabs.findIndex((tab) => tab === document.activeElement)
    if (index < 0) return
    event.preventDefault()
    const step = event.key === "ArrowDown" ? 1 : -1
    const next = tabs[(index + step + tabs.length) % tabs.length]
    const id = next?.dataset.providerId
    if (!next || !id) return
    onShow(id)
    next.focus()
  }

  const tab = (provider: UiProvider, isLocked: boolean) => {
    const count = matchCount ? (matchCount.get(provider.id) ?? 0) : null
    return (
      <button
        key={provider.id}
        type="button"
        data-provider-id={provider.id}
        aria-label={
          affectUI
            ? provider.name + (isLocked ? ", not set up" : "")
            : undefined
        }
        aria-current={
          (affectUI && provider.id === currentProviderId) || undefined
        }
        aria-pressed={provider.id === activeId}
        title={
          resolveProviderSetupHint(provider) ??
          (affectUI ? provider.name : undefined)
        }
        onClick={() => onShow(provider.id)}
        className={cn(
          "flex h-8 w-full shrink-0 items-center gap-2 rounded-[var(--radius)] px-2 text-left text-[12px] transition-colors select-none motion-reduce:transition-none",
          "outline-none focus-visible:ring-1 focus-visible:ring-ring/50",
          provider.id === activeId
            ? "bg-accent/60 font-medium text-foreground"
            : "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
          count === 0 && "opacity-40"
        )}
      >
        <ProviderIcon
          provider={provider}
          className={cn("!size-4 shrink-0", isLocked && "opacity-60 grayscale")}
        />
        <span className="min-w-0 flex-1 truncate">
          {affectUI ? providerShortName(provider) : provider.name}
        </span>
        {count !== null && count > 0 && (
          <span className="shrink-0 text-[10.5px] font-normal text-muted-foreground/70 tabular-nums">
            {count}
          </span>
        )}
        {provider.id === currentProviderId && (
          <>
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full bg-primary"
            />
            <span className="sr-only">, in use</span>
          </>
        )}
        {isLocked && <span className="sr-only">, not set up</span>}
      </button>
    )
  }

  return (
    <div
      ref={railRef}
      role="group"
      aria-label="Providers"
      onKeyDown={onKeyDown}
      className="flex min-h-0 flex-col gap-px overflow-y-auto overscroll-contain border-r border-border/40 p-1 [scrollbar-width:none]"
    >
      {ready.map((provider) => tab(provider, false))}
      {locked.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={showLocked}
            onClick={() => setShowLocked((open) => !open)}
            className="mt-1 flex h-7 w-full shrink-0 items-center gap-2 rounded-[var(--radius)] px-2 text-[11px] text-muted-foreground/70 transition-colors outline-none select-none hover:bg-accent/40 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/50 motion-reduce:transition-none"
          >
            <LockIcon aria-hidden="true" className="size-3 shrink-0" />
            <span className="flex-1 text-left">Not set up</span>
            <span className="tabular-nums">{locked.length}</span>
            <ChevronDownIcon
              aria-hidden="true"
              className={cn(
                "size-3 shrink-0 transition-transform motion-reduce:transition-none",
                showLocked && "rotate-180"
              )}
            />
          </button>
          {showLocked && locked.map((provider) => tab(provider, true))}
        </>
      )}
    </div>
  )
}

/** Reasoning and speed of the model in use; per-model rows while comparing. */
function PanelSettings({
  threadId,
  currentProvider,
  selectedModel,
  currentModelName,
  thinkingMode,
  setThinkingMode,
  fastMode,
  setFastMode,
  isLmStudio,
  compare,
}: Pick<
  ComposerModelPanelProps,
  | "threadId"
  | "currentProvider"
  | "selectedModel"
  | "currentModelName"
  | "thinkingMode"
  | "setThinkingMode"
  | "fastMode"
  | "setFastMode"
  | "isLmStudio"
  | "compare"
>) {
  const thinkingOptions = getModelThinkingOptions(
    currentProvider,
    selectedModel
  )
  const showReasoning =
    !!setThinkingMode && !isLmStudio && thinkingOptions.length > 0
  // Only models exposing all three speed tiers have a speed selector.
  const ultrafast = modelUltrafastOption(currentProvider, selectedModel)
  const ultrafastMode = useComposerUltrafastMode(threadId, currentProvider?.id)
  if (compare.active) {
    return (
      <div className="shrink-0 border-t border-border/40 p-1">
        <ComposerCompareMenuRows compare={compare} />
      </div>
    )
  }
  if (!currentProvider || (!showReasoning && !ultrafast)) return null
  return (
    <div className="shrink-0 space-y-3 border-t border-border/40 px-3.5 pt-3 pb-3.5">
      {showReasoning && (
        // The chat's own reasoning slider, in its compact form.
        <ThinkingEffortSlider
          options={thinkingOptions}
          thinkingMode={thinkingMode}
          modelName={currentModelName}
          selectionKey={JSON.stringify([
            threadId,
            currentProvider?.id,
            selectedModel,
          ])}
          onSelect={(mode) => setThinkingMode(mode, currentProvider?.id)}
          compact
        />
      )}
      {ultrafast && (
        <SpeedRow
          speed={composerSpeed(fastMode, ultrafastMode)}
          onSpeedChange={(speed) => {
            // Ultrafast keeps Fast on, so a model without it falls back to Fast.
            setFastMode(speed !== "standard")
            setComposerUltrafastMode(
              threadId,
              currentProvider?.id,
              speed === "ultrafast"
            )
          }}
          hints={{
            standard: "Standard compute and cost",
            fast: "Fast tier, higher cost",
            ultrafast:
              ultrafast.description ?? "OpenAI's fastest tier, highest cost",
          }}
        />
      )}
    </div>
  )
}

function EmptyList({
  provider,
  query,
}: {
  provider: UiProvider | undefined
  query: string
}) {
  const note =
    "px-4 py-8 text-center text-[11.5px] leading-5 text-muted-foreground"
  if (!provider) {
    return (
      <p className={note}>
        {query ? <>No models match “{query}”.</> : "No providers yet."}
      </p>
    )
  }
  if (isProviderUnconfigured(provider)) {
    if (provider.configured === undefined)
      return <p className={note}>{resolveProviderSetupHint(provider)}</p>
    return (
      <div className={cn(note, "flex flex-col items-center gap-2")}>
        <LockIcon
          aria-hidden="true"
          className="size-4 text-muted-foreground/70"
        />
        <p className="font-medium text-foreground/90">
          {provider.name} isn’t set up yet
        </p>
        <p className="max-w-[220px] text-[11px] leading-4">
          {resolveProviderSetupHint(provider)}
        </p>
      </div>
    )
  }
  return (
    <p className={note}>
      {provider.modelsReady === false
        ? "Loading models…"
        : "No models available"}
    </p>
  )
}

/**
 * One model. The chosen one (every chosen one while comparing) is unmistakable:
 * a `primary` tint, its name in medium weight and a filled `primary` check.
 */
function ModelRow({
  rowKey: key,
  provider,
  model,
  selected,
  inUse,
  highlighted,
  onHover,
  onPick,
}: {
  rowKey: string
  provider: UiProvider
  model: UiProviderModel
  selected: boolean
  inUse: boolean
  highlighted: boolean
  onHover: () => void
  onPick: (event: PickEvent) => void
}) {
  const slug = model.name !== model.id && model.id.includes("/")
  const context = affectUI ? modelContextLabel(model) : null
  return (
    <button
      type="button"
      data-model-key={key}
      data-selected={(affectUI && selected) || undefined}
      data-highlighted={(affectUI && highlighted) || undefined}
      onMouseEnter={onHover}
      onClick={(event) => onPick(event)}
      aria-current={inUse ? "true" : undefined}
      className={cn(
        "flex min-h-8 w-full min-w-0 items-center gap-2.5 rounded-[var(--radius)] py-1 pr-2 pl-2.5 text-left transition-colors outline-none select-none motion-reduce:transition-none",
        "focus-visible:ring-1 focus-visible:ring-ring/50",
        selected
          ? highlighted
            ? "bg-primary/20"
            : "bg-primary/15 hover:bg-primary/20"
          : highlighted
            ? "bg-accent/60"
            : "hover:bg-accent/50"
      )}
    >
      {/* The maker's logo: the provider's own, or in a catalog of several
          makers (Cursor, OpenRouter) the model's maker. */}
      <ProviderIcon
        provider={modelIconProvider(provider, model)}
        className="!size-4 shrink-0"
      />
      <span
        className="min-w-0 flex-1"
        title={affectUI || model.name !== model.id ? model.id : undefined}
      >
        <span
          className={cn(
            "block truncate text-[12.5px] leading-4",
            selected ? "font-medium text-foreground" : "text-foreground/75"
          )}
        >
          {model.name}
        </span>
        {/* A readable name over an OpenRouter slug keeps the exact id in
            reach, so a typo still shows. */}
        {slug && (
          <span className="block truncate font-mono text-[10px] leading-3.5 text-muted-foreground/70">
            {model.id}
          </span>
        )}
      </span>
      {context && (
        <span className="model-context" title={`${context} context window`}>
          {context}
        </span>
      )}
      {selected && (
        <>
          <span
            aria-hidden="true"
            className={cn(
              "flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground",
              affectUI && "model-check"
            )}
          >
            <CheckIcon className="size-2.5" strokeWidth={3.25} />
          </span>
          <span className="sr-only">, selected</span>
        </>
      )}
    </button>
  )
}

const SPEEDS: ReadonlyArray<{ id: ComposerSpeed; label: string }> = [
  { id: "standard", label: "Standard" },
  { id: "fast", label: "Fast" },
  { id: "ultrafast", label: "Ultrafast" },
]

/** The picker and the selected model chip use the same speed indicator. */
export function ComposerSpeedIcon({
  speed,
  on,
  className,
}: {
  speed: ComposerSpeed
  on: boolean
  className?: string
}) {
  return (
    <HugeiconsIcon
      icon={speed === "ultrafast" ? Rocket01Icon : FlashHugeIcon}
      aria-hidden="true"
      strokeWidth={1.75}
      fill={on && speed === "fast" ? "currentColor" : "none"}
      className={cn(
        "size-4 shrink-0",
        on ? FAST_COLOR : "text-muted-foreground",
        className
      )}
    />
  )
}

/** Standard, Fast or Ultrafast, for Codex models that offer Ultrafast. */
function SpeedRow({
  speed,
  onSpeedChange,
  hints,
}: {
  speed: ComposerSpeed
  onSpeedChange: (speed: ComposerSpeed) => void
  hints: Record<ComposerSpeed, string>
}) {
  const buttons = useRef<Array<HTMLButtonElement | null>>([])
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0
    if (!step) return
    event.preventDefault()
    const current = SPEEDS.findIndex((option) => option.id === speed)
    const next = (current + step + SPEEDS.length) % SPEEDS.length
    onSpeedChange(SPEEDS[next].id)
    buttons.current[next]?.focus()
  }
  return (
    <div className="space-y-2">
      <div
        role="radiogroup"
        aria-label="Speed"
        onKeyDown={onKeyDown}
        className="grid grid-cols-3 gap-0.5 rounded-lg bg-foreground/[0.05] p-0.5"
      >
        {SPEEDS.map((option, index) => {
          const active = option.id === speed
          return (
            <button
              key={option.id}
              ref={(element) => {
                buttons.current[index] = element
              }}
              type="button"
              role="radio"
              title={hints[option.id]}
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onSpeedChange(option.id)}
              className={cn(
                "flex h-6 items-center justify-center gap-1.5 rounded-md text-[12px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                active
                  ? "bg-foreground/[0.08] text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {option.id !== "standard" && (
                <ComposerSpeedIcon
                  speed={option.id}
                  on={active}
                  className={cn("size-3.5", !active && "text-current")}
                />
              )}
              {option.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
