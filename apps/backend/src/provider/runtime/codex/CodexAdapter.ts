import {
  asRecord,
  isRecord,
  readBoolean,
  readTrimmed,
} from "@betterc0de/schema"
import { EventEmitter } from "node:events"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { CliModelSnapshot, cliAccountIdentity } from "../CliModelSnapshot"
import {
  type ApprovalRequestId,
  type ProviderAdapterShape,
  type ProviderApprovalDecision,
  type ProviderCapabilities,
  getModelSelectionBooleanOptionValue,
  type ModelCapabilities,
  type ModelSelection,
  type ProviderModel,
  type ProviderOptionDescriptor,
  type ProviderSkill,
  type ProviderRuntimeEvent,
  type ProviderSendTurnInput,
  type ProviderSession,
  type ProviderSteerTurnInput,
  type ProviderSteerTurnResult,
  type ThreadId,
  threadId as toThreadId,
} from "../contracts"
import { withDispatchTurnId } from "../dispatchTurnId"
import {
  codexConnectorSnapshot,
  observeCodexRuntimeConnectors,
  type RuntimeConnectorSnapshot,
} from "../providerConnectorObservations"
import { logger } from "../../../observability/logger"
import {
  resolveTurnBooleanOption,
  resolveTurnModelId,
  resolveTurnStringOption,
} from "../providerTurnOptions"
import {
  pendingRequestKindFromDecisionKind,
  StalePendingProviderRequestError,
} from "../pendingRequestErrors"
import { normalizeLevel, type PermissionLevel } from "../../permissions"
import {
  CodexSessionRuntime,
  type CodexNativeEvent,
  type CodexTurnStartParams,
} from "./CodexSessionRuntime"
import { isMissingCodexThreadMessage } from "./stderr"
import { buildCodexHistoryPrefix } from "./CodexHistory"
import {
  buildUnsupportedAttachmentNotice,
  imageAttachments,
  parseBase64DataUrl,
} from "../../attachments"
import { type CodexHomeLayout, resolveCodexHomeLayout } from "./CodexHomeLayout"
import { codexProcessEnvironment } from "./CodexBinaryPath"
import { codexAccountAppSnapshot } from "./CodexAppDirectory"
import { buildCodexCollaborationMode } from "./CodexDeveloperInstructions"
import { CodexRpcClient } from "./rpc"
import { errorMessage } from "../errorMessage"
import {
  codexVersionAdvisory,
  parseCodexInitializeVersion,
} from "./codexVersion"
import { CodexEventStream } from "./translator/event-stream"
import { notificationThreadId } from "./translator/shared"
import { isCodexCliAuthenticatedAsync } from "../../../cli/detect"
import type { EventNdjsonLogger } from "../EventNdjsonLogger"

export interface CodexAdapterOptions {
  readonly modelCacheDir?: string
  readonly resolveOrchestratorServer?: import("../../../services/orchestrator/mcp").OrchestratorServerResolver
  readonly resolveChatBridgeServer?: import("../../../services/chat-bridge/contracts").ChatBridgeServerResolver
  readonly chatBridgeStandby?: import("../../../services/chat-bridge/contracts").ChatBridgeStandbyBridge
  readonly resolveCodeSearchServer?: import("../../../services/code-search/contracts").CodeSearchServerResolver
  readonly providerInstanceId: string
  readonly continuationKey: string
  readonly binaryPath: string
  readonly homePath?: string | null
  readonly shadowHomePath?: string | null
  readonly environment?: ReadonlyArray<{
    readonly name: string
    readonly value: string
  }>
  readonly customModels?: ReadonlyArray<string>
  readonly clientInfo: { name: string; title: string; version: string }
  readonly nativeEventLogger?: EventNdjsonLogger | null
  readonly getStoredProviderThreadId: (threadId: string) => string | null
  readonly persistProviderThreadId: (
    threadId: string,
    providerThreadId: string | null
  ) => void
}

interface SessionContext {
  readonly orchestrationConfig: string
  readonly chatBridgeConfig: string
  readonly chatBridgeEnabled: boolean
  readonly chatBridgeStandbySlotId?: string | null
  readonly runtime: CodexSessionRuntime
  readonly listener: (e: CodexNativeEvent) => void
  session: ProviderSession
  activeDispatchTurnId: string | null
  closePromise: Promise<void> | null
  closeFailure: unknown
  unexpectedExit: boolean
}

interface WarmCodexClient {
  readonly client: CodexRpcClient
  readonly agentVersion: string | null
  readonly envSignature: string
  readonly createdAt: number
  readonly idleTimer: ReturnType<typeof setTimeout>
}

interface StandbyCodexSession {
  readonly runtime: CodexSessionRuntime
  readonly cwd: string
  readonly normalizedCwd: string
  readonly envSignature: string
  readonly codeSearchConfig: string
  readonly chatBridgeEnabled: boolean
  readonly chatBridgeSlotId: string | null
  readonly chatBridgeConfig: string
  readonly providerThreadId: string
  readonly createdAt: number
  readonly idleTimer: ReturnType<typeof setTimeout>
  readonly onExit: (e: CodexNativeEvent) => void
}

interface StartupCleanupContext {
  readonly runtime: CodexSessionRuntime
  readonly listener: (e: CodexNativeEvent) => void
  closePromise: Promise<void> | null
}

interface SessionStartup {
  readonly threadId: ThreadId
  readonly controller: AbortController
  cleanup: StartupCleanupContext | null
}

interface ProbeCleanupContext {
  readonly client: CodexRpcClient
  readonly source: string
  closePromise: Promise<void> | null
  closeFailure: unknown
}

export interface CodexNativePolicies {
  readonly approvalPolicy: string
  readonly threadSandbox: string
  readonly turnSandboxPolicy: { readonly type: string }
}

interface CodexStartSessionInput {
  readonly threadId: ThreadId
  readonly cwd?: string | null
  readonly modelSelection?: ModelSelection | null
  readonly resumeCursor?: unknown | null
  readonly runtimeMode?: string | null
  readonly model?: string | null
  readonly serviceTier?: CodexServiceTier | null
  readonly permissionLevel?: string | null
  readonly chatMode?: string | null
}

interface CodexProviderStatusProbe {
  readonly configured: boolean
  readonly installed: boolean
  readonly version: string | null
  readonly status: "ready" | "warning" | "error"
  readonly auth: {
    readonly status: "authenticated" | "unauthenticated" | "unknown"
    readonly type?: string
    readonly label?: string
    readonly email?: string
  }
  readonly message?: string
}

const CAPABILITIES: ProviderCapabilities = {
  supportsStreaming: true,
  supportsTools: true,
  supportsApprovals: true,
  supportsResume: true,
  managesOwnLifecycle: true,
}

const REASONING_EFFORT_LABELS: Record<string, string> = {
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
  ultra: "Ultra",
  persistent: "Persistent",
}

function isCollaborationModeObject(
  value: unknown
): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

/** Reserved selector value; never sent to the Codex app-server. */
export const CODEX_CLI_DEFAULT_MODEL_ID = "__codex_cli_default__"

const PROVIDER_METADATA_CACHE_TTL_MS = 5 * 60_000
const PROVIDER_MODELS_CACHE_TTL_MS = 15 * 60_000
const PREWARM_IDLE_TTL_MS = 5 * 60_000
const MAX_CODEX_MODEL_PAGES = 100
// The app directory includes thousands of unlinked entries. The first call
// waits for both the directory and the account's accessible apps to load.
// A cold account catalog can take over 40 seconds on Windows. The desktop
// shows the last report in parallel and gives this bounded probe 15s grace.
const CODEX_APP_PROBE_TIMEOUT_MS = 75_000
const CODEX_APP_PAGE_SIZE = 10_000
const MAX_CODEX_APP_PAGES = 20
const MAX_CODEX_APP_ROWS = 20_000

export function nativeCodexModelId(
  modelId: string | null | undefined
): string | null {
  const trimmed = modelId?.trim()
  if (!trimmed || trimmed === CODEX_CLI_DEFAULT_MODEL_ID) return null
  return trimmed
}

/**
 * Known reasoning-effort aliases accepted by the UI. The available values
 * for an individual model still come exclusively from `model/list`.
 *
 * Bug history this function used to carry:
 *   - `xhigh` was silently downgraded to `high` so the UI's "Ultra Think"
 *     toggle never reached the wire. It now passes through.
 *   - `none` was rejected entirely; gpt-5.5 explicitly supports it ("explicit
 *     no-reasoning text paths" per OpenAI's `latest-model.md`).
 *   - Live `model/list` values must not be replaced by slug-based guesses.
 *
 * IMPORTANT: "Fast Mode" and "Ultrafast" are NOT reasoning efforts. They are
 * the orthogonal `serviceTier` field on the `turn/start` payload. Don't fold
 * them into this function — handle them via `serviceTier` on
 * `CodexTurnStartParams`.
 */
export type CodexEffort =
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"
  | "ultra"
  | "persistent"

export function normalizeCodexEffort(
  effort: string | null | undefined
): CodexEffort | undefined {
  if (!effort) return undefined
  const normalized = effort
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "")
  switch (normalized) {
    case "none":
    case "noreasoning":
    case "off":
      return "none"
    case "minimal":
      return "minimal"
    case "low":
    case "review": // Maps to Codex's built-in "Review" collaboration preset.
      return "low"
    case "medium":
    case "plan": // Maps to Codex's built-in "Plan" collaboration preset.
      return "medium"
    case "high":
      return "high"
    case "xhigh":
      return "xhigh"
    case "max":
      return "max"
    case "ultra":
    case "ultrathink":
      return "ultra"
    case "persistent":
      return "persistent"
    default:
      return undefined
  }
}

/**
 * Codex `serviceTier` values BetterC0de sends. `"fast"` is priority compute
 * (catalog id `priority`), `"ultrafast"` OpenAI's fastest tier. Per-model
 * availability comes from `serviceTiers` (and the older
 * `additionalSpeedTiers`) in the `model/list` response, which become the
 * `fastMode` and `ultrafastMode` options; the renderer only shows a speed
 * the model reports.
 */
export type CodexServiceTier = "fast" | "flex" | "ultrafast"

/** What a turn asks for: a speed tier, or `"default"` for standard speed. */
export type CodexTurnServiceTier =
  | CodexServiceTier
  | typeof CODEX_STANDARD_SERVICE_TIER

/** Model option for OpenAI's Ultrafast tier, beside `fastMode`. */
export const CODEX_ULTRAFAST_OPTION_ID = "ultrafastMode"

/** Codex's request value for standard speed, which overrides a thread's tier. */
export const CODEX_STANDARD_SERVICE_TIER = "default"

export function normalizeCodexServiceTier(
  fastMode: unknown
): CodexServiceTier | undefined {
  if (fastMode === true) return "fast"
  if (typeof fastMode === "string") {
    const v = fastMode.trim().toLowerCase()
    if (v === "fast" || v === "flex" || v === "ultrafast") return v
  }
  return undefined
}

function offersSpeedOption(
  capabilities: ModelCapabilities | null | undefined,
  optionId: string
): boolean {
  return (
    capabilities?.optionDescriptors?.some(
      (descriptor) =>
        descriptor.type === "boolean" && descriptor.id === optionId
    ) ?? false
  )
}

export function serviceTierForModel(
  fastMode: unknown,
  capabilities?: ModelCapabilities | null,
  ultrafastMode?: boolean | null
): CodexServiceTier | undefined {
  if (!capabilities) return undefined
  const requested =
    ultrafastMode === true ? "ultrafast" : normalizeCodexServiceTier(fastMode)
  if (
    requested === "ultrafast" &&
    offersSpeedOption(capabilities, CODEX_ULTRAFAST_OPTION_ID)
  )
    return "ultrafast"
  // Ultrafast on a model without it falls back to Fast, never to a slower or
  // pricier surprise.
  return (requested === "fast" || requested === "ultrafast") &&
    offersSpeedOption(capabilities, "fastMode")
    ? "fast"
    : undefined
}

/**
 * The tier a turn sends. Models that offer Ultrafast come from CLIs that take
 * any tier id, so standard speed is sent outright: leaving it out keeps the
 * thread on whatever tier an earlier turn chose.
 */
export function turnServiceTierForModel(
  fastMode: unknown,
  capabilities?: ModelCapabilities | null,
  ultrafastMode?: boolean | null
): CodexTurnServiceTier | undefined {
  return (
    serviceTierForModel(fastMode, capabilities, ultrafastMode) ??
    (offersSpeedOption(capabilities, CODEX_ULTRAFAST_OPTION_ID)
      ? CODEX_STANDARD_SERVICE_TIER
      : undefined)
  )
}

/** Resolve an effort only against the model's live capability descriptor. */
export function effortForModel(
  effort: string | undefined,
  _modelId: string,
  capabilities?: ModelCapabilities | null
): string | undefined {
  if (!effort || !capabilities) return undefined
  const descriptor = capabilities.optionDescriptors?.find(
    (entry) => entry.type === "select" && entry.id === "reasoningEffort"
  )
  if (!descriptor || descriptor.type !== "select") return undefined
  if (descriptor.options.some((option) => option.id === effort)) return effort
  const fallback =
    descriptor.currentValue ??
    descriptor.options.find((option) => option.isDefault)?.id
  return fallback && descriptor.options.some((option) => option.id === fallback)
    ? fallback
    : undefined
}

function providerThreadIdFromResumeCursor(cursor: unknown): string | null {
  if (!cursor || typeof cursor !== "object" || Array.isArray(cursor))
    return null
  const record = cursor as Record<string, unknown>
  for (const key of ["providerThreadId", "threadId", "resume", "sessionId"]) {
    const value = record[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return null
}

export class CodexAdapter implements ProviderAdapterShape {
  readonly provider = "codex" as const
  readonly displayName = "Codex"
  readonly capabilities = CAPABILITIES
  readonly supportsLiveRuntimeModeChange = true
  readonly refreshesCatalogOnStatusProbe = true

  private readonly sessions = new Map<string, SessionContext>()
  private warmClient: WarmCodexClient | null = null
  private warmClientInFlight: Promise<WarmCodexClient | null> | null = null
  private standbySession: StandbyCodexSession | null = null
  private standbyInFlight: {
    readonly normalizedCwd: string
    readonly controller: AbortController
    readonly promise: Promise<void>
  } | null = null
  private replenishTimer: ReturnType<typeof setTimeout> | null = null
  private prewarmStopped = false
  private readonly startupCleanupQuarantines = new Map<
    string,
    Set<StartupCleanupContext>
  >()
  private readonly probeCleanupQuarantines = new Map<
    CodexRpcClient,
    ProbeCleanupContext
  >()
  private startup: SessionStartup | null = null
  private readonly bus = new EventEmitter()
  private lastKnownModels: ReadonlyArray<ProviderModel> | null = null
  private lastKnownAccount: string | null = null
  private readonly modelSnapshot: CliModelSnapshot
  private modelsCache: {
    readonly checkedAt: number
    readonly models: ReadonlyArray<ProviderModel>
  } | null = null
  private readonly skillsCache = new Map<
    string,
    {
      readonly checkedAt: number
      readonly skills: ReadonlyArray<ProviderSkill>
    }
  >()
  private statusCache: {
    readonly checkedAt: number
    readonly status: CodexProviderStatusProbe
  } | null = null
  // In-flight dedup: each of these probes spawns a codex app-server
  // child. Concurrent cold-cache callers (several listInstances at app
  // start) must share ONE probe instead of spawning one child each.
  private statusInFlight: Promise<CodexProviderStatusProbe> | null = null
  private modelsInFlight: Promise<ReadonlyArray<ProviderModel>> | null = null
  private readonly skillsInFlight = new Map<
    string,
    Promise<ReadonlyArray<ProviderSkill>>
  >()

  constructor(private readonly options: CodexAdapterOptions) {
    this.modelSnapshot = new CliModelSnapshot(options.modelCacheDir)
  }

  isConfigured(): boolean {
    // The bounded async status probe verifies executable and authentication.
    // Turn admission must stay free of filesystem and credential-store I/O.
    return isBinaryRunnable(this.options.binaryPath)
  }

  async probeStatus(
    input: { readonly cwd?: string | null; readonly refresh?: boolean } = {}
  ): Promise<CodexProviderStatusProbe> {
    if (
      !input.refresh &&
      this.statusCache &&
      Date.now() - this.statusCache.checkedAt < PROVIDER_METADATA_CACHE_TTL_MS
    ) {
      return this.statusCache.status
    }
    if (!input.refresh && this.statusInFlight) return this.statusInFlight
    const probe = this.probeStatusUncached(input).finally(() => {
      if (this.statusInFlight === probe) this.statusInFlight = null
    })
    this.statusInFlight = probe
    return probe
  }

  private async probeStatusOnInitializedClient(
    trackedClient: CodexRpcClient,
    version: string | null,
    probeCwd: string
  ): Promise<CodexProviderStatusProbe> {
    const accountAtStart = this.modelAccountIdentity()
    const [accountResult, modelsResult, skillsResult] =
      await Promise.allSettled([
        trackedClient.call("account/read", { refreshToken: false }, 8_000),
        this.fetchModelsOnClient(trackedClient),
        this.fetchSkillsOnClient(trackedClient, probeCwd),
      ])
    if (accountResult.status === "rejected") {
      throw accountResult.reason
    }
    const accountStatus = codexAccountProbeStatus(accountResult.value)
    // An outdated CLI stays usable but is named, instead of failing
    // later mid-turn with an opaque method error.
    const versionAdvisory = codexVersionAdvisory(version)
    const message = [versionAdvisory, accountStatus.message]
      .filter((part): part is string => Boolean(part))
      .join(" ")
    const status: CodexProviderStatusProbe = {
      configured: accountStatus.status !== "error",
      installed: true,
      version,
      status:
        versionAdvisory && accountStatus.status === "ready"
          ? "warning"
          : accountStatus.status,
      auth: accountStatus.auth,
      ...(message ? { message } : {}),
    }
    if (status.configured) {
      if (
        modelsResult.status === "fulfilled" &&
        this.modelAccountIdentity() === accountAtStart
      ) {
        const liveModels = modelsResult.value
        this.lastKnownAccount = accountAtStart
        this.lastKnownModels = liveModels
        this.modelSnapshot.write(
          "codex",
          this.options.providerInstanceId,
          accountAtStart,
          liveModels
        )
        this.modelsCache = {
          checkedAt: Date.now(),
          models: mergeCustomModels(
            liveModels,
            this.options.customModels ?? []
          ),
        }
      }
      if (skillsResult.status === "fulfilled") {
        this.skillsCache.set(probeCwd, {
          checkedAt: Date.now(),
          skills: skillsResult.value,
        })
      }
    }
    // Stamp checkedAt after the full probe finishes so cache TTL starts
    // from completion rather than mid-probe.
    return this.cacheStatus(status)
  }

  private async probeStatusUncached(
    input: { readonly cwd?: string | null; readonly refresh?: boolean } = {}
  ): Promise<CodexProviderStatusProbe> {
    if (!(await isBinaryRunnableAsync(this.options.binaryPath))) {
      return this.cacheStatus({
        configured: false,
        installed: false,
        version: null,
        status: "error",
        auth: { status: "unknown" },
        message: "Codex CLI (`codex`) is not installed or not on PATH.",
      })
    }

    const probeCwd = normalizeCwd(input.cwd)
    if (!input.refresh) {
      if (!this.getReusableLiveRpcClient() && this.warmClientInFlight) {
        await this.warmClientInFlight.catch(() => null)
      }
      const reusable = this.getReusableLiveRpcClient()
      if (reusable) {
        try {
          return await this.probeStatusOnInitializedClient(
            reusable.client,
            reusable.agentVersion,
            probeCwd
          )
        } catch {
          // Fall through to a dedicated probe process if the live standby
          // client was claimed or closed mid-query.
        }
      }
    }

    const client = new CodexRpcClient({
      binaryPath: this.options.binaryPath,
      cwd: probeCwd,
      env: this.makeEnvironment(),
      callTimeoutMs: 8_000,
    })
    return this.withTrackedProbeClient(
      "Codex status probe",
      client,
      async (trackedClient) => {
        try {
          await trackedClient.spawnChild()
          const initialize = await trackedClient.call("initialize", {
            clientInfo: this.options.clientInfo,
            capabilities: { experimentalApi: true },
          })
          trackedClient.notify("initialized", {})
          const version = parseCodexInitializeVersion(initialize)
          return await this.probeStatusOnInitializedClient(
            trackedClient,
            version,
            probeCwd
          )
        } catch (error) {
          const installed = !isCommandMissingError(error)
          if (
            installed &&
            (await hasCodexAuthAsync(
              this.authHomePath(),
              this.options.environment
            ))
          ) {
            return this.cacheStatus({
              configured: true,
              installed: true,
              version: null,
              status: "warning",
              auth: { status: "authenticated" },
              message:
                "Codex CLI is authenticated, but the app-server metadata probe failed. " +
                "Provider remains selectable; models and skills will use cached or fallback metadata until the probe succeeds.",
            })
          }
          const status: CodexProviderStatusProbe = {
            configured: false,
            installed,
            version: null,
            status: "error",
            auth: { status: "unknown" },
            message: isCommandMissingError(error)
              ? "Codex CLI (`codex`) is not installed or not on PATH."
              : "Codex app-server provider probe failed.",
          }
          return this.cacheStatus(status)
        }
      }
    )
  }

  async availableModels(
    input: { readonly force?: boolean } = {}
  ): Promise<ReadonlyArray<ProviderModel>> {
    const account = this.modelAccountIdentity()
    if (this.lastKnownAccount !== account) {
      this.lastKnownAccount = account
      this.lastKnownModels = this.modelSnapshot.read(
        "codex",
        this.options.providerInstanceId,
        account
      )
      this.modelsCache = null
      this.modelsInFlight = null
    }
    const now = Date.now()
    if (
      !input.force &&
      this.modelsCache &&
      now - this.modelsCache.checkedAt < PROVIDER_MODELS_CACHE_TTL_MS
    ) {
      return this.modelsCache.models
    }
    if (this.modelsInFlight && !input.force) return this.modelsInFlight
    const probe = this.availableModelsUncached().finally(() => {
      if (this.modelsInFlight === probe) this.modelsInFlight = null
    })
    this.modelsInFlight = probe
    return probe
  }

  private async availableModelsUncached(): Promise<
    ReadonlyArray<ProviderModel>
  > {
    const now = Date.now()
    const accountAtStart = this.modelAccountIdentity()
    const fallbackModels = mergeCustomModels(
      this.lastKnownModels ?? [],
      this.options.customModels ?? []
    )
    if (!this.isConfigured()) {
      this.modelsCache = { checkedAt: now, models: fallbackModels }
      return this.modelsCache.models
    }
    try {
      let liveModels: ReadonlyArray<ProviderModel>
      const reusable = this.getReusableLiveRpcClient()
      if (reusable) {
        try {
          liveModels = await this.fetchModelsOnClient(reusable.client)
        } catch {
          liveModels = await this.fetchModels()
        }
      } else {
        liveModels = await this.fetchModels()
      }
      if (this.modelAccountIdentity() !== accountAtStart)
        return this.modelsForCurrentAccount()
      // Refresh invalidates the TTL cache, not the last successful catalog.
      // A failed probe must not discard models or their reasoning options.
      this.lastKnownModels = liveModels
      this.modelSnapshot.write(
        "codex",
        this.options.providerInstanceId,
        this.modelAccountIdentity(),
        liveModels
      )
      const models = mergeCustomModels(
        liveModels,
        this.options.customModels ?? []
      )
      this.modelsCache = { checkedAt: Date.now(), models }
    } catch {
      if (this.modelAccountIdentity() !== accountAtStart)
        return this.modelsForCurrentAccount()
      this.modelsCache = { checkedAt: Date.now(), models: fallbackModels }
    }
    return this.modelsCache.models
  }

  invalidateMetadata(
    input: {
      readonly cwd?: string | null
      readonly metadataKind?: string
    } = {}
  ): void {
    // `skills/changed` notifications fire routinely during `thread/start`.
    // Preserving `modelsCache` prevents silently stripping `serviceTier` (Fast
    // Mode) and reasoning effort capabilities from Astra and GPT-6.x turns.
    if (input.metadataKind !== "skills") {
      this.modelsCache = null
    }
    if (input.cwd === undefined) {
      this.skillsCache.clear()
      return
    }
    this.skillsCache.delete(normalizeCwd(input.cwd))
  }

  invalidateSkillsMetadata(input: { readonly cwd?: string | null } = {}): void {
    this.invalidateMetadata({ ...input, metadataKind: "skills" })
  }

  private resolveKnownModels(): ReadonlyArray<ProviderModel> {
    if (this.modelsCache?.models.length) return this.modelsCache.models
    if (this.lastKnownModels?.length) {
      return mergeCustomModels(
        this.lastKnownModels,
        this.options.customModels ?? []
      )
    }
    return this.modelsForCurrentAccount()
  }

  private modelAccountIdentity(): string | null {
    const layout = this.resolveHomeLayout()
    return cliAccountIdentity(
      "codex",
      layout.authHome ?? layout.sharedHome,
      this.statusCache?.status.auth.email
    )
  }

  private modelsForCurrentAccount(): ReadonlyArray<ProviderModel> {
    return mergeCustomModels(
      this.modelSnapshot.read(
        "codex",
        this.options.providerInstanceId,
        this.modelAccountIdentity()
      ) ?? [],
      this.options.customModels ?? []
    )
  }

  async availableSkills(
    input: { readonly cwd?: string | null; readonly force?: boolean } = {}
  ): Promise<ReadonlyArray<ProviderSkill>> {
    if (!this.isConfigured()) return []
    const cwd = normalizeCwd(input.cwd)
    const cached = this.skillsCache.get(cwd)
    if (
      !input.force &&
      cached &&
      Date.now() - cached.checkedAt < PROVIDER_METADATA_CACHE_TTL_MS
    ) {
      return cached.skills
    }
    const inFlight = this.skillsInFlight.get(cwd)
    if (inFlight && !input.force) return inFlight
    const probe = (async () => {
      let skills: ReadonlyArray<ProviderSkill>
      const reusable = this.getReusableLiveRpcClient()
      if (reusable) {
        try {
          skills = await this.fetchSkillsOnClient(reusable.client, cwd)
        } catch {
          skills = await this.fetchSkills(cwd)
        }
      } else {
        skills = await this.fetchSkills(cwd)
      }
      this.skillsCache.set(cwd, { checkedAt: Date.now(), skills })
      return skills
    })().finally(() => {
      if (this.skillsInFlight.get(cwd) === probe) {
        this.skillsInFlight.delete(cwd)
      }
    })
    this.skillsInFlight.set(cwd, probe)
    return probe
  }

  async listAccountConnectors(
    input: { readonly force?: boolean } = {}
  ): Promise<RuntimeConnectorSnapshot> {
    const failed = new Error("Could not read apps from the Codex CLI.")
    if (!this.isConfigured()) throw failed
    const deadline = Date.now() + CODEX_APP_PROBE_TIMEOUT_MS
    try {
      return await this.withInitializedProbeClient(
        "Codex apps probe",
        process.cwd(),
        async (client) => {
          const { account } = asRecord(
            await client.call("account/read", { refreshToken: false })
          )
          // A signed-out CLI must supersede any old account's saved apps.
          if (account === null) return codexConnectorSnapshot([])
          if (!isRecord(account)) throw failed
          if (account.type !== "chatgpt") return codexConnectorSnapshot([])

          // Only the RPC result is complete. An earlier app/list/updated
          // notification may contain just the public directory.
          const rows: unknown[] = []
          const seen = new Set<string>()
          let cursor: string | null = null
          for (let page = 0; page < MAX_CODEX_APP_PAGES; page++) {
            const remaining = deadline - Date.now()
            if (remaining <= 0) throw failed
            const response = asRecord(
              await client.call(
                "app/list",
                {
                  cursor,
                  limit: CODEX_APP_PAGE_SIZE,
                  forceRefetch: page === 0 && input.force === true,
                },
                remaining
              )
            )
            const { data, nextCursor } = response
            if (
              !Array.isArray(data) ||
              rows.length + data.length > MAX_CODEX_APP_ROWS
            )
              throw failed
            rows.push(...data)
            if (nextCursor == null) return codexAccountAppSnapshot(rows)
            if (
              typeof nextCursor !== "string" ||
              !nextCursor.trim() ||
              seen.has(nextCursor)
            )
              throw failed
            seen.add(nextCursor)
            cursor = nextCursor
          }
          throw failed
        }
      )
    } catch {
      // RPC errors and process diagnostics may contain account details.
      throw failed
    }
  }

  private cacheStatus(
    status: CodexProviderStatusProbe
  ): CodexProviderStatusProbe {
    this.statusCache = { checkedAt: Date.now(), status }
    return status
  }

  hasSession(threadId: ThreadId): boolean {
    const ctx = this.sessions.get(threadId)
    return !!ctx && ctx.runtime.isAlive()
  }

  subscribe(listener: (event: ProviderRuntimeEvent) => void): () => void {
    this.bus.on("event", listener)
    return () => {
      this.bus.off("event", listener)
    }
  }

  async startSession(input: CodexStartSessionInput): Promise<ProviderSession> {
    if (this.startup) {
      throw Object.assign(
        new Error(
          "Another Codex runtime startup or startup cleanup is already in progress."
        ),
        {
          code: "CODEX_STARTUP_IN_PROGRESS",
          statusCode: 503,
        }
      )
    }
    const startup: SessionStartup = {
      threadId: input.threadId,
      controller: new AbortController(),
      cleanup: null,
    }
    this.startup = startup
    try {
      return await this.startSessionWithAdmission(input, startup)
    } finally {
      this.startup = null
    }
  }

  private async startSessionWithAdmission(
    input: CodexStartSessionInput,
    startup: SessionStartup
  ): Promise<ProviderSession> {
    const key = input.threadId as string
    const { signal } = startup.controller
    try {
      await this.closeAllCleanupQuarantines()
    } catch (error) {
      throw Object.assign(
        new Error(
          "Codex startup is globally quarantined because a failed runtime could not be cleaned up.",
          { cause: error }
        ),
        {
          code: "CODEX_STARTUP_CLEANUP_QUARANTINED",
          statusCode: 503,
        }
      )
    }
    signal.throwIfAborted()
    const existing = this.sessions.get(key)
    if (existing && existing.runtime.isAlive() && !existing.unexpectedExit) {
      return existing.session
    }
    if (existing) {
      try {
        await this.closeSessionContext(key, existing)
      } catch (error) {
        throw Object.assign(
          new Error(
            `Codex session '${key}' is quarantined because its previous runtime cleanup failed.`,
            { cause: error }
          ),
          {
            code: "CODEX_SESSION_CLEANUP_QUARANTINED",
            statusCode: 503,
          }
        )
      }
    }

    signal.throwIfAborted()
    const stream = new CodexEventStream(key)
    const stored =
      providerThreadIdFromResumeCursor(input.resumeCursor) ??
      this.options.getStoredProviderThreadId(key)
    const policies = codexNativePoliciesForSession(input)
    const selectedModelId = input.model ?? input.modelSelection?.model ?? null
    const model = nativeCodexModelId(selectedModelId)
    const requestedServiceTier =
      input.serviceTier ??
      (getModelSelectionBooleanOptionValue(
        input.modelSelection,
        CODEX_ULTRAFAST_OPTION_ID
      ) === true
        ? "ultrafast"
        : normalizeCodexServiceTier(
            getModelSelectionBooleanOptionValue(
              input.modelSelection,
              "fastMode"
            )
          ))
    const knownModels = this.resolveKnownModels()
    const modelCapabilities = requestedServiceTier
      ? knownModels.find((candidate) => candidate.slug === selectedModelId)
          ?.capabilities
      : undefined
    const serviceTier = serviceTierForModel(
      requestedServiceTier,
      modelCapabilities
    )
    let providerThreadId: string | null = null
    let chatBridgeConfig: string
    let chatBridgeEnabled = false
    let chatBridgeStandbySlotId: string | null = null

    const [orchestratorServer, codeSearchServer] = await Promise.all([
      input.cwd
        ? (this.options.resolveOrchestratorServer?.(
            input.cwd,
            input.threadId
          ) ?? Promise.resolve(null))
        : Promise.resolve(null),
      input.cwd
        ? (this.options.resolveCodeSearchServer?.(input.cwd) ??
          Promise.resolve(null))
        : Promise.resolve(null),
    ])
    const orchestrationConfig = JSON.stringify(orchestratorServer ?? null)
    const codeSearchConfig = JSON.stringify(codeSearchServer ?? null)
    signal.throwIfAborted()

    // Fast path: claim a pre-warmed standby Codex runtime whose process,
    // `initialize`, `thread/start`, MCP prewarm and `SessionStart` hooks
    // already ran in the background for this workspace.
    if (!stored && !orchestratorServer && input.cwd) {
      const claimed = await this.tryClaimStandbySession({
        threadId: key,
        cwd: input.cwd,
        codeSearchConfig,
        stream,
        signal,
      })
      if (claimed) {
        const runtime = claimed.runtime
        const listener = this.buildSessionListener(key, runtime, stream, signal)
        runtime.on("event", listener)
        providerThreadId = claimed.providerThreadId
        chatBridgeConfig = claimed.chatBridgeConfig
        chatBridgeEnabled = claimed.chatBridgeEnabled
        chatBridgeStandbySlotId = claimed.chatBridgeSlotId
        this.options.persistProviderThreadId(key, providerThreadId)
        const now = Date.now()
        const session: ProviderSession = {
          threadId: key,
          providerInstanceId: this.options.providerInstanceId,
          providerThreadId,
          resumeCursor: providerThreadId
            ? { threadId: providerThreadId }
            : null,
          continuationKey: this.options.continuationKey,
          status: "ready",
          cwd: input.cwd ?? null,
          activeTurnId: null,
          runtimeMode: input.runtimeMode ?? null,
          createdAt: now,
          updatedAt: now,
        }
        this.sessions.set(key, {
          orchestrationConfig,
          chatBridgeConfig,
          chatBridgeEnabled,
          chatBridgeStandbySlotId,
          runtime,
          listener,
          session,
          activeDispatchTurnId: null,
          closePromise: null,
          closeFailure: null,
          unexpectedExit: false,
        })
        this.scheduleStandbyReplenish(input.cwd)
        return session
      }
    }

    const warmRpc = this.takeWarmClient()
    const runtime = new CodexSessionRuntime(
      {
        binaryPath: this.options.binaryPath,
        cwd: input.cwd ?? undefined,
        env: this.makeEnvironment(),
      },
      stream,
      warmRpc
        ? { client: warmRpc.client, agentVersion: warmRpc.agentVersion }
        : null
    )
    const listener = this.buildSessionListener(key, runtime, stream, signal)
    const cleanupContext: StartupCleanupContext = {
      runtime,
      listener,
      closePromise: null,
    }
    startup.cleanup = cleanupContext
    runtime.on("event", listener)
    try {
      const resolvedChatBridge = this.options.resolveChatBridgeServer
        ? input.cwd
          ? await this.options.resolveChatBridgeServer(
              input.cwd,
              input.threadId
            )
          : null
        : undefined
      const chatBridgeServer = resolvedChatBridge
      chatBridgeConfig = JSON.stringify(chatBridgeServer ?? null)
      chatBridgeEnabled = Boolean(chatBridgeServer)
      signal.throwIfAborted()
      await runtime.start({
        codeSearchServer,
        orchestratorServer,
        chatBridgeServer,
        cwd: input.cwd,
        storedProviderThreadId: stored,
        ...(model ? { model } : {}),
        ...(serviceTier ? { serviceTier } : {}),
        approvalPolicy: policies.approvalPolicy,
        sandbox: policies.threadSandbox,
        clientInfo: this.options.clientInfo,
      })
      // Startup can resume after stopSession has already closed the child.
      signal.throwIfAborted()
      providerThreadId = runtime.getProviderThreadId()
      if (providerThreadId !== stored || !stored) {
        this.options.persistProviderThreadId(key, providerThreadId)
      }
    } catch (e) {
      try {
        await this.closeStartupCleanupContext(key, cleanupContext)
      } catch (cleanupError) {
        throw Object.assign(
          new AggregateError(
            [e, cleanupError],
            `Codex session '${key}' failed to start and its runtime cleanup also failed.`
          ),
          {
            code: "CODEX_STARTUP_CLEANUP_FAILED",
            statusCode: 503,
          }
        )
      }
      throw e
    }

    const now = Date.now()
    const session: ProviderSession = {
      threadId: key,
      providerInstanceId: this.options.providerInstanceId,
      providerThreadId,
      resumeCursor: providerThreadId ? { threadId: providerThreadId } : null,
      continuationKey: this.options.continuationKey,
      status: "ready",
      cwd: input.cwd ?? null,
      activeTurnId: null,
      runtimeMode: input.runtimeMode ?? null,
      createdAt: now,
      updatedAt: now,
    }
    this.sessions.set(key, {
      orchestrationConfig,
      chatBridgeConfig,
      chatBridgeEnabled,
      chatBridgeStandbySlotId: null,
      runtime,
      listener,
      session,
      activeDispatchTurnId: null,
      closePromise: null,
      closeFailure: null,
      unexpectedExit: false,
    })
    if (input.cwd && this.options.chatBridgeStandby && !this.prewarmStopped) {
      this.scheduleStandbyReplenish(input.cwd)
    }
    return session
  }

  async listSessions(): Promise<ReadonlyArray<ProviderSession>> {
    const sessions: ProviderSession[] = []
    for (const [threadId, ctx] of this.sessions) {
      if (!ctx.runtime.isAlive()) continue
      const activeTurnId = ctx.runtime.getActiveTurnId()
      sessions.push({
        ...ctx.session,
        threadId,
        activeTurnId,
        status: activeTurnId ? "running" : ctx.session.status,
        updatedAt: Date.now(),
      })
    }
    return sessions
  }

  async needsSessionConfigurationRefresh(input: {
    threadId: ThreadId
    cwd?: string | null
  }): Promise<boolean> {
    const context = this.sessions.get(input.threadId)
    if (!context) return false
    const [server, bridge] = await Promise.all([
      this.options.resolveOrchestratorServer
        ? input.cwd
          ? this.options.resolveOrchestratorServer(input.cwd, input.threadId)
          : Promise.resolve(null)
        : Promise.resolve(undefined),
      this.options.resolveChatBridgeServer
        ? input.cwd
          ? this.options.resolveChatBridgeServer(input.cwd, input.threadId)
          : Promise.resolve(null)
        : Promise.resolve(undefined),
    ])
    if (
      this.options.resolveOrchestratorServer &&
      context.orchestrationConfig !== JSON.stringify(server ?? null)
    ) {
      return true
    }
    if (
      this.options.resolveChatBridgeServer &&
      context.chatBridgeConfig !== JSON.stringify(bridge ?? null)
    ) {
      return true
    }
    return false
  }

  async sendTurn(input: ProviderSendTurnInput): Promise<void> {
    const key = input.threadId
    // Let turn/start rejection propagate to ProviderHub. The hub owns the
    // canonical runtime.error event, admission release and dispatch failure.
    const selectedModelId = resolveTurnModelId(input)
    const modelId = nativeCodexModelId(selectedModelId)
    const reasoningEffort = resolveTurnStringOption(
      input,
      ["reasoningEffort", "effort"],
      input.reasoningEffort
    )
    const fastMode = resolveTurnBooleanOption(input, "fastMode", input.fastMode)
    const ultrafastMode = resolveTurnBooleanOption(
      input,
      CODEX_ULTRAFAST_OPTION_ID
    )
    const requestedEffort =
      normalizeCodexEffort(reasoningEffort) ?? reasoningEffort?.trim()
    const knownModels = this.resolveKnownModels()
    const modelCapabilities = knownModels.find(
      (model) => model.slug === selectedModelId
    )?.capabilities
    const effortForThisModel = effortForModel(
      requestedEffort,
      selectedModelId,
      modelCapabilities
    )
    const serviceTier = serviceTierForModel(
      fastMode,
      modelCapabilities,
      ultrafastMode
    )
    const turnServiceTier = turnServiceTierForModel(
      fastMode,
      modelCapabilities,
      ultrafastMode
    )
    let ctx = this.sessions.get(key)
    if (!ctx || !ctx.runtime.isAlive()) {
      await this.startSession({
        threadId: toThreadId(key),
        cwd: input.projectPath,
        model: modelId,
        serviceTier,
        permissionLevel: input.permissionLevel ?? null,
        chatMode: input.chatMode ?? null,
      })
      ctx = this.sessions.get(key)
      if (!ctx) throw new Error("failed to start codex session")
    }
    // Fast Mode (priority compute, `serviceTier: "fast"`) and Ultrafast
    // (`serviceTier: "ultrafast"`). Orthogonal to reasoning effort — user can
    // have effort=high AND a speed tier simultaneously. Keep this mapping
    // aligned with the renderer's `fastMode` and `ultrafastMode` options.
    const policies = codexNativePoliciesForTurn(
      input.permissionLevel ?? null,
      input.chatMode ?? null
    )
    const collaborationMode = isCollaborationModeObject(input.collaborationMode)
      ? input.collaborationMode
      : buildCodexCollaborationMode({
          chatMode: input.chatMode,
          model: modelId ?? "Codex default",
          effort: effortForThisModel,
          chatBridgeEnabled: ctx.chatBridgeEnabled,
        })
    const images = codexImageInputs(input.attachments)
    const imageSet = new Set(images)
    const unsupportedAttachments = (input.attachments ?? []).filter(
      (attachment) => !imageSet.has(attachment)
    )
    const buildTurnPayload = (): CodexTurnStartParams => ({
      ...(modelId ? { model: modelId } : {}),
      message:
        (ctx.runtime.requiresHistorySeed()
          ? buildCodexHistoryPrefix(input.history)
          : "") +
        input.message +
        (buildUnsupportedAttachmentNotice(unsupportedAttachments) ?? ""),
      ...(images.length > 0
        ? { images: images.map((attachment) => ({ url: attachment.url })) }
        : {}),
      effort: effortForThisModel,
      approvalPolicy: policies.approvalPolicy,
      sandboxPolicy: policies.turnSandboxPolicy,
      collaborationMode,
      ...(turnServiceTier ? { serviceTier: turnServiceTier } : {}),
    })
    ctx.activeDispatchTurnId = input.dispatchTurnId ?? null
    try {
      try {
        await ctx.runtime.sendTurn(buildTurnPayload())
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (!ctx.runtime.isAlive() || !isMissingCodexThreadMessage(message)) {
          throw error
        }
        logger.warn(
          {
            threadId: key,
            staleProviderThreadId: ctx.session.providerThreadId,
            reason: message,
          },
          "codex turn/start rejected stale thread; recovering onto fresh thread"
        )
        const freshThreadId = await ctx.runtime.recoverFreshThread({
          approvalPolicy: policies.approvalPolicy,
          sandbox: policies.threadSandbox,
        })
        ctx.session = {
          ...ctx.session,
          providerThreadId: freshThreadId,
          resumeCursor: { threadId: freshThreadId },
          updatedAt: Date.now(),
        }
        this.options.persistProviderThreadId(key, freshThreadId)
        await ctx.runtime.sendTurn(buildTurnPayload())
      }
    } catch (error) {
      if (ctx.activeDispatchTurnId === input.dispatchTurnId) {
        ctx.activeDispatchTurnId = null
      }
      throw error
    }
  }

  async interruptTurn(threadId: ThreadId): Promise<void> {
    const ctx = this.sessions.get(threadId as string)
    if (!ctx) return
    await ctx.runtime.interruptTurn()
  }

  /**
   * Codex takes user input in the middle of a turn (`turn/steer`). Images go
   * along as they do on `turn/start`; other files are listed in the text.
   */
  async steerTurn(
    input: ProviderSteerTurnInput
  ): Promise<ProviderSteerTurnResult> {
    const ctx = this.sessions.get(input.threadId as string)
    if (!ctx || !ctx.runtime.isAlive()) {
      return { status: "not_running", reason: "No Codex session is running." }
    }
    const attachments = [...(input.attachments ?? [])]
    const images = codexImageInputs(attachments)
    const imageSet = new Set(images)
    const unsupportedAttachments = attachments.filter(
      (attachment) => !imageSet.has(attachment)
    )
    return ctx.runtime.steerTurn({
      message:
        input.message +
        (buildUnsupportedAttachmentNotice(unsupportedAttachments) ?? ""),
      ...(images.length > 0
        ? { images: images.map((attachment) => ({ url: attachment.url })) }
        : {}),
    })
  }

  async rollbackThread(threadId: ThreadId, numTurns: number): Promise<void> {
    if (!Number.isInteger(numTurns) || numTurns < 1) {
      throw new Error("numTurns must be an integer >= 1")
    }
    const ctx = this.sessions.get(threadId as string)
    if (!ctx || !ctx.runtime.isAlive()) return
    await ctx.runtime.rollbackThread(numTurns)
  }

  async respondToRequest(
    threadId: ThreadId,
    requestId: ApprovalRequestId,
    decision: ProviderApprovalDecision
  ): Promise<void> {
    const ctx = this.sessions.get(threadId as string)
    if (!ctx) {
      throw new StalePendingProviderRequestError(
        pendingRequestKindFromDecisionKind(decision.kind),
        requestId
      )
    }
    ctx.runtime.respondToRequest(requestId as string, decision)
  }

  async stopSession(threadId: ThreadId): Promise<void> {
    const key = threadId as string
    const startup = this.startup
    if (startup?.threadId === threadId) {
      startup.controller.abort(
        new Error("Codex session startup was cancelled.")
      )
      if (startup.cleanup) {
        await this.closeStartupCleanupContext(key, startup.cleanup)
      }
    }
    const ctx = this.sessions.get(key)
    if (!ctx) return
    await this.closeSessionContext(key, ctx)
  }

  async stopAll(): Promise<void> {
    this.prewarmStopped = true
    if (this.replenishTimer) {
      clearTimeout(this.replenishTimer)
      this.replenishTimer = null
    }
    const all = new Set(this.sessions.keys())
    if (this.startup) all.add(this.startup.threadId)
    const results = await Promise.allSettled([
      ...Array.from(all, (key) => this.stopSession(toThreadId(key))),
      this.disposePrewarmResources(),
    ])
    const failures = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : []
    )
    try {
      await this.closeAllCleanupQuarantines()
    } catch (error) {
      failures.push(error)
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, "Failed to stop all Codex sessions")
    }
  }

  /**
   * Eagerly pre-warm a native `codex app-server` process (and, when a
   * workspace `cwd` is known, a standby `thread/start` with MCP prewarm and
   * hooks) in the background so new sessions and new chats start instantly.
   */
  prewarm(input: { readonly cwd?: string | null } = {}): void {
    if (
      this.prewarmStopped ||
      !this.isConfigured() ||
      this.probeCleanupQuarantines.size > 0 ||
      this.startupCleanupQuarantines.size > 0
    ) {
      return
    }
    void this.runPrewarm(input.cwd ?? null).catch(() => {
      // Pre-warming is strictly best-effort and must never surface errors.
    })
  }

  private scheduleStandbyReplenish(cwd: string): void {
    if (this.prewarmStopped || !cwd) return
    if (this.replenishTimer) clearTimeout(this.replenishTimer)
    this.replenishTimer = setTimeout(() => {
      this.replenishTimer = null
      this.prewarm({ cwd })
    }, 0)
    this.replenishTimer.unref?.()
  }

  private getReusableLiveRpcClient(): {
    readonly client: CodexRpcClient
    readonly agentVersion: string | null
  } | null {
    if (this.standbySession && this.standbySession.runtime.isAlive()) {
      const client = this.standbySession.runtime.getRpcClient()
      if (client) {
        return {
          client,
          agentVersion: this.standbySession.runtime.getAgentVersion(),
        }
      }
    }
    if (this.warmClient && this.warmClient.client.isAlive()) {
      return {
        client: this.warmClient.client,
        agentVersion: this.warmClient.agentVersion,
      }
    }
    return null
  }

  private currentEnvSignature(): string {
    const layout = this.resolveHomeLayout()
    return JSON.stringify([
      this.options.binaryPath,
      layout.runtimeHome ?? null,
      layout.authHome ?? null,
      this.options.environment ?? null,
    ])
  }

  private async runPrewarm(cwd: string | null): Promise<void> {
    const trimmedCwd = cwd?.trim() || null
    const envSignature = this.currentEnvSignature()

    if (!trimmedCwd) {
      await this.ensureWarmClient(envSignature, null)
      return
    }

    const normalizedCwd = normalizeCwd(trimmedCwd)
    if (
      this.standbySession &&
      this.standbySession.runtime.isAlive() &&
      this.standbySession.normalizedCwd === normalizedCwd &&
      this.standbySession.envSignature === envSignature
    ) {
      return
    }
    if (this.standbyInFlight?.normalizedCwd === normalizedCwd) {
      return
    }

    // Cancel any stale standby boot for a different workspace.
    if (this.standbyInFlight) {
      this.standbyInFlight.controller.abort()
      await this.standbyInFlight.promise.catch(() => undefined)
    }
    if (this.standbySession) {
      await this.discardStandbySession(this.standbySession)
    }
    if (this.prewarmStopped) return

    const controller = new AbortController()
    const promise = (async () => {
      const warm = await this.ensureWarmClient(envSignature, trimmedCwd)
      if (!warm || controller.signal.aborted || this.prewarmStopped) return
      // Claim warm client exclusively; if another caller already claimed it,
      // abort standby promotion instead of sharing the RPC client.
      if (this.warmClient !== warm) {
        return
      }
      clearTimeout(warm.idleTimer)
      this.warmClient = null
      if (!warm.client.isAlive()) {
        return
      }
      const [codeSearchServer, standbyBridge] = await Promise.all([
        this.options.resolveCodeSearchServer?.(trimmedCwd) ??
          Promise.resolve(null),
        this.options.chatBridgeStandby?.resolveStandby(trimmedCwd) ??
          Promise.resolve(null),
      ])
      if (controller.signal.aborted || this.prewarmStopped) {
        if (standbyBridge) {
          this.options.chatBridgeStandby?.releaseStandby(standbyBridge.slotId)
        }
        await warm.client.close({ idle: true }).catch(() => undefined)
        return
      }
      const chatBridgeServer = standbyBridge ? standbyBridge.server : undefined
      const runtime = new CodexSessionRuntime(
        {
          binaryPath: this.options.binaryPath,
          cwd: trimmedCwd,
          env: this.makeEnvironment(),
        },
        undefined,
        { client: warm.client, agentVersion: warm.agentVersion }
      )
      try {
        const policies = codexNativePoliciesForSession({
          permissionLevel: "ask-on-edit",
          chatMode: "agent",
        })
        await runtime.start({
          codeSearchServer,
          orchestratorServer: null,
          ...(this.options.resolveChatBridgeServer
            ? { chatBridgeServer: chatBridgeServer ?? null }
            : {}),
          cwd: trimmedCwd,
          storedProviderThreadId: null,
          approvalPolicy: policies.approvalPolicy,
          sandbox: policies.threadSandbox,
          clientInfo: this.options.clientInfo,
        })
      } catch {
        if (standbyBridge) {
          this.options.chatBridgeStandby?.releaseStandby(standbyBridge.slotId)
        }
        await runtime.close().catch(() => undefined)
        return
      }
      const providerThreadId = runtime.getProviderThreadId()
      if (
        !providerThreadId ||
        controller.signal.aborted ||
        this.prewarmStopped
      ) {
        if (standbyBridge) {
          this.options.chatBridgeStandby?.releaseStandby(standbyBridge.slotId)
        }
        await runtime.close().catch(() => undefined)
        return
      }
      const standbyRef: { current: StandbyCodexSession | null } = {
        current: null,
      }
      const onExit = (e: CodexNativeEvent) => {
        if (
          e.kind === "child-exit" ||
          e.kind === "spawn-error" ||
          e.kind === "child-error"
        ) {
          if (
            standbyRef.current &&
            this.standbySession === standbyRef.current
          ) {
            void this.discardStandbySession(standbyRef.current)
          }
        }
      }
      runtime.on("event", onExit)
      const idleTimer = setTimeout(() => {
        if (standbyRef.current && this.standbySession === standbyRef.current) {
          void this.discardStandbySession(standbyRef.current)
        }
      }, PREWARM_IDLE_TTL_MS)
      idleTimer.unref?.()
      const standby: StandbyCodexSession = {
        runtime,
        cwd: trimmedCwd,
        normalizedCwd,
        envSignature,
        codeSearchConfig: JSON.stringify(codeSearchServer ?? null),
        chatBridgeEnabled: Boolean(chatBridgeServer),
        chatBridgeSlotId: standbyBridge?.slotId ?? null,
        chatBridgeConfig: JSON.stringify(chatBridgeServer ?? null),
        providerThreadId,
        createdAt: Date.now(),
        idleTimer,
        onExit,
      }
      standbyRef.current = standby
      this.standbySession = standby
      // Opportunistically warm metadata caches AFTER `thread/start` has already
      // launched MCP server initialization in the background, never delaying it.
      // Route through `probeStatus` so concurrent `GET /providers/instances`
      // callers coalesce onto this single in-flight probe on the standby RPC.
      if (
        !this.statusCache ||
        !this.modelsCache ||
        !this.skillsCache.has(normalizedCwd)
      ) {
        void this.probeStatus({ cwd: normalizedCwd }).catch(() => undefined)
      }
    })().finally(() => {
      if (this.standbyInFlight?.promise === promise) {
        this.standbyInFlight = null
      }
    })
    this.standbyInFlight = { normalizedCwd, controller, promise }
    await promise
  }

  private async ensureWarmClient(
    envSignature: string,
    cwd: string | null
  ): Promise<WarmCodexClient | null> {
    if (
      this.warmClient &&
      this.warmClient.client.isAlive() &&
      this.warmClient.envSignature === envSignature
    ) {
      return this.warmClient
    }
    if (this.warmClientInFlight) return this.warmClientInFlight
    const promise = (async (): Promise<WarmCodexClient | null> => {
      if (this.prewarmStopped) return null
      if (!(await isBinaryRunnableAsync(this.options.binaryPath))) return null
      const client = new CodexRpcClient({
        binaryPath: this.options.binaryPath,
        cwd: cwd ?? undefined,
        env: this.makeEnvironment(),
        callTimeoutMs: 15_000,
      })
      try {
        await client.spawnChild()
        const initialize = await client.call("initialize", {
          clientInfo: this.options.clientInfo,
          capabilities: { experimentalApi: true },
        })
        client.notify("initialized", {})
        const agentVersion = parseCodexInitializeVersion(initialize)

        if (this.prewarmStopped || !client.isAlive()) {
          await client.close({ idle: true }).catch(() => undefined)
          return null
        }
        const idleTimer = setTimeout(() => {
          if (this.warmClient?.client === client) {
            const stale = this.warmClient
            this.warmClient = null
            void stale.client.close({ idle: true }).catch(() => undefined)
          }
        }, PREWARM_IDLE_TTL_MS)
        idleTimer.unref?.()
        const warm: WarmCodexClient = {
          client,
          agentVersion,
          envSignature,
          createdAt: Date.now(),
          idleTimer,
        }
        this.warmClient = warm
        return warm
      } catch {
        await client.close({ idle: true }).catch(() => undefined)
        return null
      }
    })().finally(() => {
      if (this.warmClientInFlight === promise) {
        this.warmClientInFlight = null
      }
    })
    this.warmClientInFlight = promise
    return promise
  }

  private takeWarmClient(): WarmCodexClient | null {
    const warm = this.warmClient
    if (!warm) return null
    this.warmClient = null
    clearTimeout(warm.idleTimer)
    if (
      !warm.client.isAlive() ||
      warm.envSignature !== this.currentEnvSignature()
    ) {
      void warm.client.close({ idle: true }).catch(() => undefined)
      return null
    }
    return warm
  }

  private async tryClaimStandbySession(input: {
    readonly threadId: string
    readonly cwd: string
    readonly codeSearchConfig: string
    readonly stream: CodexEventStream
    readonly signal: AbortSignal
  }): Promise<{
    readonly runtime: CodexSessionRuntime
    readonly providerThreadId: string
    readonly chatBridgeConfig: string
    readonly chatBridgeEnabled: boolean
    readonly chatBridgeSlotId: string | null
  } | null> {
    const normalizedCwd = normalizeCwd(input.cwd)
    if (
      !this.standbySession &&
      this.standbyInFlight?.normalizedCwd === normalizedCwd
    ) {
      await Promise.race([
        this.standbyInFlight.promise,
        new Promise<void>((resolve) => {
          if (input.signal.aborted) {
            resolve()
            return
          }
          input.signal.addEventListener("abort", () => resolve(), {
            once: true,
          })
        }),
      ])
      input.signal.throwIfAborted()
    }
    const standby = this.standbySession
    if (!standby) return null
    if (
      !standby.runtime.isAlive() ||
      standby.normalizedCwd !== normalizedCwd ||
      standby.envSignature !== this.currentEnvSignature() ||
      standby.codeSearchConfig !== input.codeSearchConfig
    ) {
      return null
    }
    // Detach from standby slot immediately so no second caller can race it.
    this.standbySession = null
    clearTimeout(standby.idleTimer)
    standby.runtime.off("event", standby.onExit)

    if (standby.chatBridgeSlotId) {
      const boundServer = this.options.chatBridgeStandby?.bindStandby(
        standby.chatBridgeSlotId,
        input.cwd,
        input.threadId
      )
      if (!boundServer) {
        this.options.chatBridgeStandby?.releaseStandby(standby.chatBridgeSlotId)
        await standby.runtime.close().catch(() => undefined)
        return null
      }
    } else if (this.options.resolveChatBridgeServer) {
      // If chat bridge is now enabled for this thread but standby had none,
      // fall back to fresh start so the thread gets its bridge MCP tools.
      const checkBridge = await this.options.resolveChatBridgeServer(
        input.cwd,
        input.threadId
      )
      if (checkBridge) {
        await standby.runtime.close().catch(() => undefined)
        return null
      }
    }

    standby.runtime.rebindLineage(input.stream)
    return {
      runtime: standby.runtime,
      providerThreadId: standby.providerThreadId,
      chatBridgeConfig: standby.chatBridgeConfig,
      chatBridgeEnabled: standby.chatBridgeEnabled,
      chatBridgeSlotId: standby.chatBridgeSlotId,
    }
  }

  private async discardStandbySession(
    standby: StandbyCodexSession
  ): Promise<void> {
    if (this.standbySession === standby) {
      this.standbySession = null
    }
    clearTimeout(standby.idleTimer)
    standby.runtime.off("event", standby.onExit)
    if (standby.chatBridgeSlotId) {
      this.options.chatBridgeStandby?.releaseStandby(standby.chatBridgeSlotId)
    }
    await standby.runtime.close().catch(() => undefined)
  }

  private async disposePrewarmResources(): Promise<void> {
    if (this.standbyInFlight) {
      this.standbyInFlight.controller.abort()
      await this.standbyInFlight.promise.catch(() => undefined)
    }
    const warmInFlight = this.warmClientInFlight
    if (warmInFlight) {
      await warmInFlight.catch(() => undefined)
    }
    const standby = this.standbySession
    this.standbySession = null
    if (standby) {
      await this.discardStandbySession(standby)
    }
    const warm = this.warmClient
    this.warmClient = null
    if (warm) {
      clearTimeout(warm.idleTimer)
      await warm.client.close({ idle: true }).catch(() => undefined)
    }
  }

  private buildSessionListener(
    key: string,
    runtime: CodexSessionRuntime,
    stream: CodexEventStream,
    signal: AbortSignal
  ): (e: CodexNativeEvent) => void {
    return (e: CodexNativeEvent) => {
      const root = runtime.getProviderThreadId()
      const sender = notificationThreadId(e.params)
      if (
        (!sender || !root || sender === root) &&
        e.method !== "item/commandExecution/terminalInteraction"
      ) {
        this.writeNativeEvent(key, e, runtime)
      }
      const currentContext = this.sessions.get(key)
      if (
        e.kind === "notification" &&
        !signal.aborted &&
        (!currentContext || currentContext.runtime === runtime)
      ) {
        observeCodexRuntimeConnectors(this, e.method, e.params)
      }
      const dispatchTurnId = currentContext?.activeDispatchTurnId ?? null
      const events = stream
        .translate(e, root)
        .map((event) => withDispatchTurnId(event, dispatchTurnId))
      for (const ev of events) {
        try {
          this.bus.emit("event", ev)
        } catch (error) {
          logger.error(
            { err: error, thread: key, eventType: ev.type },
            "codex runtime event listener failed"
          )
        }
      }
      if (
        events.some(
          (event) =>
            event.type === "turn.completed" || event.type === "turn.aborted"
        ) &&
        currentContext
      ) {
        currentContext.activeDispatchTurnId = null
      }
      if (
        e.kind === "child-exit" ||
        e.kind === "spawn-error" ||
        e.kind === "child-error"
      ) {
        const current = this.sessions.get(key)
        if (current?.runtime === runtime) {
          current.unexpectedExit = true
          this.trackUnexpectedRuntimeClose(key, current)
        }
      }
    }
  }

  private trackUnexpectedRuntimeClose(
    key: string,
    context: SessionContext
  ): void {
    const close = this.closeSessionContext(key, context)
    close.catch(() => {
      // The retained context and closeFailure are the authoritative quarantine
      // record. stopSession/stopAll/a later startSession retry this exact close.
    })
  }

  private async closeSessionContext(
    key: string,
    context: SessionContext
  ): Promise<void> {
    if (context.closePromise) return await context.closePromise
    context.runtime.off("event", context.listener)
    const closePromise = context.runtime.close()
    context.closePromise = closePromise
    try {
      await closePromise
      context.closeFailure = null
      if (context.chatBridgeStandbySlotId) {
        this.options.chatBridgeStandby?.releaseStandby(
          context.chatBridgeStandbySlotId
        )
      }
      if (this.sessions.get(key) === context) {
        this.sessions.delete(key)
      }
    } catch (error) {
      context.closeFailure = error
      throw error
    } finally {
      if (context.closePromise === closePromise) {
        context.closePromise = null
      }
    }
  }

  private addStartupCleanupQuarantine(
    key: string,
    context: StartupCleanupContext
  ): void {
    let contexts = this.startupCleanupQuarantines.get(key)
    if (!contexts) {
      contexts = new Set()
      this.startupCleanupQuarantines.set(key, contexts)
    }
    contexts.add(context)
  }

  private async closeAllCleanupQuarantines(): Promise<void> {
    const startupContexts = Array.from(
      this.startupCleanupQuarantines.entries()
    ).flatMap(([key, entries]) =>
      Array.from(entries, (context) => ({ key, context }))
    )
    const probeContexts = Array.from(this.probeCleanupQuarantines.values())
    if (startupContexts.length === 0 && probeContexts.length === 0) return
    const results = await Promise.allSettled([
      ...startupContexts.map(({ key, context }) =>
        this.closeStartupCleanupContext(key, context)
      ),
      ...probeContexts.map((context) => this.closeProbeCleanupContext(context)),
    ])
    const failures = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : []
    )
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        "Failed to clean up quarantined Codex runtimes"
      )
    }
  }

  private async withTrackedProbeClient<T>(
    source: string,
    client: CodexRpcClient,
    operation: (client: CodexRpcClient) => Promise<T>
  ): Promise<T> {
    await this.closeAllCleanupQuarantines()
    let outcome:
      | { readonly ok: true; readonly value: T }
      | { readonly ok: false; readonly error: unknown }
    try {
      outcome = { ok: true, value: await operation(client) }
    } catch (error) {
      outcome = { ok: false, error }
    }
    try {
      await this.closeTrackedProbeClient(client, source)
    } catch (cleanupError) {
      if (!outcome.ok) {
        throw new AggregateError(
          [outcome.error, cleanupError],
          `${source} failed and its Codex RPC cleanup also failed.`
        )
      }
      throw cleanupError
    }
    if (!outcome.ok) throw outcome.error
    return outcome.value
  }

  private async closeTrackedProbeClient(
    client: CodexRpcClient,
    source: string
  ): Promise<void> {
    let context = this.probeCleanupQuarantines.get(client)
    if (!context) {
      context = {
        client,
        source,
        closePromise: null,
        closeFailure: null,
      }
      this.probeCleanupQuarantines.set(client, context)
    }
    await this.closeProbeCleanupContext(context)
  }

  private async closeProbeCleanupContext(
    context: ProbeCleanupContext
  ): Promise<void> {
    if (context.closePromise) return await context.closePromise
    const closePromise = context.client.close({ idle: true })
    context.closePromise = closePromise
    try {
      await closePromise
      context.closeFailure = null
      this.probeCleanupQuarantines.delete(context.client)
    } catch (error) {
      context.closeFailure = error
      throw error
    } finally {
      if (context.closePromise === closePromise) {
        context.closePromise = null
      }
    }
  }

  private async closeStartupCleanupContext(
    key: string,
    context: StartupCleanupContext
  ): Promise<void> {
    if (context.closePromise) return await context.closePromise
    this.addStartupCleanupQuarantine(key, context)
    context.runtime.off("event", context.listener)
    const closePromise = context.runtime.close()
    context.closePromise = closePromise
    try {
      await closePromise
      const contexts = this.startupCleanupQuarantines.get(key)
      contexts?.delete(context)
      if (contexts?.size === 0) {
        this.startupCleanupQuarantines.delete(key)
      }
    } catch (error) {
      // Retry a failed close. Keep successful closes cached for a startup that
      // is still unwinding after stopSession closed its runtime.
      context.closePromise = null
      throw error
    }
  }

  private writeNativeEvent(
    threadId: string,
    native: CodexNativeEvent,
    runtime: CodexSessionRuntime
  ): void {
    const nativeEventLogger = this.options.nativeEventLogger
    if (!nativeEventLogger) return

    const observedAt = new Date().toISOString()
    const providerThreadId = runtime.getProviderThreadId()
    try {
      nativeEventLogger.write(
        {
          observedAt,
          event: {
            id: randomUUID(),
            kind: native.kind,
            provider: "codex",
            providerKind: "codex",
            providerInstanceId: this.options.providerInstanceId,
            threadId,
            createdAt: observedAt,
            method: native.method ?? `codex/${native.kind}`,
            ...(providerThreadId ? { providerThreadId } : {}),
            ...(native.requestId ? { requestId: native.requestId } : {}),
            payload: native,
          },
        },
        threadId
      )
    } catch {
      // Native observability must never interrupt provider delivery.
    }
  }

  private makeEnvironment(): NodeJS.ProcessEnv | undefined {
    const env: NodeJS.ProcessEnv = {}
    for (const item of this.options.environment ?? []) {
      if (!item.name) continue
      env[item.name] = item.value
    }
    const runtimeHome = this.resolveHomeLayout().runtimeHome
    if (runtimeHome) env.CODEX_HOME = runtimeHome
    const childEnv = codexProcessEnvironment(this.options.binaryPath, env)
    return Object.keys(childEnv).length > 0 ? childEnv : undefined
  }

  private authHomePath(): string | null {
    return this.resolveHomeLayout().authHome
  }

  private resolveHomeLayout(): CodexHomeLayout {
    return resolveCodexHomeLayout({
      homePath: this.options.homePath,
      shadowHomePath: this.options.shadowHomePath,
    })
  }

  private async fetchSkillsOnClient(
    trackedClient: CodexRpcClient,
    cwd: string
  ): Promise<ReadonlyArray<ProviderSkill>> {
    const response = await trackedClient.call(
      "skills/list",
      { cwds: [cwd] },
      8_000
    )
    return parseCodexSkillsListResponse(response, cwd)
  }

  private async fetchSkills(
    cwd: string
  ): Promise<ReadonlyArray<ProviderSkill>> {
    return this.withInitializedProbeClient(
      "Codex skills probe",
      cwd,
      (client) => this.fetchSkillsOnClient(client, cwd)
    )
  }

  private async withInitializedProbeClient<T>(
    source: string,
    cwd: string,
    operation: (client: CodexRpcClient) => Promise<T>
  ): Promise<T> {
    const client = new CodexRpcClient({
      binaryPath: this.options.binaryPath,
      cwd,
      env: this.makeEnvironment(),
      callTimeoutMs: 8_000,
    })
    return this.withTrackedProbeClient(
      source,
      client,
      async (trackedClient) => {
        await trackedClient.spawnChild()
        await trackedClient.call("initialize", {
          clientInfo: this.options.clientInfo,
          capabilities: { experimentalApi: true },
        })
        trackedClient.notify("initialized", {})
        return operation(trackedClient)
      }
    )
  }

  private async fetchModelsOnClient(
    trackedClient: CodexRpcClient
  ): Promise<ReadonlyArray<ProviderModel>> {
    const models: ProviderModel[] = []
    const seenCursors = new Set<string>()
    let pages = 0
    let cursor: string | undefined
    do {
      const response = await trackedClient.call(
        "model/list",
        cursor ? { cursor } : {},
        8_000
      )
      models.push(...parseCodexModelListResponse(response))
      const record = asRecord(response)
      cursor = readTrimmed(record, "nextCursor")
      pages += 1
      if (cursor) {
        if (seenCursors.has(cursor) || pages >= MAX_CODEX_MODEL_PAGES) {
          throw new Error(
            "Codex model pagination exceeded its bounded cursor sequence"
          )
        }
        seenCursors.add(cursor)
      }
    } while (cursor)
    return models
  }

  private async fetchModels(): Promise<ReadonlyArray<ProviderModel>> {
    return this.withInitializedProbeClient(
      "Codex models probe",
      process.cwd(),
      (client) => this.fetchModelsOnClient(client)
    )
  }
}

/** Attachments Codex reads as images: inline image data or an http(s) URL. */
function codexImageInputs(
  attachments: Parameters<typeof imageAttachments>[0]
): ReturnType<typeof imageAttachments> {
  return imageAttachments(attachments).filter((attachment) => {
    const parsed = parseBase64DataUrl(attachment.url)
    if (parsed) return parsed.mediaType.startsWith("image/")
    return /^https?:\/\//i.test(attachment.url.trim())
  })
}

function codexNativePoliciesForTurn(
  permissionLevel: string | null | undefined,
  chatMode: string | null | undefined
): CodexNativePolicies {
  if (chatMode === "plan") return codexNativePolicies("read-only")
  if (chatMode === "ask") return codexNativePolicies("read-only")
  if (chatMode === "security") return codexNativePolicies("ask-on-edit")
  return codexNativePolicies(normalizeLevel(permissionLevel))
}

/** Runtime-mode spellings the shared permission alias table understands. */
const CODEX_LEVEL_RUNTIME_MODES: ReadonlySet<string> = new Set([
  "read-only",
  "read",
  "ask",
  "ask-on-edit",
  "approval-required",
  "allow-edits",
  "auto-accept-edits",
  "full",
  "full-access",
  "bypass",
])

/**
 * Thread-level default policy. Interaction modes are mapped here; every
 * level spelling goes through the shared alias table (`normalizeLevel`), so
 * `full`/`full-access` mean allow-edits and only an explicit `bypass`
 * opens the danger-full-access sandbox. The turn's own policy
 * (`codexNativePoliciesForTurn`) still applies on every `turn/start`.
 */
export function codexNativePoliciesForSession(input: {
  readonly runtimeMode?: string | null
  readonly permissionLevel?: string | null
  readonly chatMode?: string | null
}): CodexNativePolicies {
  if (input.chatMode) {
    return codexNativePoliciesForTurn(input.permissionLevel, input.chatMode)
  }
  const runtimeMode = (input.runtimeMode ?? "").trim().toLowerCase()
  if (runtimeMode === "plan") return codexNativePolicies("read-only")
  if (runtimeMode === "security") return codexNativePolicies("ask-on-edit")
  // The host encodes an explicitly selected bypass as the runtime mode
  // "full-access". That label alone (e.g. on old bindings) is only allow-edits.
  if (
    runtimeMode === "full-access" &&
    normalizeLevel(input.permissionLevel) === "bypass"
  )
    return codexNativePolicies("bypass")
  if (CODEX_LEVEL_RUNTIME_MODES.has(runtimeMode)) {
    return codexNativePolicies(normalizeLevel(runtimeMode))
  }
  return codexNativePolicies(normalizeLevel(input.permissionLevel))
}

function codexNativePolicies(level: PermissionLevel): CodexNativePolicies {
  switch (level) {
    case "read-only":
    case "ask-on-edit":
      return {
        approvalPolicy: "untrusted",
        threadSandbox: "read-only",
        turnSandboxPolicy: { type: "readOnly" },
      }
    case "allow-edits":
      return {
        approvalPolicy: "on-request",
        threadSandbox: "workspace-write",
        turnSandboxPolicy: { type: "workspaceWrite" },
      }
    case "bypass":
      return {
        approvalPolicy: "never",
        threadSandbox: "danger-full-access",
        turnSandboxPolicy: { type: "dangerFullAccess" },
      }
  }
}

export function parseCodexModelListResponse(
  response: unknown
): ReadonlyArray<ProviderModel> {
  const data = asArray(asRecord(response).data)
  return data.flatMap((rawModel) => {
    const model = asRecord(rawModel)
    const slug = readTrimmed(model, "model") ?? readTrimmed(model, "slug")
    if (!slug) return []
    return [
      {
        slug,
        name: readTrimmed(model, "displayName") ?? toCodexDisplayName(slug),
        isCustom: false,
        capabilities: mapCodexModelCapabilities(model),
      },
    ]
  })
}

function codexAccountProbeStatus(response: unknown): {
  readonly status: "ready" | "error"
  readonly auth: CodexProviderStatusProbe["auth"]
  readonly message?: string
} {
  const record = asRecord(response)
  const account = asRecord(record.account)
  const hasAccount =
    record.account &&
    typeof record.account === "object" &&
    !Array.isArray(record.account)
  if (hasAccount) {
    const type = readTrimmed(account, "type")
    const label = codexAccountAuthLabel(account)
    const email = codexAccountEmail(account)
    return {
      status: "ready",
      auth: {
        status: "authenticated",
        ...(type ? { type } : {}),
        ...(label ? { label } : {}),
        ...(email ? { email } : {}),
      },
    }
  }

  if (record.requiresOpenaiAuth === true) {
    return {
      status: "error",
      auth: { status: "unauthenticated" },
      message:
        "Codex CLI is not authenticated. Run `codex login` and try again.",
    }
  }

  return { status: "ready", auth: { status: "unknown" } }
}

function codexAccountAuthLabel(
  account: Record<string, unknown>
): string | undefined {
  const type = readTrimmed(account, "type")
  if (type === "apiKey") return "OpenAI API Key"
  if (type === "amazonBedrock") return "Amazon Bedrock"
  if (type !== "chatgpt") return undefined

  switch (readTrimmed(account, "planType")) {
    case "free":
      return "ChatGPT Free Subscription"
    case "go":
      return "ChatGPT Go Subscription"
    case "plus":
      return "ChatGPT Plus Subscription"
    case "pro":
      return "ChatGPT Pro 20x Subscription"
    case "prolite":
      return "ChatGPT Pro 5x Subscription"
    case "team":
      return "ChatGPT Team Subscription"
    case "self_serve_business_usage_based":
    case "business":
      return "ChatGPT Business Subscription"
    case "enterprise_cbp_usage_based":
    case "enterprise":
      return "ChatGPT Enterprise Subscription"
    case "edu":
      return "ChatGPT Edu Subscription"
    case "unknown":
      return "ChatGPT Subscription"
    default:
      return undefined
  }
}

function codexAccountEmail(
  account: Record<string, unknown>
): string | undefined {
  if (readTrimmed(account, "type") !== "chatgpt") return undefined
  return readTrimmed(account, "email")
}

function toCodexDisplayName(value: string): string {
  return value
    .replace(/^gpt/i, "GPT")
    .replace(/-([a-z])/g, (_match, char: string) => `-${char.toUpperCase()}`)
}

function mapCodexModelCapabilities(
  model: Record<string, unknown>
): ModelCapabilities {
  const defaultReasoningEffort = readTrimmed(model, "defaultReasoningEffort")
  const reasoningOptions = asArray(model.supportedReasoningEfforts)
    .flatMap((item) => {
      const record = asRecord(item)
      const effort =
        typeof item === "string"
          ? item.trim()
          : readTrimmed(record, "reasoningEffort")
      if (!effort) return []
      const description = readTrimmed(record, "description")
      return [{ effort, description }]
    })
    .map(({ effort, description }) => ({
      id: effort,
      label: Object.hasOwn(REASONING_EFFORT_LABELS, effort)
        ? REASONING_EFFORT_LABELS[effort]
        : toCodexDisplayName(effort),
      ...(description ? { description } : {}),
      ...(effort === defaultReasoningEffort ? { isDefault: true } : {}),
    }))
  const currentValue = reasoningOptions.find((option) => option.isDefault)?.id
  const additionalSpeedTiers = asArray(model.additionalSpeedTiers).filter(
    (tier): tier is string => typeof tier === "string"
  )
  // `serviceTiers` replaced `additionalSpeedTiers`; Fast is catalog id
  // `priority` there.
  const serviceTiers = asArray(model.serviceTiers).map(asRecord)
  const serviceTier = (id: string) =>
    serviceTiers.find((tier) => readTrimmed(tier, "id") === id)
  const ultrafastTier = serviceTier("ultrafast")
  const ultrafastDescription = ultrafastTier
    ? readTrimmed(ultrafastTier, "description")
    : undefined
  const optionDescriptors: ProviderOptionDescriptor[] = []
  if (reasoningOptions.length > 0) {
    optionDescriptors.push({
      id: "reasoningEffort",
      label: "Reasoning",
      type: "select",
      options: reasoningOptions,
      ...(currentValue ? { currentValue } : {}),
    })
  }
  if (additionalSpeedTiers.includes("fast") || serviceTier("priority")) {
    optionDescriptors.push({
      id: "fastMode",
      label: "Fast Mode",
      type: "boolean",
    })
  }
  if (additionalSpeedTiers.includes("ultrafast") || ultrafastTier) {
    optionDescriptors.push({
      id: CODEX_ULTRAFAST_OPTION_ID,
      label: "Ultrafast",
      type: "boolean",
      ...(ultrafastDescription ? { description: ultrafastDescription } : {}),
    })
  }
  return { attachment: true, optionDescriptors }
}

function normalizeCwd(cwd: string | null | undefined): string {
  const trimmed = cwd?.trim()
  return trimmed ? path.resolve(expandTilde(trimmed)) : process.cwd()
}

function parseCodexSkillsListResponse(
  response: unknown,
  cwd: string
): ReadonlyArray<ProviderSkill> {
  const record = asRecord(response)
  const data = Array.isArray(record.data) ? record.data : []
  const matchingEntry = data.find((entry) => asRecord(entry).cwd === cwd)
  const rawSkills = matchingEntry
    ? asArray(asRecord(matchingEntry).skills)
    : data.flatMap((entry) => asArray(asRecord(entry).skills))

  return rawSkills.flatMap((rawSkill) => {
    const skill = asRecord(rawSkill)
    const name = readTrimmed(skill, "name")
    const skillPath = readTrimmed(skill, "path")
    if (!name || !skillPath) return []
    const interfaceRecord = asRecord(skill.interface)
    const parsedSkill: ProviderSkill = {
      name,
      path: skillPath,
      enabled: readBoolean(skill, "enabled", true),
      ...(readTrimmed(skill, "description")
        ? { description: readTrimmed(skill, "description") }
        : {}),
      ...(readTrimmed(skill, "scope")
        ? { scope: readTrimmed(skill, "scope") }
        : {}),
      ...(readTrimmed(interfaceRecord, "displayName")
        ? { displayName: readTrimmed(interfaceRecord, "displayName") }
        : {}),
      ...(readTrimmed(skill, "shortDescription") ||
      readTrimmed(interfaceRecord, "shortDescription")
        ? {
            shortDescription:
              readTrimmed(skill, "shortDescription") ||
              readTrimmed(interfaceRecord, "shortDescription"),
          }
        : {}),
    }
    return [parsedSkill]
  })
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function isCommandMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const code = (error as { code?: unknown }).code
  const message = errorMessage(error).toLowerCase()
  return code === "ENOENT" || message.includes("enoent")
}

function expandTilde(value: string): string {
  if (value === "~") return process.env.HOME ?? value
  if (value.startsWith("~/"))
    return path.join(process.env.HOME ?? "~", value.slice(2))
  return value
}

function isBinaryRunnable(binaryPath: string): boolean {
  const trimmed = binaryPath.trim()
  if (!trimmed || trimmed.includes("\0")) return false
  if (
    path.isAbsolute(trimmed) ||
    trimmed.includes("/") ||
    trimmed.includes("\\")
  ) {
    // Existence and executability are established by the async app-server
    // probe. This synchronous predicate performs lexical validation only.
    return true
  }
  // The async metadata/status probe establishes real availability. Avoid
  // spawning a CLI from this synchronous configuration predicate.
  return /^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(trimmed)
}

async function isBinaryRunnableAsync(binaryPath: string): Promise<boolean> {
  if (!isBinaryRunnable(binaryPath)) return false
  const trimmed = binaryPath.trim()
  if (
    !path.isAbsolute(trimmed) &&
    !trimmed.includes("/") &&
    !trimmed.includes("\\")
  ) {
    return true
  }
  try {
    await fs.promises.access(
      trimmed,
      process.platform === "win32" ? fs.constants.F_OK : fs.constants.X_OK
    )
    return true
  } catch {
    return false
  }
}

async function hasCodexAuthAsync(
  homePath: string | null,
  environment: ReadonlyArray<{
    readonly name: string
    readonly value: string
  }> = []
): Promise<boolean> {
  if (
    process.env.OPENAI_API_KEY ||
    environmentValue(environment, "OPENAI_API_KEY")
  ) {
    return true
  }
  if (!homePath) return await isCodexCliAuthenticatedAsync()
  for (const name of ["auth.json", "credentials.json", "config.json"]) {
    try {
      await fs.promises.access(path.join(homePath, name))
      return true
    } catch {
      // Ignore unreadable candidates and continue.
    }
  }
  return false
}

function environmentValue(
  environment: ReadonlyArray<{ readonly name: string; readonly value: string }>,
  name: string
): string | undefined {
  return (
    environment.find((item) => item.name === name)?.value.trim() || undefined
  )
}

function mergeCustomModels(
  base: ReadonlyArray<ProviderModel>,
  customModels: ReadonlyArray<string>
): ReadonlyArray<ProviderModel> {
  const seen = new Set(base.map((model) => model.slug))
  const out = [...base]
  for (const raw of customModels) {
    const slug = raw.trim()
    if (!slug || seen.has(slug)) continue
    seen.add(slug)
    out.push({
      slug,
      name: slug,
      context: "custom",
      tier: "Custom",
      isCustom: true,
      // Custom slugs have no trustworthy static capability metadata. The CLI
      // chooses defaults unless a future `model/list` response describes it.
      capabilities: null,
    })
  }
  return out
}
