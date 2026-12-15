import { useEffect, useId, useState, type FocusEvent } from "react"
import {
  ORCHESTRATOR_PROVIDER_LABELS,
  orchestratorModelKey,
  type OrchestratorSelectedModel,
  type OrchestratorProvider,
} from "@betterc0de/schema"
import { CheckIcon, ChevronRightIcon } from "lucide-react"
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuPortal,
} from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
import { MENU_PANEL } from "@/components/ui/menu-chrome"
import { ProviderIcon } from "@/components/provider-icon"
import { ThinkingEffortSlider } from "./thinking-effort-slider"
import { ReasoningLevelIcon } from "./reasoning-level-icon"
import { reasoningColorClass } from "@/lib/reasoning-appearance"
import { cn } from "@/lib/utils"
import { builtinProviders } from "@/lib/builtin-providers"
import {
  orchestrationThinkingOptions,
  type SubagentModelChoice,
} from "@/lib/orchestration-models"
import type { ModelThinkingOption } from "@/lib/model-capabilities"

interface Props {
  kind: OrchestratorProvider
  choices: readonly SubagentModelChoice[]
  selected: readonly OrchestratorSelectedModel[]
  disabled: boolean
  loading: boolean
  initiallyExpanded: boolean
  onChange: (models: OrchestratorSelectedModel[]) => void
}

/** Move focus from a freshly opened menu surface to its slider. */
export function focusThinkingSlider(event: FocusEvent<HTMLElement>) {
  if (event.target === event.currentTarget)
    event.currentTarget.querySelector<HTMLElement>('[role="slider"]')?.focus()
}

/** The thinking slider shared by the panel and the composer model summary. */
export function OrchestrationThinkingPanel({
  options,
  effort,
  modelName,
  selectionKey,
  onChange,
}: {
  options: ReadonlyArray<ModelThinkingOption>
  effort: string
  modelName: string
  selectionKey: string
  onChange: (mode: string | null) => void
}) {
  const active = options.find((option) => option.mode === effort)
  return (
    <div
      onKeyDown={(event) => {
        if (event.key === "Tab") event.stopPropagation()
      }}
    >
      {!active && (
        <div className="px-2.5 pt-2 text-[11px] text-muted-foreground">
          <p>Saved effort “{effort}” is unavailable.</p>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onChange(null)}
          >
            Use Auto
          </Button>
        </div>
      )}
      <ThinkingEffortSlider
        options={options}
        thinkingMode={effort}
        defaultMode="auto"
        modelName={modelName}
        selectionKey={selectionKey}
        onSelect={(mode) => onChange(mode === "auto" ? null : mode)}
      />
    </div>
  )
}

/** Match the model picker's panel and highlights on Radix menus. */
export const ORCHESTRATION_MENU_CLASS = cn(
  MENU_PANEL,
  "**:data-[slot$=-item]:focus:bg-accent/50 **:data-[slot$=-item]:data-highlighted:bg-accent/50 **:data-[slot$=-trigger]:focus:bg-accent/50 **:data-[slot$=-trigger]:aria-expanded:bg-accent/50!"
)

const ROW_FOCUS =
  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"

/** Thinking chip beside a selected model; its flyout holds the slider. */
function ModelThinkingPicker({
  choice,
  selected,
  disabled,
  accountLabel,
  onChange,
}: {
  choice: SubagentModelChoice
  selected: OrchestratorSelectedModel
  disabled: boolean
  accountLabel: string
  onChange: (mode: string | null) => void
}) {
  const options = orchestrationThinkingOptions(choice)
  const effort = selected.reasoningEffort ?? "auto"
  const active = options.find((option) => option.mode === effort)
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger
        disabled={disabled}
        aria-label={`${choice.name} thinking${accountLabel}`}
        // The shared trigger appends a chevron; the chip reads as a value.
        className={cn(
          ROW_FOCUS,
          "h-7 max-w-[40%] shrink-0 cursor-pointer gap-1 rounded-[var(--radius)] px-1.5 text-[0.6875rem] font-medium motion-reduce:transition-none [&>svg:last-child]:hidden",
          reasoningColorClass(effort)
        )}
      >
        <ReasoningLevelIcon
          options={options}
          mode={effort}
          className="size-3.5"
        />
        <span className="truncate">{active?.label ?? effort}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent
          sideOffset={6}
          collisionPadding={12}
          aria-label={`${choice.name} thinking${accountLabel}`}
          className={cn(
            ORCHESTRATION_MENU_CLASS,
            "w-auto p-0 motion-reduce:animate-none"
          )}
          onFocus={focusThinkingSlider}
        >
          <OrchestrationThinkingPanel
            options={options}
            effort={effort}
            modelName={choice.name}
            selectionKey={orchestratorModelKey(choice.value)}
            onChange={onChange}
          />
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  )
}

/** A checkbox drawn on the model column; it follows the row's checked state. */
function ModelCheck() {
  return (
    <span
      aria-hidden="true"
      className="flex size-4 shrink-0 items-center justify-center"
    >
      <span className="flex size-3.5 items-center justify-center rounded-[4px] border border-muted-foreground/50 transition-colors group-data-[state=checked]/model:border-primary group-data-[state=checked]/model:bg-primary motion-reduce:transition-none">
        <CheckIcon
          strokeWidth={3}
          className="size-2.5 text-primary-foreground! opacity-0 group-data-[state=checked]/model:opacity-100"
        />
      </span>
    </span>
  )
}

const MODEL_ROW_CLASS = cn(
  ROW_FOCUS,
  "group/model min-h-8 min-w-0 flex-1 cursor-pointer gap-2 rounded-[var(--radius)] px-2 py-1 text-xs font-normal data-disabled:opacity-70 [&>[data-slot=dropdown-menu-checkbox-item-indicator]]:hidden"
)

/** Keep the group mounted when the first or last checkbox changes. */
export function OrchestrationProviderGroup({
  kind,
  choices,
  selected,
  disabled,
  loading,
  initiallyExpanded,
  onChange,
}: Props) {
  const countId = useId()
  const hasSelection = selected.length > 0
  const [expanded, setExpanded] = useState(initiallyExpanded || hasSelection)
  // The main switch picks a model before its group has been opened.
  useEffect(() => {
    if (hasSelection) setExpanded(true)
  }, [hasSelection])
  const label = ORCHESTRATOR_PROVIDER_LABELS[kind]
  const provider = builtinProviders.find(
    (candidate) => candidate.providerKind === kind
  )
  const selectedByKey = new Map(
    selected.map((model) => [orchestratorModelKey(model), model])
  )
  const availableModels = new Map(
    choices.map((choice) => [orchestratorModelKey(choice.value), choice.name])
  )
  const missing = loading
    ? []
    : selected.filter(
        (model) => !availableModels.has(orchestratorModelKey(model))
      )
  const summary =
    !expanded && hasSelection
      ? selected
          .map(
            (model) =>
              availableModels.get(orchestratorModelKey(model)) ?? model.modelId
          )
          .join(", ")
      : null
  const count = loading
    ? hasSelection
      ? `${selected.length} selected`
      : "Loading…"
    : hasSelection
      ? `${selected.length} of ${choices.length + missing.length} selected`
      : choices.length
        ? `${choices.length} ${choices.length === 1 ? "model" : "models"}`
        : "No models"
  const showNote = expanded && (loading || !choices.length)
  const allSelected =
    choices.length > 0 &&
    choices.every((choice) =>
      selectedByKey.has(orchestratorModelKey(choice.value))
    )
  const multipleAccounts =
    new Set([
      ...choices.map((choice) => choice.value.providerInstanceId),
      ...selected.map((model) => model.providerInstanceId),
    ]).size > 1
  function toggle(model: OrchestratorSelectedModel) {
    const key = orchestratorModelKey(model)
    onChange(
      selectedByKey.has(key)
        ? selected.filter((item) => orchestratorModelKey(item) !== key)
        : [...selected, model]
    )
  }
  return (
    <div>
      {/* Inspection stays available while editing is locked. */}
      <DropdownMenuItem
        aria-label={`${label} subagent models`}
        aria-describedby={countId}
        aria-expanded={expanded}
        onSelect={(event) => {
          event.preventDefault()
          setExpanded(!expanded)
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
            event.preventDefault()
            setExpanded(event.key === "ArrowRight")
          }
        }}
        className={cn(
          ROW_FOCUS,
          "min-h-8 cursor-pointer gap-2 rounded-[var(--radius)] px-2 py-1.5 text-left"
        )}
      >
        {provider && (
          <span
            aria-hidden="true"
            className="flex size-4 shrink-0 items-center justify-center"
          >
            <ProviderIcon provider={provider} className="size-4" />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.8125rem] leading-5 font-medium">
            {label}
          </span>
          {summary && (
            <span
              title={summary}
              className="block truncate text-[0.6875rem] leading-4 font-normal text-popover-foreground/75"
            >
              {summary}
            </span>
          )}
        </span>
        <span
          id={countId}
          className={cn(
            "shrink-0 text-[0.6875rem] font-normal tabular-nums",
            showNote && !hasSelection && "sr-only",
            hasSelection
              ? "text-popover-foreground"
              : "text-popover-foreground/70"
          )}
        >
          {count}
        </span>
        <ChevronRightIcon
          aria-hidden="true"
          className={cn(
            "size-3.5 text-popover-foreground/70 transition-transform duration-100 motion-reduce:transition-none",
            expanded && "rotate-90"
          )}
        />
      </DropdownMenuItem>
      {expanded && (
        <div role="group" aria-label={`${label} models`} className="pb-1 pl-6">
          {choices.length > 0 && (
            <div>
              <DropdownMenuItem
                disabled={disabled || loading}
                onSelect={(event) => {
                  event.preventDefault()
                  onChange(
                    allSelected
                      ? []
                      : choices.map(
                          (choice) =>
                            selectedByKey.get(
                              orchestratorModelKey(choice.value)
                            ) ?? choice.value
                        )
                  )
                }}
                className={cn(
                  ROW_FOCUS,
                  "min-h-7 cursor-pointer rounded-[var(--radius)] px-2 py-1 text-[0.6875rem] font-medium text-popover-foreground/75"
                )}
              >
                {allSelected ? "Clear selection" : "Select all"}
              </DropdownMenuItem>
            </div>
          )}
          {choices.map((choice) => {
            const key = orchestratorModelKey(choice.value)
            const selectedModel = selectedByKey.get(key)
            const accountLabel = multipleAccounts
              ? ` (${choice.provider.name})`
              : ""
            return (
              <div key={key} className="flex items-center gap-1">
                <DropdownMenuCheckboxItem
                  aria-label={`${choice.name}${accountLabel}`}
                  checked={Boolean(selectedModel)}
                  disabled={disabled || loading}
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={() => toggle(choice.value)}
                  className={MODEL_ROW_CLASS}
                >
                  <ModelCheck />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate" title={choice.name}>
                      {choice.name}
                    </span>
                    {multipleAccounts && (
                      <span className="block truncate text-[0.6875rem] text-popover-foreground/75">
                        {choice.provider.name}
                      </span>
                    )}
                  </span>
                </DropdownMenuCheckboxItem>
                {selectedModel && (
                  <ModelThinkingPicker
                    choice={choice}
                    selected={selectedModel}
                    accountLabel={accountLabel}
                    disabled={disabled || loading}
                    onChange={(reasoningEffort) =>
                      onChange(
                        selected.map((model) =>
                          orchestratorModelKey(model) === key
                            ? { ...model, reasoningEffort }
                            : model
                        )
                      )
                    }
                  />
                )}
              </div>
            )
          })}
          {missing.map((model) => (
            <div key={orchestratorModelKey(model)} className="flex">
              <DropdownMenuCheckboxItem
                aria-label={`Remove ${model.modelId}${multipleAccounts ? ` (${model.providerInstanceId})` : ""}`}
                checked
                disabled={disabled}
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={() => toggle(model)}
                className={MODEL_ROW_CLASS}
              >
                <ModelCheck />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{model.modelId}</span>
                  {multipleAccounts && (
                    <span className="block truncate text-[0.6875rem] text-popover-foreground/75">
                      {model.providerInstanceId}
                    </span>
                  )}
                  <span className="block text-[0.6875rem] text-popover-foreground/75">
                    Unavailable · remove selection
                  </span>
                </span>
              </DropdownMenuCheckboxItem>
            </div>
          ))}
          {showNote && (
            <p className="px-2 py-1.5 text-xs leading-4 text-popover-foreground/75">
              {loading
                ? "Loading supported models…"
                : `No supported models available. Connect ${label} in Settings.`}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
