import { asRecord, isRecord, readString, readTrimmed } from "@betterc0de/schema"
import { EventEmitter } from "node:events"
import { randomUUID } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import {
  findAcpModelConfigOption,
  resolveAcpAdvertisedModelId,
  type AcpSessionConfigOption,
} from "./AcpSessionConfig"
import {
  ACP_PROMPT_IDLE_TIMEOUT_MS,
  AcpJsonRpcClient,
  acpTurnFailureMessage,
} from "./AcpJsonRpcClient"
import type { AcpMcpServer } from "./AcpMcpServers"
import { AcpTurnText } from "./AcpTurnText"
import { AcpToolTerminals, boundedStreamOutput } from "./AcpToolTerminals"
import { logger } from "../../../observability/logger"
import { saveInlineBase64Image } from "../../../services/chat-images"
import { errorMessage } from "../errorMessage"

/** The ACP protocol version this client implements. */
export const ACP_PROTOCOL_VERSION = 1

/** Project the same public outcome for the turn and any unfinished tools. */
export function acpTurnOutcome(
  stopReason: string | null | undefined,
  label: string
): {
  state: "completed" | "cancelled" | "failed"
  errorMessage?: string
} {
  switch (stopReason) {
    case "cancelled":
      return { state: "cancelled" }
    case "refusal":
      return {
        state: "failed",
        errorMessage: `${label} declined the request.`,
      }
    case "max_tokens":
      return {
        state: "failed",
        errorMessage: `${label} reached its output token limit before finishing the reply.`,
      }
    case "max_turn_requests":
      return {
        state: "failed",
        errorMessage: `${label} reached its request limit for this turn.`,
      }
    case "error":
      return {
        state: "failed",
        errorMessage: acpTurnFailureMessage(null, label),
      }
    default:
      return { state: "completed" }
  }
}

/**
 * After a `session/cancel` notification the agent ends the pending
 * `session/prompt` with `stopReason: "cancelled"`. Agents that predate the
 * notification form get the request form after this grace.
 */
export const ACP_CANCEL_NOTIFICATION_GRACE_MS = 1_500
const ACP_CANCEL_REQUEST_TIMEOUT_MS = 3_000

/** What the agent advertised it can read inside a prompt (ACP `promptCapabilities`). */
export interface AcpPromptCapabilities {
  readonly image: boolean
  readonly audio: boolean
  readonly embeddedContext: boolean
}

export function acpPromptCapabilities(
  initializeResult: Record<string, unknown> | null | undefined
): AcpPromptCapabilities {
  const capabilities = asRecord(
    asRecord(asRecord(initializeResult).agentCapabilities).promptCapabilities
  )
  return {
    image: capabilities.image === true,
    audio: capabilities.audio === true,
    embeddedContext: capabilities.embeddedContext === true,
  }
}

/**
 * Provider-neutral Agent Client Protocol runtime: one JSON-RPC child that
 * speaks `initialize` → (`authenticate`) → `session/new|load` → `session/prompt`
 * and folds `session/update` notifications into typed events.
 *
 * Everything a concrete CLI does differently on the wire is declared in an
 * {@link AcpRuntimeProfile} and nowhere else — this file must stay free of
 * per-vendor knowledge (a structure test enforces that).
 */

export type { AcpSessionConfigOption }

export interface AcpRuntimeSettings {
  readonly binaryPath?: string | null
}

export interface AcpSpawnInput {
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly cwd: string
  readonly env?: NodeJS.ProcessEnv
}

/**
 * How a runtime obtains an authenticated session.
 *
 * - `eager`: one unconditional `authenticate { methodId }` round-trip right
 *   after `initialize`, before any session call.
 * - `lazy`: sessions are requested directly; only when the agent answers with
 *   an auth error does the runtime call `authenticate` with the first method
 *   the agent advertised during `initialize`, then retry once. A still-failing
 *   auth is surfaced through `toAuthError` so the user gets a login hint
 *   instead of a raw JSON-RPC code.
 */
export type AcpAuthStrategy =
  | { readonly strategy: "eager"; readonly methodId: string }
  | {
      readonly strategy: "lazy"
      readonly toAuthError: (cause: unknown) => Error
    }

export interface AcpRuntimeProfile<
  TSettings extends AcpRuntimeSettings = AcpRuntimeSettings,
> {
  /** Human name used in runtime error messages ("<label> ACP …"). */
  readonly label: string
  readonly buildSpawnInput: (
    settings: TSettings,
    cwd: string,
    env?: NodeJS.ProcessEnv
  ) => AcpSpawnInput
  /** Sent verbatim as `clientCapabilities` in `initialize`. */
  readonly clientCapabilities: Record<string, unknown>
  readonly auth: AcpAuthStrategy
  readonly extendedIdleLimitMs?: (
    tools: Iterable<AcpToolCallState>
  ) => number | undefined
}

export interface AcpMode {
  readonly id: string
  readonly name: string
  readonly description?: string
}

export interface AcpModeState {
  readonly currentModeId: string
  readonly availableModes: ReadonlyArray<AcpMode>
}

export interface AcpStarted {
  readonly sessionId: string
  /**
   * True only when `session/load` succeeded for the requested resume id. A
   * fallback to `session/new` starts an empty agent session, so the adapter
   * must seed history into the first prompt exactly as for a fresh session.
   */
  readonly resumed: boolean
  readonly initializeResult: Record<string, unknown>
  readonly sessionSetupResult: AcpSessionSetupResult
  readonly modeState?: AcpModeState
  readonly configOptions: ReadonlyArray<AcpSessionConfigOption>
  readonly modelConfigId?: string
}

export interface AcpSessionSetupResult {
  readonly sessionId?: string
  readonly modes?: {
    readonly currentModeId?: string
    readonly availableModes?: ReadonlyArray<{
      readonly id?: string
      readonly name?: string
      readonly description?: string
    }>
  }
  /**
   * Some agents advertise their models through this typed field, NOT through
   * a `category: "model"` config option — which is why probing `configOptions`
   * alone can find nothing and leave the picker on a compiled-in list.
   */
  readonly models?: {
    readonly currentModelId?: string
    readonly availableModels?: ReadonlyArray<{
      readonly modelId?: string
      readonly name?: string
      readonly description?: string
      readonly _meta?: Record<string, unknown>
    }>
  }
  readonly configOptions?: ReadonlyArray<AcpSessionConfigOption>
}

export interface AcpToolCallState {
  readonly toolCallId: string
  readonly kind?: string
  readonly title?: string
  readonly status?:
    | "pending"
    | "inProgress"
    | "completed"
    | "failed"
    | "cancelled"
  readonly command?: string
  readonly detail?: string
  readonly data: Record<string, unknown>
}

export interface AcpPlanUpdate {
  readonly explanation?: string | null
  readonly plan: ReadonlyArray<{
    readonly step: string
    readonly status: "pending" | "inProgress" | "completed"
  }>
}

export interface AcpPermissionRequest {
  readonly kind: string | "unknown"
  readonly detail?: string
  readonly toolCall?: AcpToolCallState
  readonly raw: unknown
}

export interface AcpExit {
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
}

export type AcpEvent =
  | {
      readonly type: "mode.changed"
      readonly modeId: string
      readonly raw: unknown
    }
  | { readonly type: "assistant.started"; readonly itemId: string }
  | { readonly type: "assistant.completed"; readonly itemId: string }
  | {
      readonly type: "plan.updated"
      readonly payload: AcpPlanUpdate
      readonly raw: unknown
    }
  | {
      readonly type: "tool.started" | "tool.updated"
      readonly toolCall: AcpToolCallState
      readonly raw?: unknown
    }
  | {
      readonly type:
        | "content.delta"
        | "reasoning.delta"
        | "content.replace"
        | "reasoning.replace"
      readonly itemId?: string
      readonly text: string
      readonly raw: unknown
    }
  | {
      readonly type: "usage.updated"
      readonly used: number
      readonly size?: number
      readonly raw: unknown
    }

export interface AcpRuntime {
  start(): Promise<AcpStarted>
  getConfigOptions(): ReadonlyArray<AcpSessionConfigOption>
  getModeState(): AcpModeState | undefined
  setConfigOption(
    configId: string,
    value: string | boolean
  ): Promise<AcpSessionSetupResult>
  setModel(model: string): Promise<void>
  setMode(modeId: string): Promise<void>
  prompt(input: {
    prompt: ReadonlyArray<Record<string, unknown>>
  }): Promise<Record<string, unknown>>
  cancel(): Promise<void>
  close(options?: { readonly idleModelProbe?: boolean }): Promise<void>
  /** Redacted tail of the agent's stderr, for failure details. */
  diagnostics?(): string
  onEvent(listener: (event: AcpEvent) => void): () => void
  onExit?(listener: (event: AcpExit) => void): () => void
  onPermissionRequest(
    handler: (request: AcpPermissionRequest) => Promise<unknown>
  ): void
  onExtRequest(
    method: string,
    handler: (params: unknown) => Promise<unknown>
  ): void
  onExtNotification(
    method: string,
    handler: (params: unknown) => void | Promise<void>
  ): void
}

export interface AcpRuntimeOptions<
  TSettings extends AcpRuntimeSettings = AcpRuntimeSettings,
> {
  readonly settings: TSettings
  readonly cwd: string
  readonly env?: NodeJS.ProcessEnv
  readonly resumeSessionId?: string | null
  readonly mcpServers?: ReadonlyArray<AcpMcpServer>
  readonly clientInfo: {
    readonly name: string
    readonly title?: string
    readonly version: string
  }
  readonly protocolLogger?: (event: {
    readonly direction: "incoming" | "outgoing"
    readonly payload: unknown
  }) => void
}

export function createAcpRuntime<TSettings extends AcpRuntimeSettings>(
  profile: AcpRuntimeProfile<TSettings>,
  options: AcpRuntimeOptions<TSettings>
): AcpRuntime {
  return new AcpRuntimeImpl(profile, options)
}

interface EstablishedSession {
  readonly sessionId: string
  readonly sessionSetupResult: AcpSessionSetupResult
  readonly resumed: boolean
}

export class AcpRuntimeImpl<
  TSettings extends AcpRuntimeSettings,
> implements AcpRuntime {
  private readonly bus = new EventEmitter()
  private readonly extRequestHandlers = new Map<
    string,
    (params: unknown) => Promise<unknown>
  >()
  private readonly extNotificationHandlers = new Map<
    string,
    (params: unknown) => void | Promise<void>
  >()
  private permissionHandler:
    | ((request: AcpPermissionRequest) => Promise<unknown>)
    | null = null
  private client: AcpJsonRpcClient | null = null
  private started: AcpStarted | null = null
  private closePromise: Promise<void> | null = null
  private configOptions: ReadonlyArray<AcpSessionConfigOption> = []
  private modeState: AcpModeState | undefined
  private readonly text = new AcpTurnText((event) => this.emit(event))
  private readonly terminals = new AcpToolTerminals()
  private readonly toolCalls = new Map<string, AcpToolCallState>()
  /** The in-flight `session/prompt`, so a cancel can tell when it landed. */
  private promptInFlight: Promise<unknown> | null = null

  constructor(
    private readonly profile: AcpRuntimeProfile<TSettings>,
    private readonly options: AcpRuntimeOptions<TSettings>
  ) {}

  onEvent(listener: (event: AcpEvent) => void): () => void {
    this.bus.on("event", listener)
    return () => this.bus.off("event", listener)
  }

  onExit(listener: (event: AcpExit) => void): () => void {
    this.bus.on("exit", listener)
    return () => this.bus.off("exit", listener)
  }

  onPermissionRequest(
    handler: (request: AcpPermissionRequest) => Promise<unknown>
  ): void {
    this.permissionHandler = handler
  }

  onExtRequest(
    method: string,
    handler: (params: unknown) => Promise<unknown>
  ): void {
    this.extRequestHandlers.set(method, handler)
  }

  onExtNotification(
    method: string,
    handler: (params: unknown) => void | Promise<void>
  ): void {
    this.extNotificationHandlers.set(method, handler)
  }

  async start(): Promise<AcpStarted> {
    if (this.started) return this.started
    const spawnInput = this.profile.buildSpawnInput(
      this.options.settings,
      this.options.cwd,
      this.options.env
    )
    const client = new AcpJsonRpcClient({
      command: spawnInput.command,
      args: spawnInput.args,
      cwd: spawnInput.cwd,
      env: spawnInput.env,
      protocolLogger: this.options.protocolLogger,
    })
    this.client = client
    client.once("exit", (event: AcpExit) => {
      if (this.client !== client) return
      const wasStarted = this.started !== null
      if (this.promptInFlight) this.finishPrompt("failed")
      this.resetRuntimeState()
      if (wasStarted) this.bus.emit("exit", event)
    })
    try {
      client.onNotification("*", (method, params) => {
        if (method === "session/update") {
          this.handleSessionUpdate(params)
          return
        }
        const handler = this.extNotificationHandlers.get(method)
        if (handler) void Promise.resolve(handler(params)).catch(() => {})
      })
      client.setServerRequestHandler(
        (method, params, respond, respondError) => {
          // The agent is blocked on this answer (a permission request or a
          // question waiting for the user), so its silence meanwhile is not
          // a wedge: the prompt's silence limit is held until we answer.
          const releaseIdleHold = client.holdIdleTimeouts()
          void this.handleServerRequest(method, params)
            .then(respond)
            .catch((error) => respondError(-32000, errorMessage(error)))
            .finally(releaseIdleHold)
        }
      )
      await client.spawnChild()

      const initializePayload = {
        protocolVersion: 1,
        clientCapabilities: this.profile.clientCapabilities,
        clientInfo: this.options.clientInfo,
      }
      const initializeResult = await client.call<Record<string, unknown>>(
        "initialize",
        initializePayload
      )
      this.checkProtocolVersion(initializeResult)

      const { sessionId, sessionSetupResult, resumed } =
        this.profile.auth.strategy === "eager"
          ? await this.establishSessionEagerAuth(
              client,
              this.profile.auth.methodId
            )
          : await this.establishSessionLazyAuth(
              client,
              initializeResult,
              this.profile.auth.toAuthError
            )

      this.updateSessionSetup(sessionSetupResult)
      this.started = {
        sessionId,
        resumed,
        initializeResult,
        sessionSetupResult,
        ...(this.modeState ? { modeState: this.modeState } : {}),
        configOptions: this.configOptions,
        ...(extractModelConfigId(sessionSetupResult)
          ? { modelConfigId: extractModelConfigId(sessionSetupResult) }
          : {}),
      }
      return this.started
    } catch (error) {
      this.resetRuntimeState()
      try {
        await client.close()
        if (this.client === client) this.client = null
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          `${this.profile.label} ACP startup failed and its client cleanup also failed.`
        )
      }
      throw error
    }
  }

  /**
   * `eager` auth: an unconditional `authenticate` round-trip, then the
   * session. A failed `session/load` falls back to `session/new` regardless
   * of why it failed.
   */
  private async establishSessionEagerAuth(
    client: AcpJsonRpcClient,
    methodId: string
  ): Promise<EstablishedSession> {
    await client.call("authenticate", { methodId })

    let sessionId: string
    let sessionSetupResult: AcpSessionSetupResult
    let resumed = false
    const mcpServers = this.options.mcpServers ?? []
    if (this.options.resumeSessionId) {
      try {
        sessionSetupResult = await client.call<AcpSessionSetupResult>(
          "session/load",
          {
            sessionId: this.options.resumeSessionId,
            cwd: this.options.cwd,
            mcpServers,
          }
        )
        sessionId = this.options.resumeSessionId
        resumed = true
      } catch {
        sessionSetupResult = await client.call<AcpSessionSetupResult>(
          "session/new",
          { cwd: this.options.cwd, mcpServers }
        )
        sessionId =
          typeof sessionSetupResult.sessionId === "string" &&
          sessionSetupResult.sessionId.trim()
            ? sessionSetupResult.sessionId
            : randomUUID()
      }
    } else {
      sessionSetupResult = await client.call<AcpSessionSetupResult>(
        "session/new",
        { cwd: this.options.cwd, mcpServers }
      )
      sessionId =
        typeof sessionSetupResult.sessionId === "string" &&
        sessionSetupResult.sessionId.trim()
          ? sessionSetupResult.sessionId
          : randomUUID()
    }
    return { sessionId, sessionSetupResult, resumed }
  }

  /**
   * `lazy` auth: a logged-in agent serves sessions directly. We only fall
   * back to `authenticate` when session setup reports an auth error, using
   * the first method the agent advertised during `initialize`. An auth error
   * that survives that one retry is NOT papered over by `session/new` — it is
   * surfaced as the profile's auth error so the user sees a login hint.
   */
  private async establishSessionLazyAuth(
    client: AcpJsonRpcClient,
    initializeResult: Record<string, unknown>,
    toAuthError: (cause: unknown) => Error
  ): Promise<EstablishedSession> {
    let authAttempted = false
    const callWithAuthRetry = async <T>(
      method: string,
      params: Record<string, unknown>
    ): Promise<T> => {
      try {
        return await client.call<T>(method, params)
      } catch (error) {
        if (!isAcpAuthRequiredError(error) || authAttempted) throw error
        authAttempted = true
        const methodId = firstAdvertisedAuthMethodId(initializeResult)
        if (!methodId) throw toAuthError(error)
        try {
          await client.call("authenticate", { methodId })
        } catch {
          throw toAuthError(error)
        }
        return await client.call<T>(method, params)
      }
    }

    let sessionId: string
    let sessionSetupResult: AcpSessionSetupResult
    let resumed = false
    const mcpServers = this.options.mcpServers ?? []
    if (this.options.resumeSessionId) {
      try {
        sessionSetupResult = await callWithAuthRetry<AcpSessionSetupResult>(
          "session/load",
          {
            sessionId: this.options.resumeSessionId,
            cwd: this.options.cwd,
            mcpServers,
          }
        )
        sessionId = this.options.resumeSessionId
        resumed = true
      } catch (error) {
        if (isAcpAuthRequiredError(error)) throw toAuthError(error)
        sessionSetupResult = await callWithAuthRetry<AcpSessionSetupResult>(
          "session/new",
          {
            cwd: this.options.cwd,
            mcpServers,
          }
        )
        sessionId =
          typeof sessionSetupResult.sessionId === "string" &&
          sessionSetupResult.sessionId.trim()
            ? sessionSetupResult.sessionId
            : randomUUID()
      }
    } else {
      try {
        sessionSetupResult = await callWithAuthRetry<AcpSessionSetupResult>(
          "session/new",
          {
            cwd: this.options.cwd,
            mcpServers,
          }
        )
      } catch (error) {
        if (isAcpAuthRequiredError(error)) throw toAuthError(error)
        throw error
      }
      sessionId =
        typeof sessionSetupResult.sessionId === "string" &&
        sessionSetupResult.sessionId.trim()
          ? sessionSetupResult.sessionId
          : randomUUID()
    }
    return { sessionId, sessionSetupResult, resumed }
  }

  getConfigOptions(): ReadonlyArray<AcpSessionConfigOption> {
    return this.configOptions
  }

  getModeState(): AcpModeState | undefined {
    return this.modeState
  }

  async setConfigOption(
    configId: string,
    value: string | boolean
  ): Promise<AcpSessionSetupResult> {
    const started = await this.start()
    const payload =
      typeof value === "boolean"
        ? { sessionId: started.sessionId, configId, type: "boolean", value }
        : { sessionId: started.sessionId, configId, value: String(value) }
    const response = await this.requireClient().call<AcpSessionSetupResult>(
      "session/set_config_option",
      payload
    )
    this.updateSessionSetup(response)
    this.started = {
      ...started,
      sessionSetupResult: { ...started.sessionSetupResult, ...response },
      ...(this.modeState ? { modeState: this.modeState } : {}),
      configOptions: this.configOptions,
      ...(extractModelConfigId(response)
        ? { modelConfigId: extractModelConfigId(response) }
        : {}),
    }
    return response
  }

  async setModel(model: string): Promise<void> {
    const started = await this.start()
    const selected = resolveAcpAdvertisedModelId(model, this.configOptions)
    const modelOption = findAcpModelConfigOption(this.configOptions)
    if (modelOption?.type === "select") {
      const values = modelOption.options.flatMap((entry) =>
        "value" in entry
          ? [entry.value]
          : entry.options.map((item) => item.value)
      )
      if (!values.includes(selected)) {
        throw new Error(
          `${this.profile.label} did not advertise model ${selected}.`
        )
      }
      if (modelOption.currentValue === selected) return
      const response = await this.setConfigOption(modelOption.id, selected)
      const confirmed = findAcpModelConfigOption(response.configOptions ?? [])
      if (confirmed?.type !== "select" || confirmed.currentValue !== selected) {
        throw new Error(
          `${this.profile.label} did not confirm model ${selected}.`
        )
      }
      return
    }
    const models = started.sessionSetupResult.models
    if (Array.isArray(models?.availableModels)) {
      if (!models.availableModels.some((item) => item.modelId === selected)) {
        throw new Error(
          `${this.profile.label} did not advertise model ${selected}.`
        )
      }
      if (models.currentModelId === selected) return
      await this.requireClient().call("session/set_model", {
        sessionId: started.sessionId,
        modelId: selected,
      })
      if (this.started) {
        this.started = {
          ...this.started,
          sessionSetupResult: {
            ...this.started.sessionSetupResult,
            models: { ...models, currentModelId: selected },
          },
        }
      }
      return
    }
    throw new Error(`${this.profile.label} did not advertise a model picker.`)
  }

  async setMode(modeId: string): Promise<void> {
    if (this.modeState?.currentModeId === modeId) return
    await this.setConfigOption("mode", modeId)
    this.modeState = this.modeState
      ? { ...this.modeState, currentModeId: modeId }
      : undefined
  }

  async prompt(input: {
    prompt: ReadonlyArray<Record<string, unknown>>
  }): Promise<Record<string, unknown>> {
    const started = await this.start()
    const pending = this.requireClient().call<Record<string, unknown>>(
      "session/prompt",
      { sessionId: started.sessionId, prompt: input.prompt },
      ACP_PROMPT_IDLE_TIMEOUT_MS,
      {
        resetTimeoutOnActivity: true,
        extendedIdleLimitMs: () =>
          this.profile.extendedIdleLimitMs?.(this.toolCalls.values()),
      }
    )
    this.promptInFlight = pending
    let status: "completed" | "failed" | "cancelled" = "failed"
    try {
      const result = await pending
      status = acpTurnOutcome(
        readTrimmed(asRecord(result), "stopReason"),
        this.profile.label
      ).state
      return result
    } finally {
      if (this.promptInFlight === pending) this.finishPrompt(status)
    }
  }

  private finishPrompt(status: "completed" | "failed" | "cancelled"): void {
    this.promptInFlight = null
    this.text.closeSegment()
    // Some peers settle the prompt without a final status for each call.
    // End those rows before turn.completed, without replaying a native frame.
    for (const tool of this.toolCalls.values()) {
      if (!isTerminalTool(tool)) {
        const projected = this.terminals.project(tool) ?? tool
        const output = asRecord(projected.data.rawOutput)
        const failed =
          (typeof output.exitCode === "number" && output.exitCode !== 0) ||
          Boolean(output.signal)
        this.emit({
          type: "tool.updated",
          toolCall: {
            ...projected,
            status: status === "completed" && failed ? "failed" : status,
          },
        })
      }
    }
    this.text.reset()
    this.terminals.clear()
    this.toolCalls.clear()
  }

  /**
   * ACP defines `session/cancel` as a notification: the agent answers by
   * ending the pending `session/prompt` with `stopReason: "cancelled"`.
   * Sending it as a request made spec-following agents answer "method not
   * found" without cancelling, so Stop escalated to killing the process.
   * Agents that only understood the request form still get it after a short
   * grace. Cancelling never starts an agent just to cancel it.
   */
  async cancel(): Promise<void> {
    const started = this.started
    const client = this.client
    if (!started || !client?.isAlive()) return
    const params = { sessionId: started.sessionId }
    client.notify("session/cancel", params)
    const inFlight = this.promptInFlight
    if (!inFlight) return
    if (await settlesWithin(inFlight, ACP_CANCEL_NOTIFICATION_GRACE_MS)) return
    if (this.client !== client || !client.isAlive()) return
    await client
      .call("session/cancel", params, ACP_CANCEL_REQUEST_TIMEOUT_MS)
      .catch((error: unknown) => {
        logger.debug(
          { err: error, label: this.profile.label },
          "acp session/cancel request fallback was not accepted"
        )
      })
  }

  diagnostics(): string {
    return this.client?.stderrText() ?? ""
  }

  /**
   * The agent answers `initialize` with the protocol version it will speak.
   * An older one cannot work with this client, so it fails with an upgrade
   * hint instead of opaque shape errors mid-turn; a newer one is logged and
   * tried, since agents negotiate down to what the client asked for.
   */
  private checkProtocolVersion(
    initializeResult: Record<string, unknown>
  ): void {
    const version = initializeResult.protocolVersion
    if (typeof version !== "number" || !Number.isFinite(version)) return
    if (version < ACP_PROTOCOL_VERSION) {
      throw Object.assign(
        new Error(
          `${this.profile.label} speaks Agent Client Protocol v${version}, but BetterC0de needs v${ACP_PROTOCOL_VERSION}. Update the ${this.profile.label} CLI.`
        ),
        { code: "ACP_PROTOCOL_UNSUPPORTED" }
      )
    }
    if (version > ACP_PROTOCOL_VERSION) {
      logger.warn(
        {
          label: this.profile.label,
          agentProtocolVersion: version,
          clientProtocolVersion: ACP_PROTOCOL_VERSION,
        },
        "acp agent answered with a newer protocol version; continuing"
      )
    }
  }

  async close(
    options: { readonly idleModelProbe?: boolean } = {}
  ): Promise<void> {
    if (this.closePromise) return this.closePromise
    const client = this.client
    if (!client) {
      this.resetRuntimeState()
      return
    }
    const operation = (async () => {
      if (
        options.idleModelProbe &&
        this.started &&
        !this.started.resumed &&
        !this.promptInFlight
      ) {
        await client.close({ idle: true })
      } else {
        await client.close()
      }
      if (this.client === client) this.client = null
      this.resetRuntimeState()
    })()
    this.closePromise = operation
    try {
      await operation
    } finally {
      if (this.closePromise === operation) this.closePromise = null
    }
  }

  private resetRuntimeState(): void {
    this.started = null
    this.promptInFlight = null
    this.configOptions = []
    this.modeState = undefined
    this.text.reset()
    this.terminals.clear()
    this.toolCalls.clear()
  }

  private async handleServerRequest(
    method: string,
    params: unknown
  ): Promise<unknown> {
    if (method === "session/request_permission") {
      const parsed = parsePermissionRequest(params)
      if (!this.permissionHandler) {
        return { outcome: { outcome: "cancelled" } }
      }
      return await this.permissionHandler(parsed)
    }
    const extHandler = this.extRequestHandlers.get(method)
    if (extHandler) return await extHandler(params)
    return {}
  }

  private handleSessionUpdate(params: unknown): void {
    const notification = asRecord(params)
    const sessionId = readTrimmed(notification, "sessionId")
    if (this.started && sessionId && sessionId !== this.started.sessionId)
      return
    const update = asRecord(notification.update)
    const sessionUpdate = readTrimmed(update, "sessionUpdate")
    // session/load can emit the previous transcript before its reply, and
    // explicitly marked history can also land while a new prompt is active.
    if (
      sessionUpdate !== "config_option_update" &&
      sessionUpdate !== "current_mode_update" &&
      sessionUpdate !== "usage_update" &&
      (!this.promptInFlight || asRecord(notification._meta).isReplay === true)
    )
      return
    const messageId = readTrimmed(update, "messageId")
    // Text and tool frames can contain private annotations or extra blocks
    // outside the user audience. Only retain the source type for tracing.
    const source = { update: { sessionUpdate } }
    switch (sessionUpdate) {
      case "config_option_update": {
        if (Array.isArray(update.configOptions)) {
          this.configOptions = update.configOptions as AcpSessionConfigOption[]
          if (this.started) {
            this.started = {
              ...this.started,
              configOptions: this.configOptions,
              sessionSetupResult: {
                ...this.started.sessionSetupResult,
                configOptions: this.configOptions,
              },
            }
          }
        }
        break
      }
      case "current_mode_update": {
        const modeId = readTrimmed(update, "currentModeId")
        if (modeId) {
          this.modeState = this.modeState
            ? { ...this.modeState, currentModeId: modeId }
            : undefined
          this.emit({ type: "mode.changed", modeId, raw: params })
        }
        break
      }
      case "plan": {
        const entries = arrayField(update, "entries")
        const plan = entries.flatMap((entry, index) => {
          const record = asRecord(entry)
          const step = readTrimmed(record, "content") || `Step ${index + 1}`
          return [{ step, status: normalizePlanStepStatus(record.status) }]
        })
        if (plan.length > 0) {
          this.emit({ type: "plan.updated", payload: { plan }, raw: params })
        }
        break
      }
      case "tool_call":
      case "tool_call_update":
      case "tool_call_content_chunk": {
        const id = readTrimmed(update, "toolCallId")
        if (!id) break
        const previous = this.toolCalls.get(id)
        const chunk = sessionUpdate === "tool_call_content_chunk"
        if (chunk && !readTrimmed(asRecord(update.content), "type")) break
        const toolCall = parseToolCallState(update, {
          previous,
          chunk,
          fallbackStatus:
            sessionUpdate === "tool_call" ? "pending" : "inProgress",
        })
        if (!toolCall || isDeepStrictEqual(previous, toolCall)) break
        if (!previous) this.text.closeSegment()
        this.toolCalls.set(id, toolCall)
        this.emit({
          type:
            !previous && !isTerminalTool(toolCall)
              ? "tool.started"
              : "tool.updated",
          toolCall: this.terminals.project(toolCall) ?? toolCall,
          raw: source,
        })
        break
      }
      case "terminal_update":
      case "terminal_output_chunk": {
        const id = this.terminals.update(update)
        if (!id) break
        for (const tool of this.toolCalls.values()) {
          if (isTerminalTool(tool)) continue
          const toolCall = this.terminals.project(tool, id)
          if (toolCall) this.emit({ type: "tool.updated", toolCall })
        }
        break
      }
      case "agent_message":
      case "agent_thought": {
        if (update.content === undefined) break
        const channel =
          sessionUpdate === "agent_message" ? "content" : "reasoning"
        const blocks = (
          Array.isArray(update.content) ? update.content : [update.content]
        ).filter(isUserVisible)
        const text = blocks.flatMap((block) => {
          const content = asRecord(block)
          if (content.type === "text" && typeof content.text === "string")
            return [content.text]
          if (channel === "content" && content.type === "image")
            return assistantImage(content) ?? []
          return []
        })
        if (text.length || !blocks.length || update.content === null) {
          this.text.update(channel, text.join("\n"), messageId, true, source)
        }
        break
      }
      case "agent_thought_chunk": {
        const content = asRecord(update.content)
        if (!isUserVisible(content)) break
        if (content.type === "text") {
          const text = readString(content, "text")
          if (text)
            this.text.update("reasoning", text, messageId, false, source)
        }
        break
      }
      case "agent_message_chunk": {
        const content = asRecord(update.content)
        if (!isUserVisible(content)) break
        if (content.type === "text") {
          const text = readString(content, "text")
          if (text) this.text.update("content", text, messageId, false, source)
        } else if (content.type === "image") {
          const image = assistantImage(content)
          if (image)
            this.text.update("content", image, messageId, false, source)
        }
        break
      }
      case "usage_update": {
        const used = update.used
        const size = update.size
        if (
          typeof used === "number" &&
          Number.isSafeInteger(used) &&
          used >= 0
        ) {
          this.emit({
            type: "usage.updated",
            used,
            ...(typeof size === "number" &&
            Number.isSafeInteger(size) &&
            size > 0
              ? { size }
              : {}),
            raw: params,
          })
        }
        break
      }
      default:
        break
    }
  }

  private updateSessionSetup(response: AcpSessionSetupResult): void {
    this.configOptions = Array.isArray(response.configOptions)
      ? response.configOptions
      : this.configOptions
    const modeState = parseSessionModeState(response)
    if (modeState) this.modeState = modeState
  }

  private emit(event: AcpEvent): void {
    this.bus.emit("event", event)
  }

  private requireClient(): AcpJsonRpcClient {
    if (!this.client) {
      throw new Error(`${this.profile.label} ACP runtime is not started`)
    }
    return this.client
  }
}

function isUserVisible(value: unknown): boolean {
  const block = asRecord(value)
  const content = block.type === "content" ? asRecord(block.content) : block
  const audience = asRecord(content.annotations).audience
  return (
    audience == null || (Array.isArray(audience) && audience.includes("user"))
  )
}

function assistantImage(content: Record<string, unknown>): string | undefined {
  const uri = readTrimmed(content, "uri")
  const alt = readTrimmed(content, "alt") || "Generated image"
  if (uri) return `\n\n![${alt}](<${uri}>)\n\n`
  const data = readString(content, "data")?.replace(/\s+/g, "")
  if (!data) return
  const mimeType = readTrimmed(content, "mimeType") || "image/png"
  const saved = saveInlineBase64Image({ data, mimeType })
  if (saved) return `\n\n![${alt}](<${saved.path.replace(/\\/g, "/")}>)\n\n`
  if (/^image\/[a-z0-9.+-]+$/i.test(mimeType) && data.length <= 512_000) {
    return `\n\n![${alt}](data:${mimeType};base64,${data})\n\n`
  }
}

/**
 * AcpJsonRpcClient surfaces JSON-RPC errors as `Error("acp rpc error <code>:
 * <message>")`, so auth detection is by code + keyword. ACP implementations
 * signal missing auth with code 401 (the spec's auth_required error) or an
 * auth-flavored message.
 */
export function isAcpAuthRequiredError(error: unknown): boolean {
  const message = errorMessage(error)
  const codeMatch = /acp rpc error (-?\d+)\b/.exec(message)
  const code = codeMatch ? Number(codeMatch[1]) : undefined
  if (code === 401 || code === -32001) return true
  return /auth_required|authrequired|unauthenticated|unauthorized|not (?:logged|signed) in|login required|authentication/i.test(
    message
  )
}

export function firstAdvertisedAuthMethodId(
  initializeResult: Record<string, unknown>
): string | undefined {
  const rawMethods = initializeResult.authMethods
  const methods: unknown[] = Array.isArray(rawMethods) ? rawMethods : []
  for (const entry of methods) {
    const id = readTrimmed(asRecord(entry), "id")
    if (id) return id
  }
  return undefined
}

function extractModelConfigId(
  response: AcpSessionSetupResult
): string | undefined {
  return findAcpModelConfigOption(response.configOptions ?? [])?.id
}

function parseSessionModeState(
  response: AcpSessionSetupResult
): AcpModeState | undefined {
  const modes = response.modes
  if (!modes) return undefined
  const currentModeId = modes.currentModeId?.trim()
  if (!currentModeId) return undefined
  const availableModes = (modes.availableModes ?? []).flatMap((mode) => {
    const id = mode.id?.trim()
    const name = mode.name?.trim()
    if (!id || !name) return []
    const description = mode.description?.trim()
    return [{ id, name, ...(description ? { description } : {}) }]
  })
  if (availableModes.length === 0) return undefined
  return { currentModeId, availableModes }
}

function parsePermissionRequest(params: unknown): AcpPermissionRequest {
  const record = asRecord(params)
  const toolCall = parseToolCallState(asRecord(record.toolCall), {
    fallbackStatus: "pending",
  })
  const kind = toolCall?.kind ?? "unknown"
  const detail =
    toolCall?.command ??
    toolCall?.title ??
    toolCall?.detail ??
    readTrimmed(record, "sessionId")
  return {
    kind,
    ...(detail ? { detail } : {}),
    ...(toolCall ? { toolCall } : {}),
    raw: params,
  }
}

function parseToolCallState(
  input: Record<string, unknown>,
  options: {
    readonly fallbackStatus?: AcpToolCallState["status"]
    readonly previous?: AcpToolCallState
    readonly chunk?: boolean
  } = {}
): AcpToolCallState | undefined {
  const id = readTrimmed(input, "toolCallId")
  if (!id) return
  const { previous, chunk } = options
  const data: Record<string, unknown> = { ...previous?.data, toolCallId: id }
  const title =
    input.title === null
      ? undefined
      : (readTrimmed(input, "title") ?? previous?.title)
  const kind =
    input.kind === null
      ? undefined
      : (readTrimmed(input, "kind") ?? previous?.kind)
  if (kind) data.kind = kind
  else delete data.kind
  const name = readTrimmed(input, "name")
  if (name) data.toolName = name
  else if (input.name === null) delete data.toolName
  // Sparse updates are patches. An empty object is commonly sent again on
  // completion, even if an earlier notification carried the real arguments
  // or streamed result. An explicit null still clears the field.
  for (const key of ["rawInput", "rawOutput", "locations"]) {
    const value = input[key]
    if (value === undefined) continue
    if (value === null) delete data[key]
    else if (
      (key === "rawInput" || key === "rawOutput") &&
      data[key] !== undefined &&
      ((key === "rawOutput" && value === "") ||
        (isRecord(value) && !Object.keys(value).length))
    )
      continue
    else data[key] = value
  }
  if (input.content === null || Array.isArray(input.content) || chunk) {
    const processed = extractToolCallContentArtifacts(
      chunk ? [input.content] : input.content
    )
    if (chunk) {
      if (!processed.content.length) return
      const block = asRecord(processed.content[0])
      data.content = appendToolContent(arrayField(data, "content"), block)
      // Some peers seed their output in rawOutput before switching to chunks.
      // Keep that primary result current as well as the content blocks.
      const text = toolContentText(block)
      if (text && typeof data.rawOutput === "string") {
        data.rawOutput = boundedStreamOutput(data.rawOutput + text)
      } else if (text && data.rawOutput) {
        const output = asRecord(data.rawOutput)
        const key = ["text", "stdout", "output"].find(
          (key) => typeof output[key] === "string"
        )
        if (key)
          data.rawOutput = {
            ...output,
            [key]: boundedStreamOutput(String(output[key]) + text),
          }
      }
    } else {
      if (input.content === null) delete data.content
      else data.content = processed.content
      delete data.images
      delete data.diffs
    }
    for (const field of ["images", "diffs"] as const) {
      if (processed[field].length)
        data[field] = [...arrayField(data, field), ...processed[field]]
    }
  }
  const command = extractToolCallCommand(data.rawInput, title)
  const status = normalizeToolCallStatus(
    input.status,
    previous?.status ?? options.fallbackStatus
  )
  return {
    toolCallId: id,
    title,
    command,
    kind,
    status: previous && isTerminalTool(previous) ? previous.status : status,
    detail:
      command ?? title ?? extractTextContentFromToolCallContent(data.content),
    data,
  }
}

function extractToolCallContentArtifacts(rawContent: unknown): {
  readonly content: ReadonlyArray<unknown>
  readonly images: ReadonlyArray<{
    readonly path: string
    readonly mimeType: string
    readonly bytes: number
  }>
  readonly diffs: ReadonlyArray<{
    readonly path: string
    readonly oldText: string
    readonly newText: string
  }>
} {
  if (!Array.isArray(rawContent)) {
    return { content: [], images: [], diffs: [] }
  }
  const images: Array<{
    readonly path: string
    readonly mimeType: string
    readonly bytes: number
  }> = []
  const diffs: Array<{
    readonly path: string
    readonly oldText: string
    readonly newText: string
  }> = []
  const blocks = rawContent.filter(isUserVisible)
  const content = blocks.map((entry) => {
    const record = asRecord(entry)
    if (record.type === "diff") {
      const filePath = readTrimmed(record, "path") ?? ""
      const oldText =
        typeof record.oldText === "string"
          ? record.oldText
          : typeof record.old_text === "string"
            ? record.old_text
            : ""
      const newText =
        typeof record.newText === "string"
          ? record.newText
          : typeof record.new_text === "string"
            ? record.new_text
            : ""
      if (filePath || oldText || newText) {
        diffs.push({ path: filePath, oldText, newText })
      }
      return entry
    }
    if (record.type === "content") {
      const inner = asRecord(record.content)
      if (inner.type === "image" && typeof inner.data === "string") {
        const saved = saveInlineBase64Image({
          data: inner.data,
          mimeType: readTrimmed(inner, "mimeType"),
        })
        if (saved) {
          images.push(saved)
          return {
            ...record,
            content: {
              type: "image",
              path: saved.path,
              mimeType: saved.mimeType,
              bytes: saved.bytes,
            },
          }
        }
      }
    }
    if (record.type === "image" && typeof record.data === "string") {
      const saved = saveInlineBase64Image({
        data: record.data,
        mimeType: readTrimmed(record, "mimeType"),
      })
      if (saved) {
        images.push(saved)
        return {
          type: "image",
          path: saved.path,
          mimeType: saved.mimeType,
          bytes: saved.bytes,
        }
      }
    }
    return entry
  })
  return { content, images, diffs }
}

export function isTerminalTool(tool: AcpToolCallState): boolean {
  return (
    tool.status === "completed" ||
    tool.status === "failed" ||
    tool.status === "cancelled"
  )
}

function toolContentText(entry: unknown): string | undefined {
  const block = asRecord(entry)
  const content = block.type === "content" ? asRecord(block.content) : block
  return content.type === "text" ? readString(content, "text") : undefined
}

/** Chunks append verbatim; ordinary tool_call_update.content replaces the list. */
function appendToolContent(
  previous: ReadonlyArray<unknown>,
  next: Record<string, unknown>
): ReadonlyArray<unknown> {
  const text = toolContentText(next)
  if (text === undefined) return [...previous, next]
  const last = toolContentText(previous.at(-1))
  const combined = (last ?? "") + text
  // Keep the first lines and the final diagnostic without pinning an entire
  // unbounded terminal stream in the per-turn cache.
  const bounded = boundedStreamOutput(combined)
  return [
    ...(last === undefined ? previous : previous.slice(0, -1)),
    { type: "content", content: { type: "text", text: bounded } },
  ]
}

function normalizePlanStepStatus(
  raw: unknown
): "pending" | "inProgress" | "completed" {
  const status = normalizeToolCallStatus(raw)
  return status === "completed" || status === "inProgress" ? status : "pending"
}

function normalizeToolCallStatus(
  raw: unknown,
  fallback?: AcpToolCallState["status"]
): AcpToolCallState["status"] {
  if (raw === "in_progress") return "inProgress"
  const states = [
    "pending",
    "inProgress",
    "completed",
    "failed",
    "cancelled",
  ] as const
  return states.find((state) => state === raw) ?? fallback
}

function extractToolCallCommand(
  rawInput: unknown,
  title: string | undefined
): string | undefined {
  const record = asRecord(rawInput)
  const command = normalizeCommandValue(record.command)
  if (command) return command
  const executable = readTrimmed(record, "executable")
  const args = normalizeCommandValue(record.args)
  if (executable && args) return `${executable} ${args}`
  if (executable) return executable
  if (!title) return undefined
  return /`([^`]+)`/.exec(title)?.[1]?.trim() || undefined
}

function normalizeCommandValue(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim()
  if (!Array.isArray(value)) return undefined
  const parts = value
    .map((entry) =>
      typeof entry === "string" && entry.trim() ? entry.trim() : null
    )
    .filter((entry): entry is string => entry !== null)
  return parts.length > 0 ? parts.join(" ") : undefined
}

export function extractTextContentFromToolCallContent(
  value: unknown
): string | undefined {
  if (!Array.isArray(value)) return undefined
  const chunks = value.flatMap((entry) => {
    const text = toolContentText(entry)
    return text ? [text] : []
  })
  return chunks.length > 0 ? chunks.join("\n") : undefined
}

function arrayField(
  record: Record<string, unknown>,
  key: string
): ReadonlyArray<unknown> {
  const value = record[key]
  return Array.isArray(value) ? value : []
}

function settlesWithin(
  promise: Promise<unknown>,
  timeoutMs: number
): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs)
    timer.unref?.()
    const done = () => {
      clearTimeout(timer)
      resolve(true)
    }
    promise.then(done, done)
  })
}
