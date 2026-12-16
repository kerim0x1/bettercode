import { useEffect, useId, useRef, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { MoleculesIcon } from "@hugeicons/core-free-icons"
import { ArrowUpRightIcon, Settings2Icon } from "lucide-react"
import {
  chatOrchestrationSchema,
  orchestrationForMain,
  orchestratorModelKey,
  orchestratorProviderSchema,
  isOrchestratorExcludedEffort,
  isOrchestratorMainProvider,
  type ChatOrchestration,
  type OrchestratorProvider,
  type OrchestratorSelectedModel,
} from "@betterc0de/schema"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu"
import { PromptInputButton } from "@/components/ai-elements/prompt-input"
import { ProviderIcon } from "@/components/provider-icon"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { ReasoningLevelIcon } from "./reasoning-level-icon"
import { reasoningColorClass } from "@/lib/reasoning-appearance"
import {
  getModelThinkingOptions,
  getThinkingModeLabel,
  type ModelThinkingOption,
} from "@/lib/model-capabilities"
import { cn } from "@/lib/utils"
import { builtinProviders } from "@/lib/builtin-providers"
import { modelIconProvider } from "@/lib/model-vendor-logo"
import type { UiProvider } from "@/lib/provider-types"
import {
  subagentModelChoices,
  selectedSubagentModels,
  orchestrationThinkingOptions,
  orchestrationWithModels,
  type SubagentModelChoice,
} from "@/lib/orchestration-models"
import {
  ORCHESTRATION_MENU_CLASS,
  OrchestrationProviderGroup,
  OrchestrationThinkingPanel,
  focusThinkingSlider,
} from "./orchestration-model-menu"
import { MENU_HEADING } from "@/components/ui/menu-chrome"
import { useChatStore } from "@/lib/chat-store"
import { openSettingsTab } from "@/lib/chat-commands/settings-actions"
import { useSettingsStore } from "@/lib/settings-store"
import { isWorkerThread } from "@/lib/worker-chats"
import { isRemoteRuntime } from "@/services/backend/runtime"
import {
  ORCHESTRATION_OFF,
  savedOrchestration,
  useOrchestrationDraft,
} from "@/lib/orchestration-composer-store"
import {
  getOrchestratorStatus,
  stopOrchestrator,
} from "@/services/backend/orchestratorApi"
import type { ComposerFooterProps } from "./chat-composer-types"

type Props = Pick<
  ComposerFooterProps,
  | "threadId"
  | "providers"
  | "currentProvider"
  | "currentModelName"
  | "isStreaming"
>

function useSelection(
  threadId: Props["threadId"],
  mainProvider: Props["currentProvider"]
) {
  const saved = useChatStore((state) =>
    threadId ? state.settingsByThread[threadId]?.orchestration : undefined
  )
  const draft = useOrchestrationDraft((state) => state.selection)
  const enabled = useSettingsStore((state) => state.orchestratorEnabled)
  const remote = isRemoteRuntime()
  const pool =
    remote || !enabled
      ? ORCHESTRATION_OFF
      : threadId
        ? savedOrchestration(saved)
        : draft
  return {
    enabled,
    remote,
    custom: pool.enabled,
    selection: orchestrationForMain(pool, mainProvider?.providerKind),
  }
}

/** One write path for the panel and the composer model summary. */
function useOrchestrationEditor(
  threadId: Props["threadId"],
  isStreaming: Props["isStreaming"]
) {
  const worker = useChatStore((state) =>
    Boolean(
      threadId &&
      isWorkerThread(
        state.threads.find((thread) => thread.id === threadId),
        state.settingsByThread[threadId]
      )
    )
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mutation = useRef(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const locked = busy || isStreaming || worker
  async function change(next: ChatOrchestration) {
    if (mutation.current || locked) return
    mutation.current = true
    setBusy(true)
    setError(null)
    try {
      if (next.enabled && next.models && next.models.length > 128)
        throw new Error("Select at most 128 subagent models.")
      next = chatOrchestrationSchema.parse(next)
      if (next.enabled && !useSettingsStore.getState().orchestratorEnabled)
        await useSettingsStore.getState().update({ orchestrator_enabled: true })
      if (!next.enabled && threadId) {
        const session = await getOrchestratorStatus(threadId)
        if (session?.status === "ready") await stopOrchestrator(threadId)
      }
      if (threadId)
        useChatStore
          .getState()
          .setThreadSetting(threadId, "orchestration", next)
      else useOrchestrationDraft.getState().set(next)
    } catch (failure) {
      if (mounted.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Could not update orchestration."
        )
    } finally {
      mutation.current = false
      if (mounted.current) setBusy(false)
    }
  }
  return { worker, busy, error, locked, change }
}

// Add opens the existing picker with a provider expanded. The user still
// explicitly chooses a model before any delegation setting changes.
export function useDelegatePicker() {
  const [panel, setPanel] = useState<OrchestratorProvider | "all" | null>(null)
  return {
    open: !!panel,
    onOpenChange: (open: boolean) => setPanel(open ? "all" : null),
    provider: panel && panel !== "all" ? panel : undefined,
    show: (kind: OrchestratorProvider) => setPanel(kind),
  }
}

export function ComposerOrchestrationMenu({
  picker,
  threadId,
  providers,
  currentProvider,
  currentModelName,
  selectedModel,
  isStreaming,
  chatMode = "agent",
  planFollowUpActive,
}: Props & {
  picker?: ReturnType<typeof useDelegatePicker>
  selectedModel?: string
  chatMode?: string
  planFollowUpActive?: boolean
}) {
  const titleId = useId()
  const descriptionId = useId()
  const { enabled, remote, custom, selection } = useSelection(
    threadId,
    currentProvider
  )
  const { worker, busy, error, locked, change } = useOrchestrationEditor(
    threadId,
    isStreaming
  )
  const mainKind = currentProvider?.providerKind
  const supported = isOrchestratorMainProvider(mainKind)
  const direct = chatMode === "agent" && !planFollowUpActive
  const mode =
    !enabled || !supported || worker || remote
      ? "Off"
      : custom
        ? "Custom"
        : direct
          ? "Auto"
          : "Off"
  const choices = subagentModelChoices(providers, mainKind)
  const selectedModels = selectedSubagentModels(selection, choices)
  const groups = orchestratorProviderSchema.options
    .filter((kind) => kind !== mainKind)
    .map((kind) => ({
      kind,
      choices: choices.filter((choice) => choice.value.providerKind === kind),
      selected: selectedModels.filter((model) => model.providerKind === kind),
      loading: providers.some(
        (provider) =>
          provider.providerKind === kind && provider.modelsReady === false
      ),
    }))
  const firstAvailable = groups.find((group) => group.choices.length)
    ?.choices[0]
  const showTotal = groups.filter((group) => group.selected.length).length > 1
  const lead = currentModelName || currentProvider?.name || "No model selected"
  let status: string
  if (busy) status = "Saving selection…"
  else if (worker) status = "Workers cannot delegate further."
  else if (remote) status = "Manage sub-agents in the desktop app."
  else if (!supported)
    status = currentProvider
      ? "This model can’t delegate here. Use Claude Code, Codex, Grok CLI or Antigravity."
      : "Choose Claude Code, Codex, Grok CLI or Antigravity in the model picker."
  else if (isStreaming)
    status = "You can edit the selection after this turn finishes."
  else if (custom && !selection.enabled)
    status =
      "Your selected models use the main provider. Choose another provider or switch to Auto."
  else if (!custom && !direct)
    status = "Auto is available for messages you send in Agent mode."
  else if (mode === "Auto")
    status =
      "The main agent can start BetterC0de sub-agents when your request needs them."
  else if (mode === "Custom")
    status = "The main agent can delegate only to the models you select here."
  else
    status =
      "Selecting models enables orchestration for all chats. Use Settings for Auto."
  const catalogHint =
    !firstAvailable && supported && !remote && !worker
      ? groups.some((group) => group.loading)
        ? "Loading subagent models…"
        : "Connect another provider in Settings to choose custom models."
      : null
  return (
    <DropdownMenu
      modal={false}
      open={picker?.open}
      onOpenChange={picker?.onOpenChange}
    >
      <DropdownMenuTrigger asChild>
        <PromptInputButton
          size={mode === "Off" ? "icon-xs" : "xs"}
          tooltip={{
            content: (
              <span className="grid max-w-60 gap-0.5 py-0.5 text-xs leading-4">
                <span className="font-semibold">Orchestration · {mode}</span>
                <span className="text-pretty">{status}</span>
              </span>
            ),
          }}
          aria-label={`Orchestration: ${mode}`}
          className={cn(
            "shrink-0 rounded-md text-muted-foreground motion-reduce:transition-none",
            mode !== "Off" && "gap-1.5 px-1 text-foreground"
          )}
        >
          <OrchestrationIcon className="size-4" />
          {mode !== "Off" && (
            <span
              aria-hidden="true"
              className="hidden text-xs font-medium @min-[46rem]:inline"
            >
              {mode}
            </span>
          )}
        </PromptInputButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={20}
        collisionPadding={12}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        aria-busy={busy}
        className={cn(
          ORCHESTRATION_MENU_CLASS,
          "max-h-[min(520px,var(--radix-dropdown-menu-content-available-height))] w-80 max-w-[calc(100vw-24px)] overflow-y-auto overscroll-contain motion-reduce:animate-none"
        )}
      >
        <div className="flex items-center gap-2 px-2 py-1">
          <OrchestrationIcon className="size-4 shrink-0" />
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <h2
              id={titleId}
              className="text-[0.8125rem] leading-5 font-semibold"
            >
              Orchestration
            </h2>
            <span className="text-[0.6875rem] leading-4 text-popover-foreground/70">
              Experimental
            </span>
          </div>
          <span className="ml-auto rounded-md bg-popover-foreground/10 px-1.5 py-0.5 text-[0.6875rem] font-medium">
            {mode}
          </span>
        </div>
        <div
          id={descriptionId}
          className="my-1 rounded-lg border border-border/60 bg-popover-foreground/5 p-2.5"
        >
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="shrink-0">
              {currentProvider ? (
                <ProviderIcon
                  provider={modelIconProvider(currentProvider, {
                    id: selectedModel ?? currentModelName,
                    name: currentModelName,
                  })}
                  className="size-4"
                />
              ) : (
                <OrchestrationIcon className="size-4" />
              )}
            </span>
            <span
              className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium"
              title={lead}
            >
              {lead}
            </span>
            <span className="shrink-0 text-[0.6875rem] text-popover-foreground/75">
              Main agent
            </span>
          </div>
          <p
            role="status"
            className="mt-1.5 text-xs leading-4 text-pretty text-popover-foreground/80"
          >
            {status}
          </p>
          {error && (
            <p
              role="alert"
              className="mt-1 text-xs leading-4 wrap-anywhere text-destructive"
            >
              {error}
            </p>
          )}
        </div>
        <DropdownMenuCheckboxItem
          aria-label="Use custom models"
          checked={custom}
          disabled={
            locked || remote || (!custom && (!supported || !firstAvailable))
          }
          className="my-0.5 cursor-pointer px-2 py-1.5 text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&>[data-slot=dropdown-menu-checkbox-item-indicator]]:hidden"
          onSelect={(event) => event.preventDefault()}
          onCheckedChange={(checked) => {
            if (!checked) void change({ enabled: false })
            else if (firstAvailable)
              void change(orchestrationWithModels([firstAvailable.value]))
          }}
        >
          Use custom models
          <span
            aria-live="polite"
            className={cn(
              "text-[0.6875rem] font-normal text-popover-foreground/70 tabular-nums",
              !showTotal && "sr-only"
            )}
          >
            {selectedModels.length > 0 && `${selectedModels.length} selected`}
          </span>
          <span
            aria-hidden="true"
            className={cn(
              "ml-auto flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors motion-reduce:transition-none",
              custom ? "bg-primary" : "bg-popover-foreground/45"
            )}
          >
            <span
              className={cn(
                "size-3 rounded-full shadow-sm transition-transform motion-reduce:transition-none",
                custom
                  ? "translate-x-3 bg-primary-foreground"
                  : "bg-popover dark:bg-popover-foreground"
              )}
            />
          </span>
        </DropdownMenuCheckboxItem>
        {catalogHint && (
          <p
            role="status"
            className="px-2 pb-1 text-xs leading-4 text-pretty text-popover-foreground/75"
          >
            {catalogHint}
          </p>
        )}
        {groups.map((group) => (
          <OrchestrationProviderGroup
            key={group.kind}
            {...group}
            initiallyExpanded={picker?.provider === group.kind}
            disabled={locked || remote || !supported}
            onChange={(models) =>
              void change(
                orchestrationWithModels([
                  ...selectedModels.filter(
                    (model) => model.providerKind !== group.kind
                  ),
                  ...models,
                ])
              )
            }
          />
        ))}
        {!remote && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="cursor-pointer px-2 text-xs text-popover-foreground/75 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onSelect={() => openSettingsTab("experimental")}
            >
              <Settings2Icon aria-hidden="true" />
              {enabled ? "Orchestration settings" : "Enable Auto in Settings"}
              <ArrowUpRightIcon aria-hidden="true" className="ml-auto" />
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

type SummaryModel = {
  key: string
  selected: OrchestratorSelectedModel
  /** Absent when the account or model is not currently available. */
  choice: SubagentModelChoice | undefined
  name: string
  accountName: string
  provider: UiProvider | undefined
  effort: string
  effortLabel: string
  options: ReadonlyArray<ModelThinkingOption>
}

function describeModel(
  selected: OrchestratorSelectedModel,
  providers: readonly UiProvider[],
  choices: readonly SubagentModelChoice[]
): SummaryModel {
  const key = orchestratorModelKey(selected)
  const choice = choices.find(
    (candidate) => orchestratorModelKey(candidate.value) === key
  )
  // Resolve against the selected account, including cached catalogs while
  // discovery runs. Never borrow another account's model name.
  const account = providers.find(
    (candidate) =>
      candidate.providerKind === selected.providerKind &&
      candidate.providerInstanceId === selected.providerInstanceId
  )
  const provider = account?.logo
    ? account
    : builtinProviders.find(
        (candidate) => candidate.providerKind === selected.providerKind
      )
  const name =
    choice?.name ??
    account?.models.find((model) => model.id === selected.modelId)?.name ??
    selected.modelId
  const effort = selected.reasoningEffort ?? "auto"
  const options = choice
    ? orchestrationThinkingOptions(choice)
    : [
        { mode: "auto", label: "Auto" },
        ...getModelThinkingOptions(
          account ?? provider,
          selected.modelId
        ).filter(
          (option) =>
            option.mode !== null &&
            option.mode !== "auto" &&
            !isOrchestratorExcludedEffort(option.mode)
        ),
      ]
  return {
    key,
    selected,
    choice,
    name,
    accountName: account?.name ?? selected.providerInstanceId,
    provider:
      provider && modelIconProvider(provider, { id: selected.modelId, name }),
    effort,
    effortLabel:
      effort === "auto"
        ? "Auto"
        : (options.find((option) => option.mode === effort)?.label ??
          getThinkingModeLabel(account ?? provider, selected.modelId, effort) ??
          effort),
    options,
  }
}

/** Entries shown before the rest of the row collapses into a count. */
const SUMMARY_LIMIT = 5
/** Keep the provider, model and its effort control in one focus target. */
const SUMMARY_ENTRY_CLASS =
  "inline-flex h-7 min-w-0 items-center gap-1.5 rounded-lg border border-border/70 bg-background/50 px-2 text-xs font-medium text-foreground transition-colors hover:border-foreground/20 hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring data-[state=open]:bg-accent motion-reduce:transition-none"
const SUMMARY_TOOLTIP_CLASS =
  "flex-col items-start gap-1.5 rounded-lg border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md motion-reduce:animate-none [&>span>svg]:bg-popover [&>span>svg]:fill-popover"

function ProviderLogo({ provider }: { provider: UiProvider | undefined }) {
  if (!provider) return null
  return (
    <span
      aria-hidden="true"
      className="flex size-3.5 shrink-0 items-center justify-center"
    >
      <ProviderIcon provider={provider} className="size-3.5" />
    </span>
  )
}

function ThinkingLevel({ model }: { model: SummaryModel }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium",
        reasoningColorClass(model.effort)
      )}
    >
      <ReasoningLevelIcon
        options={model.options}
        mode={model.effort}
        className="size-4"
      />
      <span>{model.effortLabel}</span>
    </span>
  )
}

type SummaryEditing = {
  locked: boolean
  lockedReason: string
  error: string | null
  onEffort: (model: SummaryModel, effort: string | null) => void
}

function SummaryThinkingContent({
  model,
  editing,
}: {
  model: SummaryModel
  editing: SummaryEditing
}) {
  return (
    <>
      {model.choice && !editing.locked ? (
        <OrchestrationThinkingPanel
          options={model.options}
          effort={model.effort}
          modelName={model.name}
          selectionKey={model.key}
          onChange={(effort) => editing.onEffort(model, effort)}
        />
      ) : (
        <p className="max-w-56 px-3 py-2.5 text-[11px] leading-4 text-muted-foreground">
          {model.choice
            ? editing.lockedReason
            : "This model is unavailable. Edit the selection under Orchestration."}
        </p>
      )}
      {editing.error && (
        <p
          role="alert"
          className="max-w-56 px-3 pb-2.5 text-[11px] text-destructive"
        >
          {editing.error}
        </p>
      )}
    </>
  )
}

/** Hover or focus shows the thinking level; a click opens its slider. */
function SummaryEntry({
  model,
  editing,
}: {
  model: SummaryModel
  editing: SummaryEditing
}) {
  const [hinted, setHinted] = useState(false)
  const [open, setOpen] = useState(false)
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <Tooltip
        delayDuration={150}
        open={hinted && !open}
        onOpenChange={setHinted}
      >
        <DropdownMenuTrigger asChild>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={`${model.name}, ${model.accountName}`}
              className={SUMMARY_ENTRY_CLASS}
            >
              {model.provider && (
                <span
                  aria-hidden="true"
                  className="flex size-4 items-center justify-center"
                >
                  <ProviderIcon provider={model.provider} className="size-4" />
                </span>
              )}
              <span className="max-w-36 truncate">{model.name}</span>
              <span
                aria-hidden="true"
                className="flex shrink-0 text-muted-foreground"
              >
                <ReasoningLevelIcon
                  options={model.options}
                  mode={model.effort}
                  className="size-4"
                />
              </span>
            </button>
          </TooltipTrigger>
        </DropdownMenuTrigger>
        <TooltipContent
          side="top"
          sideOffset={8}
          collisionPadding={12}
          className={SUMMARY_TOOLTIP_CLASS}
        >
          <span className="max-w-64 text-[11px] font-medium break-words">
            {model.name}
          </span>
          <span className="flex w-full items-center justify-between gap-4">
            <span className="text-[10px] text-muted-foreground">Thinking</span>
            <ThinkingLevel model={model} />
          </span>
          {model.effort === "auto" && (
            <span className="text-[10px] text-muted-foreground">
              Provider default
            </span>
          )}
          {model.choice && !editing.locked && (
            <span className="text-[10px] text-muted-foreground">
              Click to adjust
            </span>
          )}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        aria-label={`${model.name} thinking`}
        className={cn(
          ORCHESTRATION_MENU_CLASS,
          "w-auto p-0 motion-reduce:animate-none"
        )}
        onFocus={focusThinkingSlider}
      >
        <SummaryThinkingContent model={model} editing={editing} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The collapsed rest of the row: a count that lists and edits them. */
function SummaryOverflow({
  models,
  editing,
}: {
  models: SummaryModel[]
  editing: SummaryEditing
}) {
  const [hinted, setHinted] = useState(false)
  const [open, setOpen] = useState(false)
  const label = `${models.length} more ${models.length === 1 ? "model" : "models"}`
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <Tooltip
        delayDuration={150}
        open={hinted && !open}
        onOpenChange={setHinted}
      >
        <DropdownMenuTrigger asChild>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={label}
              className={SUMMARY_ENTRY_CLASS}
            >
              <span className="text-[11px] font-semibold text-muted-foreground tabular-nums">
                +{models.length}
              </span>
            </button>
          </TooltipTrigger>
        </DropdownMenuTrigger>
        <TooltipContent
          side="top"
          sideOffset={8}
          collisionPadding={12}
          className={cn(SUMMARY_TOOLTIP_CLASS, "w-64 items-stretch")}
        >
          <span className="text-[10px] text-muted-foreground">{label}</span>
          {models.map((model) => (
            <span key={model.key} className="flex items-center gap-2">
              <ProviderLogo provider={model.provider} />
              <span className="min-w-0 flex-1 truncate text-[11px] font-medium">
                {model.name}
              </span>
              <ThinkingLevel model={model} />
            </span>
          ))}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        className={cn(
          ORCHESTRATION_MENU_CLASS,
          "max-h-[min(340px,var(--radix-dropdown-menu-content-available-height))] w-[260px] max-w-[calc(100vw-24px)] overflow-y-auto motion-reduce:animate-none"
        )}
      >
        <DropdownMenuLabel className={MENU_HEADING}>{label}</DropdownMenuLabel>
        {models.map((model) => (
          <DropdownMenuSub key={model.key}>
            <DropdownMenuSubTrigger
              aria-label={`${model.name} thinking`}
              className="h-8 gap-2 rounded-[var(--radius)] px-2 text-[12px] font-normal"
            >
              <ProviderLogo provider={model.provider} />
              <span className="min-w-0 flex-1 truncate">{model.name}</span>
              <ThinkingLevel model={model} />
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent
                sideOffset={6}
                collisionPadding={12}
                aria-label={`${model.name} thinking`}
                className={cn(
                  ORCHESTRATION_MENU_CLASS,
                  "w-auto p-0 motion-reduce:animate-none"
                )}
                onFocus={focusThinkingSlider}
              >
                <SummaryThinkingContent model={model} editing={editing} />
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The selected models and their thinking controls share a wrapping row
 * above the composer footer.
 */
export function ComposerOrchestrationBadge({
  threadId,
  currentProvider,
  providers,
  isStreaming,
}: Pick<Props, "threadId" | "currentProvider" | "providers" | "isStreaming">) {
  const { selection } = useSelection(threadId, currentProvider)
  const { worker, error, change } = useOrchestrationEditor(
    threadId,
    isStreaming
  )
  if (!selection.enabled) return null
  const choices = subagentModelChoices(providers, currentProvider?.providerKind)
  const selectedModels = selectedSubagentModels(selection, choices)
  const models = selectedModels.map((selected) =>
    describeModel(selected, providers, choices)
  )
  const loading = selection.providers.some((kind) =>
    providers.some(
      (provider) =>
        provider.providerKind === kind && provider.modelsReady === false
    )
  )
  // Saving never swaps the open slider for a note; overlapping writes are
  // dropped by the editor instead.
  const editing: SummaryEditing = {
    locked: worker || isStreaming,
    lockedReason: worker
      ? "Workers cannot change delegation."
      : "You can adjust thinking after this turn finishes.",
    error,
    onEffort: (model, reasoningEffort) =>
      void change(
        orchestrationWithModels(
          selectedModels.map((selected) =>
            orchestratorModelKey(selected) === model.key
              ? { ...selected, reasoningEffort }
              : selected
          )
        )
      ),
  }
  const collapsed = models.length > SUMMARY_LIMIT
  const visible = collapsed ? models.slice(0, SUMMARY_LIMIT - 1) : models
  const hidden = collapsed ? models.slice(SUMMARY_LIMIT - 1) : []
  return (
    <div
      role="group"
      aria-label="Orchestration enabled"
      className="@container flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 pt-2.5 pb-1"
    >
      <div className="flex items-center gap-1.5 text-xs leading-4">
        <OrchestrationIcon className="size-4 text-muted-foreground" />
        <span className="font-medium text-foreground @max-[26rem]:sr-only">
          Orchestration
        </span>
        <span className={models.length ? "sr-only" : "text-muted-foreground"}>
          {models.length
            ? `${models.length} ${models.length === 1 ? "model" : "models"}`
            : loading
              ? "Loading selected models…"
              : "No models available"}
        </span>
      </div>
      {models.length > 0 && (
        <div
          role="list"
          aria-label="Selected agent models"
          className="flex min-w-0 flex-1 [flex-basis:min-content] flex-wrap items-center gap-1.5"
        >
          {visible.map((model) => (
            <div
              role="listitem"
              key={model.key}
              className="flex max-w-full min-w-0"
            >
              <SummaryEntry model={model} editing={editing} />
            </div>
          ))}
          {hidden.length > 0 && (
            <div role="listitem" className="flex">
              <SummaryOverflow models={hidden} editing={editing} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Orchestration's own mark: a lead node linked to the models it delegates to. */
function OrchestrationIcon({ className }: { className?: string }) {
  return (
    <HugeiconsIcon
      icon={MoleculesIcon}
      strokeWidth={2}
      aria-hidden="true"
      className={className}
    />
  )
}
