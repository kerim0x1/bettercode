import {
  anthropicSupportsAdaptiveThinking,
  DEFAULT_COMMIT_MESSAGE_MODELS,
  modelSelectionSchema,
  parseAnthropicModelId,
  type ModelSelection,
  type ProviderInstanceConfig,
  type ProviderOptionSelection,
} from "@betterc0de/schema"
import {
  commitMessageCliProviderForDriver,
  type CommitMessageCliProvider,
} from "@betterc0de/schema/git-commit-message"
import { HttpError } from "../errors"
import { logger } from "../observability/logger"
import type { Settings } from "../settings/schema"
import { deriveProviderInstanceConfigs } from "../provider/runtime/ProviderInstanceManager"
import type { NativeTextGenerator } from "./native-text-generation"
import {
  buildCommitMessagePrompt,
  normalizeGeneratedCommitMessage,
  type CommitMessageGenerationResult,
  type CommitMessagePromptInput,
} from "./text-generation"

export const COMMIT_MESSAGE_TIMEOUT_MS = 180_000
export const COMMIT_MESSAGE_CLI_TIMEOUT_MS = 90_000

const MAX_MODEL_ATTEMPTS_PER_INSTANCE = 3

/**
 * Current small/balanced CLI fallback models used only when a CLI rejects its
 * primary model id (for example after an account migrates generations or runs
 * on a plan without the default slug). Ordered newest/cheapest-first.
 */
const CODEX_FALLBACK_MODELS = [
  "gpt-6-luna",
  "gpt-5.6-luna",
  "gpt-5.4-mini",
  "gpt-5.4",
] as const

const CLAUDE_FALLBACK_MODELS = [
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
  "claude-sonnet-5",
  "claude-haiku-4-5",
  "claude-sonnet-4-6",
  "sonnet",
] as const

const CURSOR_FALLBACK_MODELS = ["composer-2", "auto"] as const

const CLI_PROVIDER_LABELS: Readonly<Record<CommitMessageCliProvider, string>> =
  {
    codex: "Codex CLI",
    claude: "Claude CLI",
    cursor: "Cursor CLI",
    antigravity: "Antigravity CLI",
    "grok-cli": "Grok CLI",
  }

export type CommitGenerationFailureKind =
  | "not_installed"
  | "auth"
  | "model_unsupported"
  | "option_unsupported"
  | "rate_limit"
  | "timeout"
  | "incomplete"
  | "shutdown"
  | "unavailable"

interface CandidateFailure {
  readonly providerLabel: string
  readonly model: string
  readonly kind: CommitGenerationFailureKind
}

interface ResolvedInstanceCandidate {
  readonly config: ProviderInstanceConfig
  readonly provider: CommitMessageCliProvider
  readonly selection: ModelSelection
  readonly fallbackModels: ReadonlyArray<string>
}

export interface GenerateCommitMessageDeps {
  readonly settings: Settings
  readonly nativeTextGeneration: NativeTextGenerator
  readonly input: CommitMessagePromptInput
}

export function resolveCommitMessageModelSelections(
  settings: Settings,
  explicit?: ModelSelection | null
): ModelSelection[] {
  return resolveCommitMessagePlan(settings, explicit).map(
    (entry) => entry.selection
  )
}

export async function generateCommitMessageWithCli(
  deps: GenerateCommitMessageDeps
): Promise<CommitMessageGenerationResult> {
  const { settings, nativeTextGeneration, input } = deps
  const { prompt, schemaName } = buildCommitMessagePrompt(input)
  const plan = resolveCommitMessagePlan(settings, input.modelSelection)

  if (plan.length === 0) {
    throw new HttpError(
      422,
      "Enable Codex CLI or Claude CLI (or configure Cursor, Antigravity, or Grok CLI) in Providers to generate a commit summary. Your draft was kept.",
      "commit_generation_unavailable"
    )
  }

  const deadline = Date.now() + COMMIT_MESSAGE_TIMEOUT_MS
  const failures: CandidateFailure[] = []

  for (const candidate of plan) {
    if (Date.now() >= deadline) {
      failures.push({
        providerLabel: displayLabelForCandidate(candidate),
        model: candidate.selection.model,
        kind: "timeout",
      })
      break
    }

    const providerLabel = displayLabelForCandidate(candidate)
    const models = [
      candidate.selection.model,
      ...candidate.fallbackModels,
    ].slice(0, MAX_MODEL_ATTEMPTS_PER_INSTANCE)
    for (const model of models) {
      let selection =
        model === candidate.selection.model
          ? candidate.selection
          : buildCandidateSelection(
              candidate.config.instanceId,
              candidate.provider,
              model
            )
      // Retry an incompatible option once without it. Only a rejected
      // model ID warrants trying the next model on this same account.
      let kind: CommitGenerationFailureKind = "unavailable"
      for (let attempt = 0; attempt < 2; attempt++) {
        const remaining = deadline - Date.now()
        if (remaining <= 0) {
          kind = "timeout"
          break
        }
        try {
          const result = await nativeTextGeneration.run({
            settings,
            cwd: input.cwd,
            modelSelection: selection,
            prompt,
            schemaName,
            timeoutMs: Math.min(COMMIT_MESSAGE_CLI_TIMEOUT_MS, remaining),
          })
          if (result === null) {
            kind = "unavailable"
            break
          }
          return normalizeGeneratedCommitMessage(result, {
            includeBranch: input.includeBranch,
          })
        } catch (error) {
          kind = classifyCommitGenerationError(error)
          logger.warn(
            {
              failureKind: kind,
              providerInstanceId: selection.instanceId,
              model: safePublicModelLabel(model),
            },
            "Commit summary CLI attempt failed"
          )
          if (kind === "option_unsupported" && selection.options?.length) {
            selection = { instanceId: selection.instanceId, model }
            continue
          }
          break
        }
      }
      failures.push({ providerLabel, model, kind })
      if (kind === "shutdown") throw buildCommitGenerationFailureError(failures)
      if (kind !== "model_unsupported") break
    }
  }

  throw buildCommitGenerationFailureError(failures)
}

export function classifyCommitGenerationError(
  error: unknown
): CommitGenerationFailureKind {
  if (
    error instanceof HttpError &&
    error.code === "commit_generation_invalid"
  ) {
    return "incomplete"
  }
  const code =
    typeof error === "object" && error !== null
      ? String((error as { code?: unknown }).code ?? "").toUpperCase()
      : ""
  if (
    code === "NATIVE_TEXT_GENERATION_SHUTDOWN" ||
    code === "NATIVE_TEXT_GENERATION_ADMISSION_CLOSED"
  ) {
    return "shutdown"
  }
  if (
    code === "NATIVE_TEXT_GENERATION_QUEUE_FULL" ||
    code === "NATIVE_TEXT_GENERATION_CLEANUP_BACKLOG_FULL"
  ) {
    return "rate_limit"
  }
  if (code === "NATIVE_TEXT_GENERATION_INVALID_EFFORT") {
    return "option_unsupported"
  }
  if (code === "ENOENT") {
    return "not_installed"
  }

  const message = (
    error instanceof Error ? error.message : String(error ?? "")
  ).toLowerCase()

  if (
    /\b(?:shutting down|not accepting new work|cancelled during shutdown)\b/.test(
      message
    )
  ) {
    return "shutdown"
  }
  if (/\b(?:timed out|timeout|etimedout)\b/.test(message)) {
    return "timeout"
  }
  if (
    /\b(?:unknown option|unrecognized option|invalid option|unexpected argument|unsupported|invalid)\b/.test(
      message
    ) &&
    /(?:--effort|model_reasoning_effort|reasoning[_ -]?effort|thought[_ -]?level|\beffort\b)/.test(
      message
    )
  ) {
    return "option_unsupported"
  }
  if (
    /\b(?:model_not_found|unsupported_model|invalid_model|unknown model|unsupported model|invalid model|model not found|model is not available|not enabled for your account|no access to (?:the )?model)\b/.test(
      message
    ) ||
    (/\bmodel\b/.test(message) &&
      /\b(?:does not exist|not found|not supported|not available|unavailable for your|deprecated|retired|invalid|unknown)\b/.test(
        message
      ))
  ) {
    return "model_unsupported"
  }
  if (
    /\b(?:not logged in|log in|sign in|login required|authentication|unauthenticated|unauthorized|invalid api key|missing api key|credentials|token expired|invalid_api_key|401|403)\b/.test(
      message
    )
  ) {
    return "auth"
  }
  if (
    /\b(?:rate limit|rate_limit|usage limit|quota|too many requests|overloaded|429|capacity|queue is full)\b/.test(
      message
    )
  ) {
    return "rate_limit"
  }
  if (
    /\b(?:enoent|not installed|not recognized as an internal or external command|command not found|no such file or directory|cli is unavailable|cli not found)\b/.test(
      message
    )
  ) {
    return "not_installed"
  }
  return "unavailable"
}

function resolveCommitMessagePlan(
  settings: Settings,
  explicit?: ModelSelection | null
): ResolvedInstanceCandidate[] {
  const configs = deriveProviderInstanceConfigs(settings)
  const explicitSelection = normalizeModelSelection(explicit)
  const storedSelection = readStoredTextGenerationModelSelection(settings)

  const explicitTarget = resolveTargetedConfig(configs, explicitSelection)
  const storedTarget = resolveTargetedConfig(configs, storedSelection)
  const preferredInstanceId =
    explicitTarget?.config.instanceId ?? storedTarget?.config.instanceId ?? null

  const eligible: ResolvedInstanceCandidate[] = []

  for (const config of configs) {
    if (config.enabled === false) continue
    const provider = commitMessageCliProviderForDriver(config.driver)
    if (!provider) continue

    const explicitForInstance =
      explicitTarget?.config.instanceId === config.instanceId
        ? explicitTarget.selection
        : null
    const storedForInstance =
      storedTarget?.config.instanceId === config.instanceId
        ? storedTarget.selection
        : null
    const customModels = readCompatibleCustomModels(config, provider)

    const resolvedModels = resolveModelsForInstance(
      settings,
      provider,
      explicitForInstance,
      storedForInstance,
      customModels
    )
    if (!resolvedModels) continue

    const preferredOptions =
      explicitForInstance &&
      explicitForInstance.model.trim() === resolvedModels.primary
        ? explicitForInstance.options
        : undefined

    eligible.push({
      config,
      provider,
      selection: buildCandidateSelection(
        config.instanceId,
        provider,
        resolvedModels.primary,
        preferredOptions
      ),
      fallbackModels: resolvedModels.fallbacks,
    })
  }

  eligible.sort(
    (a, b) =>
      Number(b.config.instanceId === preferredInstanceId) -
      Number(a.config.instanceId === preferredInstanceId)
  )

  return eligible
}

function resolveModelsForInstance(
  settings: Settings,
  provider: CommitMessageCliProvider,
  explicit: ModelSelection | null,
  stored: ModelSelection | null,
  customModels: ReadonlyArray<string>
): { primary: string; fallbacks: string[] } | null {
  const explicitModel =
    explicit && !looksClearlyIncompatibleWithCli(provider, explicit.model)
      ? explicit.model.trim()
      : null
  const storedModel =
    stored && !looksClearlyIncompatibleWithCli(provider, stored.model)
      ? stored.model.trim()
      : null

  if (provider === "codex" || provider === "claude") {
    const defaultModel = DEFAULT_COMMIT_MESSAGE_MODELS[provider]
    const configuredModel = configuredCommitCliModel(settings, provider)
    const hasCustomConfigured =
      configuredModel !== null && configuredModel !== defaultModel

    let primary: string
    if (hasCustomConfigured) {
      primary = configuredModel
    } else if (
      explicitModel &&
      !isExpensiveChatModel(provider, explicitModel)
    ) {
      primary = explicitModel
    } else {
      primary = defaultModel
    }

    const baseFallbacks =
      provider === "codex" ? CODEX_FALLBACK_MODELS : CLAUDE_FALLBACK_MODELS
    const fallbacks = dedupeModels(primary, [
      ...(configuredModel ? [configuredModel] : []),
      ...(explicitModel && !isExpensiveChatModel(provider, explicitModel)
        ? [explicitModel]
        : []),
      ...baseFallbacks,
      ...(storedModel ? [storedModel] : []),
      ...(explicitModel ? [explicitModel] : []),
      ...customModels,
    ])
    return { primary, fallbacks }
  }

  // ACP CLIs (Cursor, Antigravity, Grok CLI) have account-scoped discovered
  // models: include them when targeted by the caller/settings or configured
  // with custom models, so unused default-enabled CLIs are never probed blindly.
  const primary = explicitModel ?? storedModel ?? customModels[0] ?? null
  if (!primary) return null

  const baseFallbacks =
    provider === "cursor" ? CURSOR_FALLBACK_MODELS : ([] as const)
  const fallbacks = dedupeModels(primary, [
    ...(storedModel ? [storedModel] : []),
    ...baseFallbacks,
    ...customModels,
  ])
  return { primary, fallbacks }
}

function buildCandidateSelection(
  instanceId: string,
  provider: CommitMessageCliProvider,
  model: string,
  explicitOptions?: ReadonlyArray<ProviderOptionSelection>
): ModelSelection {
  const options = commitOptionsForProvider(provider, model, explicitOptions)
  return {
    instanceId,
    model,
    ...(options && options.length > 0 ? { options } : {}),
  }
}

function commitOptionsForProvider(
  provider: CommitMessageCliProvider,
  model: string,
  explicitOptions?: ReadonlyArray<ProviderOptionSelection>
): ProviderOptionSelection[] | undefined {
  if (provider === "codex") {
    return [{ id: "reasoningEffort", value: "low" }]
  }
  if (provider === "claude") {
    // Haiku models do not support adaptive thinking `--effort`; passing it can
    // fail or be ignored by the CLI. Sonnet/Opus/Fable/Mythos 4.6+ support it.
    if (isHaikuModel(model)) return undefined
    const identity = parseAnthropicModelId(model)
    if (!identity || anthropicSupportsAdaptiveThinking(model)) {
      return [{ id: "effort", value: "low" }]
    }
    return undefined
  }
  if (!explicitOptions?.length) return undefined

  const clamped: ProviderOptionSelection[] = []
  for (const option of explicitOptions) {
    if (typeof option.value !== "string") continue
    const idKey = option.id.trim().toLowerCase()
    if (
      idKey === "reasoning" ||
      idKey === "thought_level" ||
      idKey === "effort" ||
      idKey === "reasoningeffort"
    ) {
      const valueKey = option.value.trim().toLowerCase()
      clamped.push({
        id: option.id,
        value:
          valueKey === "off" || valueKey === "none" || valueKey === "minimal"
            ? option.value
            : "low",
      })
    }
  }
  return clamped.length > 0 ? clamped : undefined
}

function isHaikuModel(model: string): boolean {
  const identity = parseAnthropicModelId(model)
  if (identity) return identity.family === "haiku"
  return /\bhaiku\b/i.test(model)
}

function configuredCommitCliModel(
  settings: Settings,
  provider: "codex" | "claude"
): string | null {
  const raw = (
    provider === "codex"
      ? settings.commit_message_codex_model
      : settings.commit_message_claude_model
  )?.trim()
  if (!raw || looksClearlyIncompatibleWithCli(provider, raw)) return null
  return raw
}

function isExpensiveChatModel(
  provider: "codex" | "claude",
  model: string
): boolean {
  const key = model.trim().toLowerCase()
  if (provider === "claude") {
    const identity = parseAnthropicModelId(key)
    return (
      identity !== null &&
      (identity.family === "opus" ||
        identity.family === "fable" ||
        identity.family === "mythos")
    )
  }
  return /(?:^|-)(?:pro|cyber|astra)(?:-|$)/i.test(key)
}

function looksClearlyIncompatibleWithCli(
  provider: CommitMessageCliProvider,
  model: string
): boolean {
  const key = model.trim().toLowerCase()
  if (!key || key === "__codex_cli_default__") return true
  if (provider === "claude") {
    return (
      key === "auto" ||
      key.startsWith("gpt-") ||
      /^o[1345][\w.-]*/.test(key) ||
      key.startsWith("openai/") ||
      key.startsWith("composer-") ||
      key.startsWith("gemini-") ||
      key.startsWith("grok-")
    )
  }
  if (provider === "codex") {
    return (
      key === "auto" ||
      key.includes("/") ||
      key.startsWith("claude-") ||
      key.startsWith("anthropic/") ||
      key.startsWith("opus") ||
      key.startsWith("sonnet") ||
      key.startsWith("haiku") ||
      key.startsWith("fable") ||
      key.startsWith("mythos") ||
      key.startsWith("composer-") ||
      key.startsWith("gemini-") ||
      key.startsWith("grok-")
    )
  }
  if (provider === "grok-cli") {
    return (
      key === "auto" ||
      key.startsWith("claude-") ||
      key.startsWith("gpt-") ||
      key.startsWith("gemini-") ||
      key.startsWith("composer-")
    )
  }
  if (provider === "antigravity") {
    return (
      key === "auto" || key.startsWith("composer-") || key.startsWith("grok-")
    )
  }
  // Cursor routes multiple vendor families (including composer-2 and auto).
  return false
}

function resolveTargetedConfig(
  configs: ReadonlyArray<ProviderInstanceConfig>,
  selection: ModelSelection | null
): {
  readonly config: ProviderInstanceConfig
  readonly selection: ModelSelection
} | null {
  if (!selection) return null
  const direct = configs.find(
    (config) =>
      config.enabled !== false && config.instanceId === selection.instanceId
  )
  if (direct && commitMessageCliProviderForDriver(direct.driver) !== null) {
    return { config: direct, selection }
  }
  const isClaudeTerminal =
    selection.instanceId === "claude-terminal" ||
    (direct != null && isClaudeTerminalDriver(direct.driver))
  if (isClaudeTerminal) {
    const claude = configs.find(
      (config) =>
        config.enabled !== false &&
        commitMessageCliProviderForDriver(config.driver) === "claude"
    )
    if (claude) {
      return {
        config: claude,
        selection: { ...selection, instanceId: claude.instanceId },
      }
    }
  }
  return null
}

function isClaudeTerminalDriver(driver: string): boolean {
  const key = driver
    .trim()
    .toLowerCase()
    .replace(/[_\s-]+/g, "")
  return (
    key === "claudeterminal" ||
    key === "claudepty" ||
    key === "claudeptywrapper"
  )
}

function readCompatibleCustomModels(
  config: ProviderInstanceConfig,
  provider: CommitMessageCliProvider
): string[] {
  const raw = (config.config as Record<string, unknown> | undefined)
    ?.customModels
  if (!Array.isArray(raw)) return []
  return raw
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter(
      (entry) =>
        entry.length > 0 && !looksClearlyIncompatibleWithCli(provider, entry)
    )
}

function dedupeModels(
  primary: string,
  candidates: ReadonlyArray<string>
): string[] {
  const seen = new Set<string>([primary.toLowerCase()])
  const result: string[] = []
  for (const candidate of candidates) {
    const trimmed = candidate.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }
  return result
}

function normalizeModelSelection(raw: unknown): ModelSelection | null {
  const parsed = modelSelectionSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

function readStoredTextGenerationModelSelection(
  settings: Settings
): ModelSelection | null {
  const rawSettings = settings as unknown as {
    text_generation_model_selection?: ModelSelection | null
    textGenerationModelSelection?: ModelSelection | null
    text_generation_model?: string | null
    textGenerationModel?: string | null
  }
  const selection = normalizeModelSelection(
    rawSettings.text_generation_model_selection ??
      rawSettings.textGenerationModelSelection
  )
  if (selection) return selection

  const legacyModel =
    rawSettings.text_generation_model ?? rawSettings.textGenerationModel
  if (typeof legacyModel === "string" && legacyModel.trim()) {
    return {
      instanceId: "codex",
      model: legacyModel.trim(),
    }
  }
  return null
}

function displayLabelForCandidate(
  candidate: ResolvedInstanceCandidate
): string {
  const customName = candidate.config.displayName?.trim()
  if (
    customName &&
    candidate.config.instanceId !== candidate.provider &&
    candidate.config.instanceId !== "grok-cli"
  ) {
    return customName
  }
  return CLI_PROVIDER_LABELS[candidate.provider]
}

function safePublicModelLabel(model: string): string {
  const trimmed = model.trim()
  return /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,80}$/.test(trimmed)
    ? trimmed
    : "the selected model"
}

function describeFailure(failure: CandidateFailure): string {
  switch (failure.kind) {
    case "not_installed":
      return `${failure.providerLabel} is not installed`
    case "auth":
      return `${failure.providerLabel} is not signed in`
    case "model_unsupported":
      return `${failure.providerLabel} rejected ${safePublicModelLabel(failure.model)}`
    case "option_unsupported":
      return `${failure.providerLabel} rejected commit generation options`
    case "rate_limit":
      return `${failure.providerLabel} hit a usage or rate limit`
    case "timeout":
      return `${failure.providerLabel} timed out`
    case "incomplete":
      return `${failure.providerLabel} returned an incomplete summary`
    case "shutdown":
      return "the backend is restarting"
    case "unavailable":
      return `${failure.providerLabel} was unavailable`
  }
}

function buildCommitGenerationFailureError(
  failures: ReadonlyArray<CandidateFailure>
): HttpError {
  if (failures.some((entry) => entry.kind === "shutdown")) {
    return new HttpError(
      503,
      "Commit summary generation was interrupted while the backend was restarting. Try again. Your draft was kept.",
      "commit_generation_unavailable"
    )
  }

  if (
    failures.length > 0 &&
    failures.every((entry) => entry.kind === "incomplete")
  ) {
    return new HttpError(
      422,
      "The provider returned an incomplete commit summary. Try Generate again to get a subject and a description of the changes. Your draft was kept.",
      "commit_generation_invalid"
    )
  }

  const reasons: string[] = []
  const seen = new Set<string>()
  for (const failure of failures) {
    const text = describeFailure(failure)
    if (seen.has(text)) continue
    seen.add(text)
    reasons.push(text)
    if (reasons.length >= 3) break
  }

  if (reasons.length === 0) {
    return new HttpError(
      422,
      "Could not generate a commit summary through an enabled CLI provider. Check Providers and try again. Your draft was kept.",
      "commit_generation_unavailable"
    )
  }

  return new HttpError(
    422,
    `Could not generate a commit summary (${reasons.join("; ")}). Check Providers and try again. Your draft was kept.`,
    "commit_generation_unavailable"
  )
}
