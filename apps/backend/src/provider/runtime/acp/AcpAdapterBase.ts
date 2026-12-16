import { asRecord, isRecord, readString, readTrimmed } from "@betterc0de/schema"
import { randomUUID } from "node:crypto"
import { EventEmitter } from "node:events"
import {
  type ApprovalRequestId,
  type ModelSelection,
  type ProviderAdapterShape,
  type ProviderApprovalDecision,
  type ProviderCapabilities,
  type ProviderKind,
  type ProviderModel,
  type ProviderRuntimeEvent,
  type ProviderSendTurnInput,
  type ProviderSession,
  type ProviderSkill,
  type ProviderSlashCommand,
  type ProviderThreadSnapshot,
  type ThreadId,
  type TurnId,
} from "../contracts"
import type { EventNdjsonLogger } from "../EventNdjsonLogger"
import { AcpRpcTimeoutError, acpTurnFailureMessage } from "./AcpJsonRpcClient"
import {
  mergeAcpCustomModels,
  resolveAcpAdvertisedModelId,
  resolveAcpConfigUpdates,
} from "./AcpSessionConfig"
import {
  acpPromptCapabilities,
  acpTurnOutcome,
  createAcpRuntime,
  extractTextContentFromToolCallContent,
  isTerminalTool,
  type AcpEvent,
  type AcpExit,
  type AcpMode,
  type AcpModeState,
  type AcpPermissionRequest,
  type AcpPlanUpdate,
  type AcpRuntime,
  type AcpRuntimeOptions,
  type AcpRuntimeProfile,
  type AcpRuntimeSettings,
  type AcpStarted,
  type AcpToolCallState,
} from "./AcpRuntimeBase"
import {
  redactAcpMcpSecrets,
  resolveAcpMcpServers,
  type AcpMcpServer,
  type AcpMcpServerResolver,
} from "./AcpMcpServers"
import {
  pendingRequestKindFromDecisionKind,
  StalePendingProviderRequestError,
} from "../pendingRequestErrors"
import { prependProviderHistoryForFreshSession } from "../ProviderHistoryPrompt"
import { boundedRetainedText } from "../boundedRetainedText"
import {
  attachmentNotice,
  splitAttachmentsForImageInput,
} from "../attachmentContent"
import {
  newCleanupQuarantineState,
  recordCleanupQuarantineFailure,
  retryCleanupQuarantines,
  type CleanupQuarantineState,
} from "../CleanupQuarantine"
import { logger } from "../../../observability/logger"
import {
  configuredAgentAllowMayAutoApprove,
  currentAgentPermissionRuntimeContext,
  evaluateConfiguredAgentToolPermission,
} from "../../agent-permission-runtime"
import { providerRuntimeModeForLevel } from "../../permissions"

/**
 * Provider-neutral adapter over an {@link AcpRuntime}: session lifecycle,
 * turn dispatch, permission routing, cleanup quarantine, event projection.
 *
 * Every way a concrete CLI diverges — identity, binary resolution, model
 * discovery, protocol extensions, the read-only ceiling, how a missing safe
 * mode or a rejected model update is treated — is a field on
 * {@link AcpProviderProfile}. This file must stay free of per-vendor
 * knowledge (a structure test enforces that); the protocol helpers it imports
 * from `../cursor/` are generic ACP code that merely lives there.
 */

const ACP_RESUME_VERSION = 1 as const
const METADATA_CACHE_TTL_MS = 15 * 60 * 1000
const ACP_PLAN_MODE_ALIASES = ["plan", "architect"]
const ACP_IMPLEMENT_MODE_ALIASES = [
  "code",
  "agent",
  "default",
  "chat",
  "implement",
]
const ACP_APPROVAL_MODE_ALIASES = ["ask"]
const ACP_SECURITY_MODE_ALIASES = ["security", "audit"]

const CAPABILITIES: ProviderCapabilities = {
  supportsStreaming: true,
  supportsTools: true,
  supportsApprovals: true,
  supportsResume: true,
  managesOwnLifecycle: true,
}

/** `raw.source` for native-event logging and projected events. */
export type AcpNativeLogSource = "acp.jsonrpc" | `acp.${string}.extension`

import { CHAT_BRIDGE_SERVER } from "../../../services/chat-bridge/contracts"

export interface AcpAdapterOptions<
  TSettings extends AcpRuntimeSettings = AcpRuntimeSettings,
> {
  readonly providerInstanceId?: string
  readonly continuationKey?: string
  readonly binaryPath?: string | null
  readonly environment?: ReadonlyArray<{
    readonly name: string
    readonly value: string
  }>
  readonly customModels?: ReadonlyArray<string>
  readonly clientInfo?: {
    readonly name: string
    readonly title: string
    readonly version: string
  }
  readonly nativeEventLogger?: EventNdjsonLogger | null
  readonly runtimeFactory?: AcpRuntimeFactory<TSettings>
  readonly resolveMcpServers?: AcpMcpServerResolver
  readonly resolveOrchestratorServer?: import("../../../services/orchestrator/mcp").OrchestratorServerResolver
  readonly resolveChatBridgeServer?: import("../../../services/chat-bridge/contracts").ChatBridgeServerResolver
}

export type AcpRuntimeFactory<
  TSettings extends AcpRuntimeSettings = AcpRuntimeSettings,
> = (input: AcpRuntimeOptions<TSettings>) => AcpRuntime

export interface AcpStartSessionInput {
  readonly threadId: ThreadId
  readonly cwd?: string | null
  readonly modelSelection?: ModelSelection | null
  readonly resumeCursor?: unknown | null
  readonly runtimeMode?: string | null
}

export interface UserInputQuestion {
  readonly id: string
  readonly header: string
  readonly question: string
  readonly options?: Array<{
    readonly label: string
    readonly description?: string
  }>
  readonly multiSelect?: boolean
}

export interface PendingUserInput {
  readonly questions: UserInputQuestion[]
  readonly resolve: (answers: Record<string, unknown>) => void
}

export interface AcpEventBase {
  readonly threadId: string
  readonly provider: ProviderKind
  readonly providerKind: ProviderKind
  readonly providerInstanceId: string
  readonly eventId: string
  readonly at: number
  readonly createdAt?: string
}

/**
 * What a profile's `registerExtensions` hook may reach into. Everything is a
 * function because the session context does not exist until `runtime.start()`
 * has returned, while extension handlers are registered before that.
 */
export interface AcpExtensionContext {
  readonly threadKey: string
  readonly pendingUserInputs: Map<string, PendingUserInput>
  /** False before the session exists and after it was stopped. */
  isActive(): boolean
  activeTurnId(): TurnId | undefined
  eventBase(): AcpEventBase
  emitEvent(event: ProviderRuntimeEvent): void
  logNative(method: string, payload: unknown, source: AcpNativeLogSource): void
  emitPlanUpdate(
    payload: AcpPlanUpdate,
    rawPayload: unknown,
    source: AcpNativeLogSource,
    method: string
  ): void
}

export interface AcpProviderProfile<
  TSettings extends AcpRuntimeSettings,
  TOptions extends AcpAdapterOptions<TSettings>,
> {
  readonly kind: ProviderKind
  readonly displayName: string
  /** Short name used in messages and error text ("<label> ACP …"). */
  readonly label: string
  readonly defaultInstanceId: string
  /** `continuationKey` defaults to `<continuationPrefix>:<instanceId>`. */
  readonly continuationPrefix: string
  /** `<errorCodePrefix>_STARTUP_IN_PROGRESS`, `_CLEANUP_QUARANTINED`, … */
  readonly errorCodePrefix: string
  /** Thread id stamped on native-event logs of the model-discovery probe. */
  readonly modelProbeThreadId: string
  readonly isConfigured: (options: TOptions) => boolean
  /**
   * Runtime settings for a fresh child. May reject (e.g. the CLI binary
   * cannot be verified); the rejection propagates out of `startSession`.
   */
  readonly resolveRuntimeSettings: (options: TOptions) => Promise<TSettings>
  readonly runtimeProfile: AcpRuntimeProfile<TSettings>
  readonly models: {
    /** Base list used when the probe is skipped or fails (before custom-model merge). */
    readonly fallback: (
      options: TOptions,
      identity: string | null
    ) => ReadonlyArray<ProviderModel>
    /** Live inventory read off a started probe session; empty usually uses fallback. */
    readonly fromStarted: (started: AcpStarted) => ReadonlyArray<ProviderModel>
    /** Some agents explicitly advertise an empty model list. */
    readonly isEmptyAuthoritative?: (started: AcpStarted) => boolean
    /** Namespace a cached list by the account selected in the CLI. */
    readonly cacheIdentity?: (
      options: TOptions,
      input: { readonly force: boolean }
    ) => string | null | Promise<string | null>
    readonly onLiveModels?: (
      options: TOptions,
      models: ReadonlyArray<ProviderModel>,
      identity: string | null
    ) => void
    /**
     * Which timestamp the cache gets when `isConfigured()` is false:
     * `"probe-start"` = the `Date.now()` captured on entry to
     * `availableModels`, `"now"` = a fresh `Date.now()`. Preserved per
     * provider rather than unified.
     */
    readonly unconfiguredCheckedAt: "probe-start" | "now"
  }
  /**
   * Consulted BEFORE durable grants on every permission request. A non-null
   * result denies the tool with `tool.denied` and never opens an approval —
   * an "always allow" rule cannot punch through it.
   */
  readonly permissionCeiling?: (input: {
    readonly runtimeMode: string | null | undefined
    readonly kind: string
  }) => { readonly reason: string } | null
  /** Vendor `onExtRequest`/`onExtNotification` registrations. */
  readonly registerExtensions?: (
    runtime: AcpRuntime,
    context: AcpExtensionContext
  ) => void
  /**
   * Whether the provider can ever open a `user-input.requested` event. When
   * false, answering one is a `<errorCodePrefix>_REQUEST_KIND_UNSUPPORTED`
   * (409) rather than a stale-request error.
   */
  readonly supportsUserInput: boolean
  /** A rejected `setModel` during session configuration: fail, or keep the CLI's default. */
  readonly setModelFailure: "throw" | "ignore"
  /**
   * A plan/ask/security intent for which the session advertises no matching
   * mode: fail closed with the provider's error, or leave the native mode.
   */
  readonly missingSafeMode:
    | {
        readonly behaviour: "throw"
        readonly error: (intent: string, compatibleMode: string) => Error
      }
    | { readonly behaviour: "keep-native" }
  /** Mode ids accepted when an approval/read-only intent is requested (defaults to `["ask"]`). */
  readonly approvalModeAliases?: ReadonlyArray<string>
  /** Mode ids preferred when `auto-accept-edits` (`allow-edits`) is requested. */
  readonly autoAcceptEditsModeAliases?: ReadonlyArray<string>
}

/**
 * Turn snapshots only back `readThread`/`rollbackThread`. They keep the
 * user's own prompt (never the replayed history prefix) and a bounded number
 * of turns, so a long session does not pin every prompt it ever sent.
 */
const MAX_RETAINED_ACP_TURNS = 50

interface SessionContext {
  permissionRuntimeMode: string | null
  readonly orchestrationConfig: string
  readonly chatBridgeConfig: string
  session: ProviderSession
  readonly runtime: AcpRuntime
  readonly pendingApprovals: Map<string, PendingApproval>
  readonly pendingUserInputs: Map<string, PendingUserInput>
  readonly unsubscribeRuntime: () => void
  readonly unsubscribeExit: () => void
  readonly turns: Array<{ id: TurnId; items: unknown[] }>
  readonly modelSelection?: ModelSelection | null
  activeTurnId: TurnId | null
  activeDispatchTurnId: string | null
  lastPlanFingerprint: string | null
  /** ACP session id whose first prompt already carried the thread history. */
  historySeededSessionId: string | null
  stopped: boolean
  stopComplete: boolean
  stopPromise: Promise<void> | null
}

interface RuntimeCleanupContext extends CleanupQuarantineState {
  readonly runtime: AcpRuntime
}

interface PendingSessionStartup {
  runtime: AcpRuntime | null
  cancelled: boolean
  promise: Promise<ProviderSession> | null
}

interface PendingApproval {
  readonly permissionRequest: AcpPermissionRequest
  readonly resolve: (decision: ProviderApprovalDecision) => void
}

interface MetadataCache<T> {
  readonly checkedAt: number
  readonly value: T
}

export class AcpAdapterBase<
  TSettings extends AcpRuntimeSettings,
  TOptions extends AcpAdapterOptions<TSettings>,
> implements ProviderAdapterShape {
  readonly provider: ProviderKind
  readonly displayName: string
  readonly capabilities = CAPABILITIES
  readonly supportsLiveRuntimeModeChange = true

  private readonly bus = new EventEmitter()
  private readonly sessions = new Map<string, SessionContext>()
  private readonly runtimeCleanupQuarantines = new Map<
    AcpRuntime,
    RuntimeCleanupContext
  >()
  private pendingSessionStartup: PendingSessionStartup | null = null
  private modelsCache: MetadataCache<ReadonlyArray<ProviderModel>> | null = null
  private modelsCacheIdentity: string | null = null
  // In-flight dedup: concurrent cold-cache callers (several listInstances
  // at app start) must share ONE probe child instead of spawning one each.
  private modelsInFlight: Promise<ReadonlyArray<ProviderModel>> | null = null

  constructor(
    protected readonly profile: AcpProviderProfile<TSettings, TOptions>,
    protected readonly options: TOptions
  ) {
    this.provider = profile.kind
    this.displayName = profile.displayName
  }

  isConfigured(): boolean {
    return this.profile.isConfigured(this.options)
  }

  async availableModels(
    input: { readonly force?: boolean } = {}
  ): Promise<ReadonlyArray<ProviderModel>> {
    const now = Date.now()
    const identity =
      (await this.profile.models.cacheIdentity?.(this.options, {
        force: input.force === true,
      })) ?? null
    if (identity !== this.modelsCacheIdentity) {
      this.modelsCacheIdentity = identity
      this.modelsCache = null
      this.modelsInFlight = null
    }
    if (
      !input.force &&
      this.modelsCache &&
      now - this.modelsCache.checkedAt < METADATA_CACHE_TTL_MS
    ) {
      return this.modelsCache.value
    }
    if (this.modelsInFlight) return this.modelsInFlight
    const probe = this.fetchAvailableModels(now, identity).finally(() => {
      if (this.modelsInFlight === probe) this.modelsInFlight = null
    })
    this.modelsInFlight = probe
    return probe
  }

  private async fetchAvailableModels(
    startedAt: number,
    identity: string | null
  ): Promise<ReadonlyArray<ProviderModel>> {
    const fallback = mergeAcpCustomModels(
      this.profile.models.fallback(this.options, identity),
      this.options.customModels ?? []
    )
    if (!this.isConfigured()) {
      if (identity === this.modelsCacheIdentity)
        this.modelsCache = {
          checkedAt:
            this.profile.models.unconfiguredCheckedAt === "probe-start"
              ? startedAt
              : Date.now(),
          value: fallback,
        }
      return fallback
    }

    try {
      await this.closeAllRuntimeCleanupQuarantines()
      const runtime = await this.createRuntime(
        normalizeCwd(null),
        null,
        this.profile.modelProbeThreadId
      )
      let completedProbe = false
      try {
        const started = await runtime.start()
        const live = this.profile.models.fromStarted(started)
        const authoritative =
          live.length > 0 ||
          this.profile.models.isEmptyAuthoritative?.(started) === true
        const models = authoritative
          ? mergeAcpCustomModels(live, this.options.customModels ?? [])
          : fallback
        if (identity === this.modelsCacheIdentity) {
          this.modelsCache = { checkedAt: Date.now(), value: models }
          if (authoritative)
            this.profile.models.onLiveModels?.(this.options, live, identity)
        }
        completedProbe = authoritative
        return models
      } finally {
        await this.closeTrackedRuntime(runtime, completedProbe)
      }
    } catch {
      if (identity === this.modelsCacheIdentity)
        this.modelsCache = { checkedAt: Date.now(), value: fallback }
      return fallback
    }
  }

  async availableSkills(): Promise<ReadonlyArray<ProviderSkill>> {
    return []
  }

  async availableSlashCommands(): Promise<ReadonlyArray<ProviderSlashCommand>> {
    return []
  }

  async startSession(input: AcpStartSessionInput): Promise<ProviderSession> {
    if (this.pendingSessionStartup) {
      throw Object.assign(
        new Error(
          `Another ${this.profile.label} ACP startup cleanup is already in progress.`
        ),
        {
          code: `${this.profile.errorCodePrefix}_STARTUP_IN_PROGRESS`,
          statusCode: 503,
        }
      )
    }
    const startup: PendingSessionStartup = {
      runtime: null,
      cancelled: false,
      promise: null,
    }
    this.pendingSessionStartup = startup
    const operation = this.startSessionWithAdmission(input, startup)
    startup.promise = operation
    try {
      return await operation
    } finally {
      if (this.pendingSessionStartup === startup) {
        this.pendingSessionStartup = null
      }
    }
  }

  private assertStartupActive(startup: PendingSessionStartup): void {
    if (startup.cancelled) {
      throw new Error(
        `${this.profile.label} ACP session startup was cancelled.`
      )
    }
  }

  private async startSessionWithAdmission(
    input: AcpStartSessionInput,
    startup: PendingSessionStartup
  ): Promise<ProviderSession> {
    try {
      await this.closeAllRuntimeCleanupQuarantines()
      this.pruneCleanedStoppedSessions()
    } catch (error) {
      throw Object.assign(
        new Error(
          `${this.profile.label} ACP startup is quarantined until prior runtime cleanup succeeds.`,
          { cause: error }
        ),
        {
          code: `${this.profile.errorCodePrefix}_CLEANUP_QUARANTINED`,
          statusCode: 503,
        }
      )
    }
    this.assertStartupActive(startup)
    const key = input.threadId as string
    const existing = this.sessions.get(key)
    if (existing) await this.stopSession(input.threadId)
    this.assertStartupActive(startup)

    const cwd = normalizeCwd(input.cwd)
    const resumeSessionId = readAcpResumeSessionId(input.resumeCursor)
    const [rawConfiguredServers, teamServer, chatBridgeServer] =
      await Promise.all([
        this.resolveSessionMcpServers(cwd),
        this.options.resolveOrchestratorServer?.(cwd, key) ??
          Promise.resolve(null),
        this.options.resolveChatBridgeServer?.(cwd, key) ??
          Promise.resolve(null),
      ])
    const configuredServers = rawConfiguredServers.filter(
      (server) =>
        server.name !== "betterc0de_orchestrator" &&
        server.name !== CHAT_BRIDGE_SERVER
    )
    this.assertStartupActive(startup)
    const internalServers: AcpMcpServer[] = []
    if (chatBridgeServer) {
      internalServers.push({
        name: CHAT_BRIDGE_SERVER,
        type: "http",
        url: chatBridgeServer.url,
        headers: Object.entries(chatBridgeServer.headers).map(
          ([name, value]) => ({ name, value })
        ),
      })
    }
    if (teamServer) {
      internalServers.push({
        name: "betterc0de_orchestrator",
        type: "http",
        url: teamServer.url,
        headers: Object.entries(teamServer.headers).map(([name, value]) => ({
          name,
          value,
        })),
      })
    }
    const mcpServers: ReadonlyArray<AcpMcpServer> =
      internalServers.length > 0
        ? [...internalServers, ...configuredServers]
        : configuredServers
    const runtime = await this.createRuntime(
      cwd,
      resumeSessionId,
      key,
      mcpServers
    )
    startup.runtime = runtime
    const pendingApprovals = new Map<string, PendingApproval>()
    const pendingUserInputs = new Map<string, PendingUserInput>()
    let context: SessionContext | null = null

    const unsubscribeRuntime = runtime.onEvent((event) => {
      if (context && !context.stopped) this.handleRuntimeEvent(context, event)
    })
    const unsubscribeExit =
      runtime.onExit?.((event) => {
        if (context && !context.stopped) {
          this.handleRuntimeExit(context, event)
        }
      }) ?? (() => {})
    runtime.onPermissionRequest(async (permissionRequest) => {
      const request = asRecord(permissionRequest.raw)
      if (
        !context ||
        context.stopped ||
        (request.sessionId !== undefined &&
          request.sessionId !== context.session.providerThreadId) ||
        asRecord(request._meta).isReplay === true
      ) {
        return { outcome: { outcome: "cancelled" } }
      }
      const allowOnce = selectPermissionOption(request, ["allow_once"])
      const rejectOnce = selectPermissionOption(request, [
        "reject_once",
        "reject",
      ])
      const permissionTool = canonicalRequestTypeFromAcpKind(
        permissionRequest.kind
      )
      // A profile ceiling (e.g. read-only enforced per tool call because the
      // agent advertises no read-only mode) is checked before durable grants
      // so an "always allow" rule cannot punch a hole in the mode the user
      // chose.
      const ceiling = this.profile.permissionCeiling?.({
        runtimeMode: context.permissionRuntimeMode,
        kind: permissionRequest.kind,
      })
      if (ceiling) {
        this.emitEvent({
          ...this.eventBase(key),
          turnId: context.activeTurnId ?? undefined,
          type: "tool.denied",
          payload: {
            toolName: permissionTool,
            reason: ceiling.reason,
          },
        })
        return permissionOutcome(rejectOnce)
      }
      const durable = evaluateConfiguredAgentToolPermission({
        threadId: key,
        toolName: permissionTool,
        toolInput: permissionRequest.raw,
      })
      if (durable?.decision === "deny") {
        this.emitEvent({
          ...this.eventBase(key),
          turnId: context.activeTurnId ?? undefined,
          type: "tool.denied",
          payload: {
            toolName: permissionTool,
            reason: durable.reason,
          },
        })
        return permissionOutcome(rejectOnce)
      }
      const live = currentAgentPermissionRuntimeContext(key)
      const granted =
        durable &&
        durable.source !== "default" &&
        durable.decision === "allow" &&
        configuredAgentAllowMayAutoApprove(key)
      // The session mode can lag a live downgrade. A bound turn must still
      // have explicit bypass and a default policy, with no trust restriction.
      const bypass =
        context.permissionRuntimeMode === "full-access" &&
        (!live
          ? !durable
          : durable?.source === "default" &&
            providerRuntimeModeForLevel(live.permissionLevel) ===
              "full-access" &&
            configuredAgentAllowMayAutoApprove(key))
      if (allowOnce && (granted || bypass)) return permissionOutcome(allowOnce)
      const requestId = randomUUID()
      const turnId = context.activeTurnId ?? undefined
      const decisionPromise = waitForApprovalDecision(
        pendingApprovals,
        requestId,
        permissionRequest
      )
      try {
        this.emitEvent({
          ...this.eventBase(key),
          turnId,
          requestId,
          raw: {
            source: "acp.jsonrpc",
            method: "session/request_permission",
            payload: permissionRequest.raw,
          },
          type: "request.opened",
          // Only a one-shot approval can be delegated to the hub. Preserve
          // ACP's real request type, detail and raw arguments for policy and UI.
          ...(allowOnce ? { kind: "tool_approval" as const } : {}),
          payload: {
            requestType: permissionTool,
            detail:
              permissionRequest.detail ??
              safeJson(permissionRequest.raw)?.slice(0, 2000) ??
              `${this.profile.label} permission request`,
            args: permissionRequest.raw,
          },
        })
      } catch (error) {
        pendingApprovals
          .get(requestId)
          ?.resolve({ kind: "tool_approval", decision: "deny" })
        throw error
      }
      const decision = await decisionPromise
      if (context.stopped) return { outcome: { outcome: "cancelled" } }
      this.emitEvent({
        ...this.eventBase(key),
        turnId,
        requestId,
        type: "request.resolved",
        payload: {
          requestType: permissionTool,
          decision:
            decision.kind === "tool_approval" ? decision.decision : "deny",
        },
      })
      return permissionOutcome(
        decision.kind === "tool_approval" && decision.decision === "approve"
          ? (allowOnce ?? selectPermissionOption(request, ["allow_always"]))
          : rejectOnce
      )
    })
    this.profile.registerExtensions?.(runtime, {
      threadKey: key,
      pendingUserInputs,
      isActive: () => Boolean(context && !context.stopped),
      activeTurnId: () => context?.activeTurnId ?? undefined,
      eventBase: () => this.eventBase(key),
      emitEvent: (event) => this.emitEvent(event),
      logNative: (method, payload, source) =>
        this.logNative(key, method, payload, source),
      emitPlanUpdate: (payload, rawPayload, source, method) => {
        if (!context) return
        this.emitPlanUpdate(context, payload, rawPayload, source, method)
      },
    })

    let started: Awaited<ReturnType<AcpRuntime["start"]>>
    try {
      this.assertStartupActive(startup)
      started = await runtime.start()
      this.assertStartupActive(startup)
      await this.applySessionConfiguration({
        runtime,
        runtimeMode: input.runtimeMode ?? null,
        chatMode: null,
        modelSelection: this.modelSelectionForInstance(input.modelSelection),
      })
      this.assertStartupActive(startup)
    } catch (error) {
      unsubscribeRuntime()
      unsubscribeExit()
      try {
        await this.closeTrackedRuntime(runtime)
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          `${this.profile.label} ACP session startup failed and runtime cleanup also failed.`
        )
      }
      throw error
    }

    const now = Date.now()
    const runtimeMode = normalizeProviderRuntimeMode(input.runtimeMode)
    const session: ProviderSession = {
      threadId: key,
      providerInstanceId: this.providerInstanceId(),
      providerThreadId: started.sessionId,
      resumeCursor: {
        schemaVersion: ACP_RESUME_VERSION,
        sessionId: started.sessionId,
      },
      continuationKey: this.continuationKey(),
      status: "ready",
      cwd,
      activeTurnId: null,
      runtimeMode,
      createdAt: now,
      updatedAt: now,
    }
    context = {
      permissionRuntimeMode: runtimeMode,
      orchestrationConfig: JSON.stringify(teamServer ?? null),
      chatBridgeConfig: JSON.stringify(chatBridgeServer ?? null),
      session,
      runtime,
      pendingApprovals,
      pendingUserInputs,
      unsubscribeRuntime,
      unsubscribeExit,
      turns: [],
      modelSelection: input.modelSelection ?? null,
      activeTurnId: null,
      activeDispatchTurnId: null,
      lastPlanFingerprint: null,
      historySeededSessionId: null,
      stopped: false,
      stopComplete: false,
      stopPromise: null,
    }
    this.sessions.set(key, context)

    this.emitEvent({
      ...this.eventBase(key),
      type: "session.started",
      payload: { resume: started.initializeResult },
    })
    this.emitEvent({
      ...this.eventBase(key),
      type: "session.state.changed",
      payload: {
        state: "ready",
        reason: `${this.profile.label} ACP session ready`,
      },
    })
    this.emitEvent({
      ...this.eventBase(key),
      type: "thread.started",
      payload: { providerThreadId: started.sessionId },
    })

    return session
  }

  async listSessions(): Promise<ReadonlyArray<ProviderSession>> {
    return Array.from(this.sessions.values(), (context) => ({
      ...context.session,
    }))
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
    const key = input.threadId as string
    let context = this.sessions.get(key)
    if (!context || context.stopped) {
      await this.startSession({
        threadId: input.threadId as ThreadId,
        cwd: input.projectPath ?? undefined,
        modelSelection: input.modelSelection ?? null,
        runtimeMode: runtimeModeForAcpTurn(input),
      })
      context = this.sessions.get(key)
    }
    if (!context) {
      throw new Error(
        `${this.profile.label} session not found for thread ${key}`
      )
    }

    const turnId = randomUUID() as TurnId
    const modelSelection = this.modelSelectionForInstance(input.modelSelection)
    // A turn without a permission level never inherits the session's stored
    // mode: a session started at full access must not keep auto-approving
    // for a later caller that did not ask for it. No mode means every
    // permission request is forwarded to the user.
    const runtimeMode = runtimeModeForAcpTurn(input)
    // Install the current ceiling before configuration can invoke callbacks.
    context.permissionRuntimeMode = runtimeMode
    await this.applySessionConfiguration({
      runtime: context.runtime,
      runtimeMode,
      chatMode: input.chatMode ?? null,
      modelSelection,
    })
    this.updateSession(context, { runtimeMode })
    const modelId = resolveAcpAdvertisedModelId(
      modelSelection?.model ?? input.modelId,
      context.runtime.getConfigOptions()
    )
    context.activeTurnId = turnId
    context.activeDispatchTurnId = input.dispatchTurnId ?? null
    context.lastPlanFingerprint = null
    this.updateSession(context, { status: "running", activeTurnId: turnId })
    this.emitEvent({
      ...this.eventBase(key),
      turnId,
      type: "turn.started",
      payload: {
        model: modelId,
        ...(input.dispatchTurnId
          ? { dispatchTurnId: input.dispatchTurnId }
          : {}),
      },
    })

    try {
      const currentPrompt = input.message.trim()
      if (!currentPrompt) {
        throw new Error(
          `${this.profile.label} turn requires a non-empty message`
        )
      }
      // Start (idempotent) before building the prompt: only now do we know
      // whether `session/load` actually resumed or fell back to `session/new`.
      // A fallback session is empty and needs the history seed exactly like a
      // fresh one; a session we already seeded (same ACP session id) does not.
      const started = await context.runtime.start()
      const seeded =
        started.resumed || context.historySeededSessionId === started.sessionId
      // Images go to the agent as ACP image blocks when it advertised
      // `promptCapabilities.image`; anything it cannot read is listed in the
      // prompt and announced to the user instead of vanishing.
      const attachmentContent = splitAttachmentsForImageInput(
        input.attachments,
        { acceptsImages: acpPromptCapabilities(started.initializeResult).image }
      )
      if (attachmentContent.unsupported.length > 0) {
        this.emitEvent({
          ...this.eventBase(key),
          turnId,
          type: "runtime.warning",
          willRetry: false,
          payload: {
            message: `${this.profile.displayName} cannot receive ${
              attachmentContent.unsupported.length === 1
                ? "this attachment"
                : `these ${attachmentContent.unsupported.length} attachments`
            } directly; only ${
              attachmentContent.unsupported.length === 1
                ? "its name was"
                : "their names were"
            } sent.`,
          },
        })
      }
      const prompt = prependProviderHistoryForFreshSession({
        history: input.history,
        currentPrompt:
          currentPrompt + attachmentNotice(attachmentContent.unsupported),
        resumed: seeded,
      })
      const result = await context.runtime.prompt({
        prompt: [
          { type: "text", text: prompt },
          ...attachmentContent.images.map((image) => ({
            type: "image",
            mimeType: image.mediaType,
            data: image.base64,
          })),
        ],
      })
      context.historySeededSessionId = started.sessionId
      context.turns.push({
        id: turnId,
        items: [
          {
            prompt: boundedRetainedText(currentPrompt),
            stopReason: readTrimmed(result, "stopReason") ?? null,
          },
        ],
      })
      if (context.turns.length > MAX_RETAINED_ACP_TURNS) {
        context.turns.splice(0, context.turns.length - MAX_RETAINED_ACP_TURNS)
      }
      context.activeTurnId = null
      this.updateSession(context, { status: "ready", activeTurnId: null })
      const turnUsage =
        result &&
        typeof result.usage === "object" &&
        result.usage !== null &&
        !Array.isArray(result.usage)
          ? result.usage
          : undefined
      const stopReason = readTrimmed(result, "stopReason") ?? null
      this.emitEvent({
        ...this.eventBase(key),
        turnId,
        type: "turn.completed",
        payload: {
          ...acpTurnOutcome(stopReason, this.profile.label),
          stopReason,
          ...(turnUsage ? { usage: turnUsage } : {}),
          ...(input.dispatchTurnId
            ? { dispatchTurnId: input.dispatchTurnId }
            : {}),
        },
      })
      context.activeDispatchTurnId = null
    } catch (error) {
      if (context.stopped) throw error
      context.activeTurnId = null
      this.updateSession(context, { status: "error", activeTurnId: null })
      const publicMessage = acpTurnFailureMessage(error, this.profile.label)
      // The agent's own explanation (expired login, crash) is on its stderr;
      // it goes to the log and the diagnostic detail, not the transcript.
      const stderr = context.runtime.diagnostics?.() ?? ""
      logger.warn(
        {
          err: error,
          thread: key,
          label: this.profile.label,
          ...(stderr ? { stderr } : {}),
        },
        "acp turn failed"
      )
      this.emitEvent({
        ...this.eventBase(key),
        turnId,
        type: "turn.completed",
        payload: {
          state: "failed",
          errorMessage: publicMessage,
          ...(input.dispatchTurnId
            ? { dispatchTurnId: input.dispatchTurnId }
            : {}),
        },
      })
      context.activeDispatchTurnId = null
      this.emitEvent({
        ...this.eventBase(key),
        turnId,
        type: "runtime.error",
        payload: {
          message: publicMessage,
          class: "provider_error",
          ...(stderr ? { detail: { stderr } } : {}),
        },
      })
      // Timing out the local RPC doesn't stop the peer's prompt. Retire the
      // transport before a retry can receive updates from the old turn.
      if (
        error instanceof AcpRpcTimeoutError &&
        error.method === "session/prompt"
      ) {
        await this.stopSession(input.threadId as ThreadId, turnId).catch(
          (cleanupError) => {
            logger.warn(
              { err: cleanupError, thread: key },
              "acp timed-out session cleanup failed"
            )
          }
        )
      }
      throw error
    }
  }

  async interruptTurn(threadId: ThreadId): Promise<void> {
    const context = this.sessions.get(threadId as string)
    if (!context || context.stopped) return
    settlePending(context)
    await context.runtime.cancel()
  }

  async respondToRequest(
    threadId: ThreadId,
    requestId: ApprovalRequestId,
    decision: ProviderApprovalDecision
  ): Promise<void> {
    const context = this.ensureContext(threadId)
    const key = requestId as string
    if (decision.kind === "tool_approval") {
      const pending = context.pendingApprovals.get(key)
      if (!pending) {
        throw new StalePendingProviderRequestError("approval", requestId)
      }
      pending.resolve(decision)
      return
    }
    if (!this.profile.supportsUserInput) {
      // A provider with no user-input request over ACP never opens one, so an
      // always-empty map would report every answer as a *stale* request and
      // send users hunting for a restart problem that does not exist. Say
      // what is actually going on.
      throw Object.assign(
        new Error(
          `${this.profile.displayName} does not surface ${pendingRequestKindFromDecisionKind(
            decision.kind
          )} requests; there is no pending request '${key}' to answer.`
        ),
        {
          code: `${this.profile.errorCodePrefix}_REQUEST_KIND_UNSUPPORTED`,
          statusCode: 409,
        }
      )
    }
    const pending = context.pendingUserInputs.get(key)
    if (!pending) {
      throw new StalePendingProviderRequestError(
        pendingRequestKindFromDecisionKind(decision.kind),
        requestId
      )
    }
    pending.resolve(decision.kind === "user_input" ? decision.answers : {})
  }

  async readThread(threadId: ThreadId): Promise<ProviderThreadSnapshot> {
    const context = this.ensureContext(threadId)
    return { threadId, turns: context.turns }
  }

  async rollbackThread(
    threadId: ThreadId,
    numTurns: number
  ): Promise<ProviderThreadSnapshot> {
    const context = this.ensureContext(threadId)
    if (!Number.isInteger(numTurns) || numTurns < 1) {
      throw new Error("numTurns must be an integer >= 1")
    }
    const nextLength = Math.max(0, context.turns.length - numTurns)
    context.turns.splice(nextLength)
    return { threadId, turns: context.turns }
  }

  async stopSession(threadId: ThreadId, turnId?: TurnId): Promise<void> {
    const key = threadId as string
    const context = this.sessions.get(key)
    if (!context || context.stopComplete) return
    if (context.stopPromise) return context.stopPromise
    context.stopped = true
    settlePending(context)
    context.unsubscribeRuntime()
    context.unsubscribeExit()
    const stopPromise = (async () => {
      await this.closeTrackedRuntime(context.runtime)
      context.stopComplete = true
      if (this.sessions.get(key) === context) this.sessions.delete(key)
      this.emitEvent({
        ...this.eventBase(key),
        type: "session.exited",
        ...(turnId ? { turnId } : {}),
        payload: { exitKind: "graceful" },
      })
    })()
    context.stopPromise = stopPromise
    try {
      await stopPromise
    } finally {
      if (context.stopPromise === stopPromise) context.stopPromise = null
    }
  }

  hasSession(threadId: ThreadId): boolean {
    const context = this.sessions.get(threadId as string)
    return Boolean(context && !context.stopped)
  }

  subscribe(listener: (event: ProviderRuntimeEvent) => void): () => void {
    this.bus.on("event", listener)
    return () => this.bus.off("event", listener)
  }

  async stopAll(): Promise<void> {
    const startup = this.pendingSessionStartup
    if (startup) {
      startup.cancelled = true
      // A session is registered only after its ACP handshake completes. Stop
      // the child already starting and wait for that handshake to settle so a
      // late completion cannot create a session after stopAll returned.
      if (startup.runtime) {
        await this.closeTrackedRuntime(startup.runtime).catch(() => {
          // closeAllRuntimeCleanupQuarantines retries and reports this failure.
        })
      }
      await startup.promise?.catch(() => {
        // A cancelled startup is expected; cleanup is checked below.
      })
    }
    const results = await Promise.allSettled(
      Array.from(this.sessions.keys()).map((threadId) =>
        this.stopSession(threadId as ThreadId)
      )
    )
    const failures = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : []
    )
    try {
      await this.closeAllRuntimeCleanupQuarantines()
      this.pruneCleanedStoppedSessions()
    } catch (error) {
      failures.push(error)
    }
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        `Failed to stop all ${this.profile.label} ACP sessions`
      )
    }
  }

  private handleRuntimeEvent(context: SessionContext, event: AcpEvent): void {
    const threadId = context.session.threadId
    switch (event.type) {
      case "mode.changed":
        return
      case "assistant.started":
        this.emitEvent({
          ...this.eventBase(threadId),
          turnId: context.activeTurnId ?? undefined,
          itemId: event.itemId,
          type: "item.started",
          payload: {
            itemType: "assistant_message",
            status: "inProgress",
          },
        })
        return
      case "assistant.completed":
        this.emitEvent({
          ...this.eventBase(threadId),
          turnId: context.activeTurnId ?? undefined,
          itemId: event.itemId,
          type: "item.completed",
          payload: {
            itemType: "assistant_message",
            status: "completed",
          },
        })
        return
      case "plan.updated":
        this.logNative(threadId, "session/update", event.raw, "acp.jsonrpc")
        this.emitPlanUpdate(
          context,
          event.payload,
          event.raw,
          "acp.jsonrpc",
          "session/update"
        )
        return
      case "tool.started":
      case "tool.updated": {
        const tool = event.toolCall
        const status = runtimeItemStatusFromAcpToolStatus(tool.status)
        const type = isTerminalTool(tool)
          ? "item.completed"
          : event.type === "tool.started"
            ? "item.started"
            : "item.updated"
        const content = extractTextContentFromToolCallContent(tool.data.content)
        const output = tool.data.rawOutput
        const streams = asRecord(output)
        const outputText =
          typeof output === "string"
            ? output
            : [streams.stdout, streams.stderr]
                .filter((value) => typeof value === "string")
                .join("") || readString(streams, "text", "output", "content")
        const progress = outputText || content
        // A terminal result can contain just exit metadata. Carry the text
        // sent as ACP content alongside it, including on failure.
        const data =
          type === "item.completed" &&
          !outputText &&
          content &&
          (isRecord(output) || output === undefined || output === "")
            ? {
                ...tool.data,
                rawOutput: isRecord(output)
                  ? { ...output, text: content }
                  : content,
              }
            : tool.data
        if (event.raw !== undefined)
          this.logNative(threadId, "session/update", event.raw, "acp.jsonrpc")
        this.emitEvent({
          ...this.eventBase(threadId),
          turnId: context.activeTurnId ?? undefined,
          itemId: tool.toolCallId,
          ...(event.raw !== undefined
            ? {
                raw: {
                  source: "acp.jsonrpc" as const,
                  method: "session/update",
                  payload: event.raw,
                },
              }
            : {}),
          type,
          payload: {
            itemType: canonicalItemTypeFromAcpToolKind(tool.kind),
            ...(status ? { status } : {}),
            ...(tool.title ? { title: tool.title } : {}),
            ...(tool.detail ? { detail: tool.detail } : {}),
            ...(type === "item.updated" && progress !== undefined
              ? { output: progress }
              : {}),
            data,
          },
        })
        return
      }
      case "content.replace":
      case "reasoning.replace":
        this.logNative(threadId, "session/update", event.raw, "acp.jsonrpc")
        this.emitEvent({
          ...this.eventBase(threadId),
          turnId: context.activeTurnId ?? undefined,
          itemId: event.itemId,
          raw: {
            source: "acp.jsonrpc",
            method: "session/update",
            payload: event.raw,
          },
          ...(event.type === "content.replace"
            ? {
                type: event.type,
                payload: { streamKind: "assistant_text", text: event.text },
              }
            : {
                type: event.type,
                payload: { streamKind: "reasoning_text", text: event.text },
              }),
        })
        return
      case "content.delta":
        this.logNative(threadId, "session/update", event.raw, "acp.jsonrpc")
        this.emitEvent({
          ...this.eventBase(threadId),
          turnId: context.activeTurnId ?? undefined,
          ...(event.itemId ? { itemId: event.itemId } : {}),
          raw: {
            source: "acp.jsonrpc",
            method: "session/update",
            payload: event.raw,
          },
          type: "content.delta",
          payload: {
            streamKind: "assistant_text",
            delta: event.text,
          },
        })
        return
      case "reasoning.delta":
        this.logNative(threadId, "session/update", event.raw, "acp.jsonrpc")
        this.emitEvent({
          ...this.eventBase(threadId),
          turnId: context.activeTurnId ?? undefined,
          ...(event.itemId ? { itemId: event.itemId } : {}),
          raw: {
            source: "acp.jsonrpc",
            method: "session/update",
            payload: event.raw,
          },
          type: "reasoning.delta",
          payload: {
            streamKind: "reasoning_text",
            delta: event.text,
          },
        })
        return
      case "usage.updated": {
        this.logNative(threadId, "session/update", event.raw, "acp.jsonrpc")
        const usedTokens = Math.max(0, Math.round(event.used))
        const maxTokens =
          typeof event.size === "number" && event.size > 0
            ? Math.round(event.size)
            : undefined
        this.emitEvent({
          ...this.eventBase(threadId),
          turnId: context.activeTurnId ?? undefined,
          raw: {
            source: "acp.jsonrpc",
            method: "session/update",
            payload: event.raw,
          },
          type: "thread.token-usage.updated",
          payload: {
            usage: {
              usedTokens,
              ...(maxTokens ? { maxTokens } : {}),
            },
          },
        })
        return
      }
    }
  }

  private handleRuntimeExit(context: SessionContext, exit: AcpExit): void {
    const threadId = context.session.threadId
    if (context.stopped || this.sessions.get(threadId) !== context) {
      return
    }
    context.stopped = true
    context.unsubscribeRuntime()
    context.unsubscribeExit()
    settlePending(context)

    const message = `${this.profile.label} ACP process exited unexpectedly (code=${exit.code ?? "unknown"}, signal=${exit.signal ?? "none"}).`
    const turnId = context.activeTurnId
    const dispatchTurnId = context.activeDispatchTurnId
    context.activeTurnId = null
    context.activeDispatchTurnId = null
    this.updateSession(context, { status: "error", activeTurnId: null })
    if (turnId) {
      this.emitEvent({
        ...this.eventBase(threadId),
        turnId,
        type: "turn.completed",
        payload: {
          state: "failed",
          errorMessage: message,
          ...(dispatchTurnId ? { dispatchTurnId } : {}),
        },
      })
    }
    this.emitEvent({
      ...this.eventBase(threadId),
      ...(turnId ? { turnId } : {}),
      type: "runtime.error",
      payload: {
        message,
        class: "provider_error",
        detail: exit,
      },
    })
    this.emitEvent({
      ...this.eventBase(threadId),
      type: "session.exited",
      payload: {
        reason: message,
        recoverable: true,
        exitKind: "error",
      },
    })
    this.trackUnexpectedContextCleanup(threadId, context)
  }

  private trackUnexpectedContextCleanup(
    key: string,
    context: SessionContext
  ): void {
    if (context.stopPromise) return
    const operation = (async () => {
      await this.closeTrackedRuntime(context.runtime)
      context.stopComplete = true
      if (this.sessions.get(key) === context) this.sessions.delete(key)
    })()
    context.stopPromise = operation
    void operation
      .catch(() => {
        // Context plus runtimeCleanupQuarantines retain the exact runtime for a
        // later startSession/stopSession/stopAll retry.
      })
      .finally(() => {
        if (context.stopPromise === operation) context.stopPromise = null
      })
  }

  private async closeTrackedRuntime(
    runtime: AcpRuntime,
    completedProbe = false
  ): Promise<void> {
    let context = this.runtimeCleanupQuarantines.get(runtime)
    if (!context) {
      context = { runtime, ...newCleanupQuarantineState() }
      this.runtimeCleanupQuarantines.set(runtime, context)
    }
    if (context.closePromise) return await context.closePromise
    const closePromise =
      completedProbe && !context.attempts
        ? runtime.close({ idleModelProbe: true })
        : runtime.close()
    context.closePromise = closePromise
    try {
      await closePromise
      context.closeFailure = null
      this.runtimeCleanupQuarantines.delete(runtime)
    } catch (error) {
      recordCleanupQuarantineFailure(context, error)
      throw error
    } finally {
      if (context.closePromise === closePromise) context.closePromise = null
    }
  }

  /**
   * Re-attempts every quarantined close. An entry past its retry window is
   * released only by a confirmed close; otherwise it stays quarantined (see
   * `retryCleanupQuarantines`) — a runtime nobody confirmed dead must not be
   * forgotten just because it has been failing for a while.
   */
  private async closeAllRuntimeCleanupQuarantines(): Promise<void> {
    const contexts = Array.from(this.runtimeCleanupQuarantines.values())
    if (contexts.length === 0) return
    const failures = await retryCleanupQuarantines({
      contexts,
      close: (context) => this.closeTrackedRuntime(context.runtime),
      label: `${this.profile.label} ACP runtime`,
      logger,
    })
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        `Failed to clean up quarantined ${this.profile.label} ACP runtimes`
      )
    }
  }

  private pruneCleanedStoppedSessions(): void {
    for (const [key, context] of this.sessions) {
      if (
        context.stopped &&
        !this.runtimeCleanupQuarantines.has(context.runtime)
      ) {
        context.stopComplete = true
        this.sessions.delete(key)
      }
    }
  }

  private emitPlanUpdate(
    context: SessionContext,
    payload: AcpPlanUpdate,
    rawPayload: unknown,
    source: AcpNativeLogSource,
    method: string
  ): void {
    const fingerprint = `${context.activeTurnId ?? "no-turn"}:${safeJson(payload)}`
    if (context.lastPlanFingerprint === fingerprint) return
    context.lastPlanFingerprint = fingerprint
    this.emitEvent({
      ...this.eventBase(context.session.threadId),
      turnId: context.activeTurnId ?? undefined,
      raw: { source, method, payload: rawPayload },
      type: "turn.plan.updated",
      payload: {
        ...(payload.explanation !== undefined
          ? { explanation: payload.explanation }
          : {}),
        plan: payload.plan.map((step) => ({ ...step })),
      },
    })
  }

  private updateSession(
    context: SessionContext,
    patch: Partial<
      Pick<ProviderSession, "status" | "activeTurnId" | "runtimeMode">
    >
  ): void {
    context.session = {
      ...context.session,
      ...patch,
      updatedAt: Date.now(),
    }
  }

  private ensureContext(threadId: ThreadId): SessionContext {
    const context = this.sessions.get(threadId as string)
    if (!context || context.stopped) {
      throw new Error(
        `${this.profile.label} session not found for thread ${threadId}`
      )
    }
    return context
  }

  private modelSelectionForInstance(
    selection: ModelSelection | null | undefined
  ): ModelSelection | undefined {
    if (!selection) return undefined
    if (selection.instanceId === this.providerInstanceId()) return selection
    return undefined
  }

  private async createRuntime(
    cwd: string,
    resumeSessionId: string | null,
    threadIdForLogs: string,
    mcpServers?: ReadonlyArray<AcpMcpServer>
  ): Promise<AcpRuntime> {
    const settings = await this.profile.resolveRuntimeSettings(this.options)
    const env = environmentArrayToProcessEnv(this.options.environment)
    const factory: AcpRuntimeFactory<TSettings> =
      this.options.runtimeFactory ??
      ((runtimeOptions) =>
        createAcpRuntime(this.profile.runtimeProfile, runtimeOptions))
    return factory({
      settings,
      cwd,
      ...(env ? { env } : {}),
      ...(resumeSessionId ? { resumeSessionId } : {}),
      ...(mcpServers ? { mcpServers } : {}),
      clientInfo: this.options.clientInfo ?? {
        name: "betterc0de",
        title: "BetterC0de",
        version: "0.0.0",
      },
      protocolLogger: (event) => {
        // Text and tool updates already have a structural trace after audience
        // filtering. Never log the unsanitized frame a second time.
        const frame = asRecord(event.payload)
        if (frame.method === "session/update") {
          const update = asRecord(asRecord(frame.params).update)
          const type = readTrimmed(update, "sessionUpdate")
          if (type?.startsWith("agent_") || type?.startsWith("tool_call"))
            return
        }
        this.logNative(
          threadIdForLogs,
          "acp.protocol",
          redactAcpMcpSecrets(event.payload),
          "acp.jsonrpc"
        )
      },
    })
  }

  private async resolveSessionMcpServers(
    cwd: string
  ): Promise<ReadonlyArray<AcpMcpServer>> {
    const resolver =
      this.options.resolveMcpServers ??
      // `runtimeFactory` is the adapter's deterministic test seam. Avoid
      // consulting developer/user config from unit tests unless the test
      // explicitly supplies a resolver.
      (this.options.runtimeFactory ? null : resolveAcpMcpServers)
    return resolver ? await resolver(cwd) : []
  }

  private async applySessionConfiguration(input: {
    readonly runtime: AcpRuntime
    readonly runtimeMode: string | null
    readonly chatMode: string | null
    readonly modelSelection?: ModelSelection
  }): Promise<void> {
    if (input.modelSelection) {
      const model = resolveAcpAdvertisedModelId(
        input.modelSelection.model,
        input.runtime.getConfigOptions()
      )
      if (this.profile.setModelFailure === "ignore") {
        // The agent may not accept a synthetic "model" configId when its
        // session advertises no model picker — treat a rejected model update
        // as non-fatal and let the CLI keep its own default.
        try {
          await input.runtime.setModel(model)
        } catch {
          /* model picker unsupported by this CLI build — keep native default */
        }
      } else {
        await input.runtime.setModel(model)
      }
      const currentOptions = input.runtime.getConfigOptions()
      const updates = resolveAcpConfigUpdates(
        currentOptions,
        input.modelSelection.options
      )
      for (const update of updates) {
        const current = input.runtime
          .getConfigOptions()
          .find((option) => option.id === update.configId)
        if (current && current.currentValue === update.value) continue
        await input.runtime.setConfigOption(update.configId, update.value)
      }
    }
    const modeId = this.resolveRequestedModeId({
      chatMode: input.chatMode,
      runtimeMode: input.runtimeMode,
      modeState: input.runtime.getModeState(),
    })
    if (modeId) await input.runtime.setMode(modeId)
  }

  private resolveRequestedModeId(input: {
    readonly chatMode: string | null
    readonly runtimeMode: string | null
    readonly modeState: AcpModeState | undefined
  }): string | undefined {
    const chatMode = input.chatMode?.trim().toLowerCase()
    const runtimeMode = input.runtimeMode?.trim().toLowerCase()
    const modeState = input.modeState
    const safeIntent =
      chatMode === "plan"
        ? "plan"
        : chatMode === "ask"
          ? "approval"
          : chatMode === "security"
            ? "security"
            : runtimeMode === "plan"
              ? "plan"
              : runtimeMode === "ask" ||
                  runtimeMode === "approval-required" ||
                  runtimeMode === "read-only"
                ? "approval"
                : runtimeMode === "security"
                  ? "security"
                  : null
    const approvalAliases =
      this.profile.approvalModeAliases ?? ACP_APPROVAL_MODE_ALIASES
    if (safeIntent) {
      const mode = modeState
        ? safeIntent === "plan"
          ? findModeByExactAliases(
              modeState.availableModes,
              ACP_PLAN_MODE_ALIASES
            )
          : safeIntent === "security"
            ? (findModeByExactAliases(
                modeState.availableModes,
                ACP_SECURITY_MODE_ALIASES
              ) ??
              findModeByExactAliases(modeState.availableModes, approvalAliases))
            : findModeByExactAliases(modeState.availableModes, approvalAliases)
        : undefined
      if (mode) return mode.id
      if (this.profile.missingSafeMode.behaviour === "keep-native") {
        // Nothing to select: the profile guarantees the intent another way
        // (e.g. a per-tool-call permission ceiling), so leaving the session
        // on its native mode is safe.
        return undefined
      }
      const intent =
        chatMode === "plan" || chatMode === "ask" || chatMode === "security"
          ? chatMode
          : (runtimeMode ?? safeIntent)
      throw this.profile.missingSafeMode.error(
        intent,
        safeIntent === "security"
          ? "security/approval"
          : safeIntent === "approval"
            ? "approval/read-only"
            : "plan"
      )
    }
    if (!modeState) return undefined
    if (
      runtimeMode === "auto-accept-edits" &&
      this.profile.autoAcceptEditsModeAliases?.length
    ) {
      const autoAccept = findModeByExactAliases(
        modeState.availableModes,
        this.profile.autoAcceptEditsModeAliases
      )
      if (autoAccept) return autoAccept.id
    }
    return (
      findModeByAliases(modeState.availableModes, ACP_IMPLEMENT_MODE_ALIASES)
        ?.id ??
      modeState.availableModes.find(
        (mode) => !findModeByAliases([mode], ACP_PLAN_MODE_ALIASES)
      )?.id ??
      modeState.currentModeId
    )
  }

  private providerInstanceId(): string {
    return this.options.providerInstanceId ?? this.profile.defaultInstanceId
  }

  private continuationKey(): string {
    return (
      this.options.continuationKey ??
      `${this.profile.continuationPrefix}:${this.providerInstanceId()}`
    )
  }

  private eventBase(threadId: string, createdAt?: string): AcpEventBase {
    return {
      threadId,
      provider: this.profile.kind,
      providerKind: this.profile.kind,
      providerInstanceId: this.providerInstanceId(),
      eventId: randomUUID(),
      at: Date.now(),
      ...(createdAt ? { createdAt } : {}),
    }
  }

  private emitEvent(event: ProviderRuntimeEvent): void {
    this.bus.emit("event", event)
  }

  private logNative(
    threadId: string,
    method: string,
    payload: unknown,
    source: AcpNativeLogSource
  ): void {
    const logger = this.options.nativeEventLogger
    if (!logger) return
    const observedAt = new Date().toISOString()
    try {
      logger.write(
        {
          observedAt,
          event: {
            id: randomUUID(),
            kind: "notification",
            provider: this.profile.kind,
            createdAt: observedAt,
            method,
            threadId,
            payload: { source, payload },
          },
        },
        threadId
      )
    } catch {
      /* logger is best-effort */
    }
  }
}

function findModeByAliases(
  modes: ReadonlyArray<AcpMode>,
  aliases: ReadonlyArray<string>
): AcpMode | undefined {
  const exact = findModeByExactAliases(modes, aliases)
  if (exact) return exact
  const normalizedAliases = aliases.map((alias) => alias.toLowerCase())
  for (const alias of normalizedAliases) {
    const partial = modes.find((mode) =>
      [mode.id, mode.name, mode.description ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(alias)
    )
    if (partial) return partial
  }
  return undefined
}

function findModeByExactAliases(
  modes: ReadonlyArray<AcpMode>,
  aliases: ReadonlyArray<string>
): AcpMode | undefined {
  const priorities = new Map<string, number>()
  aliases.forEach((alias, index) => {
    const key = alias.toLowerCase()
    if (!priorities.has(key)) priorities.set(key, index)
  })
  let chosen: AcpMode | undefined
  let best = Infinity
  for (const mode of modes) {
    const rank = Math.min(
      priorities.get(mode.id.toLowerCase()) ?? Infinity,
      priorities.get(mode.name.toLowerCase()) ?? Infinity
    )
    if (rank < best) {
      best = rank
      chosen = mode
    }
  }
  return chosen
}

function canonicalRequestTypeFromAcpKind(kind: string | "unknown"): string {
  switch (kind) {
    case "execute":
      return "exec_command_approval"
    case "read":
      return "file_read_approval"
    case "edit":
    case "delete":
    case "move":
      return "file_change_approval"
    default:
      return "unknown"
  }
}

function canonicalItemTypeFromAcpToolKind(kind: string | undefined): string {
  switch (kind) {
    case "execute":
      return "command_execution"
    case "edit":
    case "delete":
    case "move":
      return "file_change"
    case "search":
      return "web_search"
    case "fetch":
      return "web_fetch"
    default:
      return "dynamic_tool_call"
  }
}

function runtimeItemStatusFromAcpToolStatus(
  status: AcpToolCallState["status"]
): string | undefined {
  switch (status) {
    case "pending":
    case "inProgress":
      return "inProgress"
    case "completed":
      return "completed"
    case "failed":
      return "failed"
    case "cancelled":
      return "cancelled"
    default:
      return undefined
  }
}

function permissionOutcome(optionId: string | undefined) {
  return optionId
    ? { outcome: { outcome: "selected", optionId } }
    : { outcome: { outcome: "cancelled" } }
}

function selectPermissionOption(
  raw: unknown,
  kinds: ReadonlyArray<string>
): string | undefined {
  const rawOptions = asRecord(raw).options
  const options: unknown[] = Array.isArray(rawOptions) ? rawOptions : []
  for (const kind of kinds) {
    const option = options.find((entry) => asRecord(entry).kind === kind)
    const optionId = readTrimmed(asRecord(option), "optionId")
    // ACP replies identify an option by id alone. An ambiguous id could
    // also describe a permanent choice, even if the first entry says once.
    if (
      optionId &&
      options.filter(
        (entry) => readTrimmed(asRecord(entry), "optionId") === optionId
      ).length === 1
    )
      return optionId
  }
  return undefined
}

function readAcpResumeSessionId(raw: unknown): string | null {
  const record = asRecord(raw)
  if (record.schemaVersion === ACP_RESUME_VERSION) {
    const sessionId = readTrimmed(record, "sessionId")
    if (sessionId) return sessionId
  }
  return readTrimmed(record, "providerThreadId") ?? null
}

/**
 * Parks a permission request until the user decides. There is deliberately
 * no timer (as for Claude, Codex and the direct API path): an approval never
 * resolves on its own. It settles on the user's answer, or as "deny" when
 * the turn is interrupted or the session stops (`settlePending`). The
 * runtime holds the prompt's silence limit while the agent waits for it.
 */
function waitForApprovalDecision(
  pendingApprovals: Map<string, PendingApproval>,
  requestId: string,
  permissionRequest: AcpPermissionRequest
): Promise<ProviderApprovalDecision> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (decision: ProviderApprovalDecision) => {
      if (settled) return
      settled = true
      pendingApprovals.delete(requestId)
      resolve(decision)
    }
    pendingApprovals.set(requestId, {
      permissionRequest,
      resolve: finish,
    })
  })
}

/**
 * Parks a vendor user-input request until the user answers. Like approvals,
 * a question never resolves on its own (an unanswered one used to count as
 * answered with no answers); it settles with no answers only when the turn
 * is interrupted or the session stops. Exported for profile extension modules.
 */
export function waitForUserInputAnswers(
  pendingUserInputs: Map<string, PendingUserInput>,
  requestId: string,
  questions: UserInputQuestion[]
): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (answers: Record<string, unknown>) => {
      if (settled) return
      settled = true
      pendingUserInputs.delete(requestId)
      resolve(answers)
    }
    pendingUserInputs.set(requestId, { questions, resolve: finish })
  })
}

function settlePending(context: SessionContext): void {
  for (const pending of [...context.pendingApprovals.values()]) {
    pending.resolve({ kind: "tool_approval", decision: "deny" })
  }
  for (const pending of [...context.pendingUserInputs.values()]) {
    pending.resolve({})
  }
}

function normalizeCwd(cwd: string | null | undefined): string {
  const trimmed = cwd?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : process.cwd()
}

function normalizeProviderRuntimeMode(
  value: string | null | undefined
): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim().toLowerCase()
  switch (trimmed) {
    case "bypass":
      return "full-access"
    case "full":
    case "allow-edits":
      return "auto-accept-edits"
    case "read":
      return "read-only"
    case "ask":
    case "ask-on-edit":
      return "approval-required"
    default:
      return trimmed.length > 0 ? trimmed : null
  }
}

function runtimeModeForAcpTurn(
  input: Pick<ProviderSendTurnInput, "chatMode" | "permissionLevel">
): string | null {
  switch (input.chatMode?.trim().toLowerCase()) {
    case "plan":
      return "plan"
    case "ask":
      return "read-only"
    case "security":
      return "security"
    default:
      // The shared alias table: `full`/`full-access` levels mean
      // allow-edits and only an explicit `bypass` yields the auto-approving
      // `full-access` runtime mode. An unknown spelling fails closed.
      return providerRuntimeModeForLevel(input.permissionLevel) ?? null
  }
}

function environmentArrayToProcessEnv(
  environment: AcpAdapterOptions["environment"]
): NodeJS.ProcessEnv | undefined {
  if (!environment || environment.length === 0) return undefined
  const out: NodeJS.ProcessEnv = {}
  for (const entry of environment) {
    if (!entry.name) continue
    out[entry.name] = entry.value
  }
  return out
}

function safeJson(value: unknown): string | undefined {
  try {
    return JSON.stringify(value)
  } catch {
    return undefined
  }
}
