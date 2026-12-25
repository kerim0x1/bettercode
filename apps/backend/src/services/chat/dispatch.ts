import {
  BROWSER_ELEMENT_ATTACHMENT_TYPE,
  type ChatSendBody,
} from "@betterc0de/schema"
import type { ChatSendResponse } from "@betterc0de/schema/http-contracts"
import type { AppState } from "../../appState"
import { HttpError } from "../../errors"
import { logger } from "../../observability/logger"
import {
  normalizeLevel,
  setSessionPermission,
} from "../../provider/permissions"
import {
  threadId as toThreadId,
  type ProviderKind,
} from "../../provider/runtime"
import { canonicalProviderKindAlias } from "../../provider/runtime/providerKindAliases"
import { isHubProviderKind } from "../../provider/runtime/providerDrivers"
import { normalizeChatMode } from "../../provider/shared/chat-mode-tools"
import type {
  ProviderKind as LegacyProviderKind,
  ProviderSendTurnInput,
} from "../../provider/types"
import type { RemoteProviderTurnReservation } from "../../remote/providerTurnOwnership"
import {
  acquireCheckpointRecoveryMutationLease,
  recoveryWorkspacesForThread,
} from "../checkpoint-recovery-fence"
import {
  mergeEffectiveRulesIntoSystemInstruction,
  resolveTurnSystemInstruction,
} from "../effective-rules"
import { ensureScratchWorkspace } from "../scratchWorkspace"
import type { WorkspaceRecoveryLease } from "../workspace-recovery-gate"
import { resolveChatWorkspaceRoot } from "../workspace/authorization"
import {
  compactAutomaticallyBeforeSend,
  errorType,
} from "./automatic-compaction"
import {
  bindDispatchProviderTurn,
  dispatchRequestFingerprint,
  existingDispatchResponse,
  existingDurableChatDispatch,
  markAcceptedDispatchMessage,
  markRejectedDispatchMessage,
  persistDispatchUserMessage,
  reserveDurableChatDispatch,
} from "./dispatch-lifecycle"
import { providerHistoryForDispatch } from "./history"
import { previousTurnInterruptionContext } from "./interruption-context"
import { prepareProviderHandoff } from "./provider-handoff"
import {
  buildPreparedTurnInstructionWithRules,
  runMessageSendHooks,
} from "./turn-preparation"
import { threadGoals } from "./goal-registry"
import type { GoalTurn } from "./goals"
import { chatResumes } from "./resume-registry"

/** Admissions currently running in this process, keyed by thread and dispatch id. */
interface InFlightAdmission {
  readonly fingerprint: string
  readonly response: Promise<ChatSendResponse>
}

const inFlightAdmissions = new WeakMap<
  AppState,
  Map<string, InFlightAdmission>
>()

function inFlightAdmissionsFor(
  state: AppState
): Map<string, InFlightAdmission> {
  let admissions = inFlightAdmissions.get(state)
  if (!admissions) {
    admissions = new Map()
    inFlightAdmissions.set(state, admissions)
  }
  return admissions
}

/**
 * Admissions are keyed per thread: a client-chosen message id is only unique
 * within its thread, so keying by the id alone let a same-id request on
 * another thread overwrite (and later evict) the original's entry.
 */
function inFlightAdmissionKey(threadId: string, dispatchId: string): string {
  return JSON.stringify([threadId, dispatchId])
}

/** The hub-served kinds come from the driver registry (providerDrivers.ts). */
export function asHubProviderKind(raw: string): ProviderKind | null {
  const normalized = raw.trim().toLowerCase()
  if (isHubProviderKind(normalized)) return normalized
  // Extra instances arrive under their settings driver (`grok-cli`).
  const canonical = canonicalProviderKindAlias(normalized)
  return canonical && isHubProviderKind(canonical) ? canonical : null
}

export function resolveHubInstanceId(input: {
  readonly state: AppState
  readonly providerKind: ProviderKind
  readonly threadId: string
  readonly explicitInstanceId?: string | null
  readonly operation: string
  readonly requireBinding: boolean
}): string | null {
  if (input.explicitInstanceId) return input.explicitInstanceId
  const binding =
    input.state.providerSessionBindings.getLatestForThreadProvider(
      input.threadId,
      input.providerKind
    )
  if (binding) return binding.providerInstanceId
  if (!input.requireBinding) return null
  throw new HttpError(
    409,
    `Cannot ${input.operation} for thread '${input.threadId}' because no provider session binding exists.`
  )
}

function recordPendingSourceProposedPlanImplementation(
  state: AppState,
  input: {
    readonly sourceProposedPlan?: { threadId: string; planId: string } | null
    readonly implementationThreadId: string
    readonly providerKind: string
    readonly providerInstanceId?: string | null
    readonly acceptedTurnId: string
  }
): void {
  const source = input.sourceProposedPlan
  if (!source) return

  state.sourceProposedPlanImplementations.recordPending({
    sourceProposedPlan: source,
    implementationThreadId: input.implementationThreadId,
    providerKind: input.providerKind,
    providerInstanceId: input.providerInstanceId ?? null,
    acceptedTurnId: input.acceptedTurnId,
  })
}

function clearPendingSourceProposedPlanImplementation(
  state: AppState,
  input: {
    readonly sourceProposedPlan?: { threadId: string; planId: string } | null
    readonly implementationThreadId: string
    readonly providerKind: string
    readonly providerInstanceId?: string | null
    readonly acceptedTurnId?: string | null
  }
): void {
  if (!input.sourceProposedPlan) return
  state.sourceProposedPlanImplementations.clearPending?.({
    implementationThreadId: input.implementationThreadId,
    providerKind: input.providerKind,
    providerInstanceId: input.providerInstanceId ?? null,
    acceptedTurnId: input.acceptedTurnId ?? null,
  })
}

const FINALIZING_TURN_WAIT_TIMEOUT_MS = 10_000

function turnActiveError(threadId: string): HttpError {
  return new HttpError(
    409,
    `Thread '${threadId}' already has active provider work.`,
    "turn_active"
  )
}

/**
 * Refuses a message that `reserveDispatchTurn` would refuse, before the
 * user's hooks run for it: a queued message is sent again until its chat is
 * free. Without a hook to run, that reservation alone decides.
 */
function assertNoRunningTurn(state: AppState, threadId: string): void {
  const coordinator = state.threadTurnCoordinator
  if (
    coordinator.activeOwner(threadId) !== null &&
    !coordinator.isTurnFinalizing(threadId)
  )
    throw turnActiveError(threadId)
}

async function reserveDispatchTurn(
  state: AppState,
  threadId: string,
  owner: string
): Promise<symbol> {
  const coordinator = state.threadTurnCoordinator
  let token = coordinator.reserveTurn(threadId, owner)
  if (!token && coordinator.isTurnFinalizing(threadId)) {
    // Previous turn already emitted its terminal event (`turn_completed`) and
    // is only finishing post-turn checkpoint cleanup; wait briefly instead of
    // rejecting an immediate follow-up with HTTP 409.
    await coordinator.waitForFinalizingTurn(
      threadId,
      FINALIZING_TURN_WAIT_TIMEOUT_MS
    )
    token = coordinator.reserveTurn(threadId, owner)
  }
  if (!token) throw turnActiveError(threadId)
  return token
}

export function chatRecoveryWorkspaces(
  state: AppState,
  threadId: string,
  explicitWorkspace?: string | null
): string[] {
  return [
    ...new Set(
      [explicitWorkspace, ...recoveryWorkspacesForThread(state, threadId)]
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.trim())
        .filter(Boolean)
    ),
  ]
}

function releaseLeaseWhenSettled(
  lease: WorkspaceRecoveryLease | null,
  completion: Promise<unknown>
): void {
  if (!lease) return
  void completion.then(
    () => lease.release(),
    () => lease.release()
  )
}

export async function prepareChatSendBody(
  state: AppState,
  body: ChatSendBody
): Promise<ChatSendBody> {
  const boundPath = await resolveChatWorkspaceRoot(
    state,
    body.thread_id,
    body.project_path
  )
  // Give folderless turns an explicit root so adapters never default to the
  // application's install directory. Approved shell commands still run under
  // the user's account; this root is not an operating-system sandbox.
  const projectPath =
    boundPath ??
    (await ensureScratchWorkspace(state.config.dataDir, body.thread_id))
  const policy = state.agentPermissions

  const trust = policy.evaluateTurnTrust({
    workspacePath: projectPath,
    appMode: body.app_mode,
  })
  if (trust.decision === "deny") {
    throw new HttpError(
      403,
      trust.reason,
      trust.source === "workspace_trust"
        ? "workspace_untrusted"
        : "agent_workspace_required"
    )
  }

  // Provider SDKs use exact mode spellings. Apply the same ceiling to the
  // native session and its callbacks, including on goal continuations.
  const mode = normalizeChatMode(body.chat_mode)
  return {
    ...body,
    project_path: projectPath,
    // Keep an omitted mode distinct for worker admission. Unknown modes
    // must not fall through to a native Full Access agent.
    ...(body.chat_mode == null
      ? {}
      : { chat_mode: mode === "restricted" ? "ask" : mode }),
  }
}

// These adapters call gateToolCall on each tool before executing it. They
// don't need a second, session-wide restriction to enforce individual grants.
const perToolGatedProviders = new Set<LegacyProviderKind>([
  "anthropic",
  "openai",
  "grok",
  "openrouter",
  "lmstudio",
])

function nativePermissionLevel(
  state: AppState,
  body: ChatSendBody,
  legacyKind: LegacyProviderKind | null
) {
  if (legacyKind && perToolGatedProviders.has(legacyKind))
    return body.permission_level
  const projectPath = body.project_path
  const policy = state.agentPermissions
  // Not gated on `app_mode`. Lowering a broad preset when the user has
  // configured an ask/deny grant is what stops a provider from executing that
  // tool without ever emitting an approval request — Codex in `bypass` gets
  // `approvalPolicy: "never"` + `sandbox: "danger-full-access"` and asks for
  // nothing, so there is no request for the hub to intercept. Skipping this in
  // Editor/Canvas mode meant an explicit deny grant was simply ignored there.
  const hasRestrictiveGrants =
    projectPath !== null &&
    typeof policy.hasRestrictiveGrants === "function" &&
    policy.hasRestrictiveGrants(projectPath)
  if (!hasRestrictiveGrants) return body.permission_level

  // Keep hard read-only and chat-mode ceilings intact. Every broader preset
  // is lowered before ProviderHub chooses/restarts a session, which maps this
  // to the provider-neutral `approval-required` runtime mode.
  return normalizeLevel(body.permission_level) === "read-only"
    ? "read-only"
    : "ask-on-edit"
}

export async function dispatchChatTurn(
  state: AppState,
  parsedBody: ChatSendBody,
  reserveRemoteTurn: () => RemoteProviderTurnReservation | null,
  goalHooks?: { guard: () => void; started: (turn: GoalTurn) => void },
  options: {
    /**
     * `false` only for turns the backend starts itself that are not a
     * user's message (an orchestration worker's task). Every message from a
     * client runs the user's "on message send" hooks.
     */
    readonly messageHooks?: boolean
    readonly directDesktopSend?: boolean
  } = {}
): Promise<ChatSendResponse> {
  if (parsedBody.orchestration_prompt && !options.directDesktopSend)
    throw new HttpError(
      403,
      "Prompt orchestration requires a direct desktop message."
    )
  const body = await prepareChatSendBody(state, parsedBody)
  // Element references are persisted with the message; their text is already
  // in the prompt. Never hand their metadata to a provider as a file.
  const providerAttachments = body.attachments.filter(
    (attachment) => attachment.type !== BROWSER_ELEMENT_ATTACHMENT_TYPE
  )
  const remoteProviderReservation = reserveRemoteTurn()
  let remoteProviderReservationTransferred = false
  try {
    const recoveryWorkspaces = chatRecoveryWorkspaces(
      state,
      body.thread_id,
      body.project_path
    )
    const workspaceLease = await acquireCheckpointRecoveryMutationLease(state, {
      threadIds: [body.thread_id],
      // Adapters launched without an explicit cwd inherit the backend
      // process cwd. Gate that exact fallback instead of leaving a
      // project-less provider turn outside repository recovery.
      workspaces:
        recoveryWorkspaces.length > 0 ? recoveryWorkspaces : [process.cwd()],
    })
    let workspaceLeaseTransferred = false
    try {
      const hubKind = asHubProviderKind(body.provider_kind)
      if (body.orchestration_prompt && !hubKind)
        throw new HttpError(
          400,
          "Prompt orchestration requires a native CLI coordinator."
        )
      const hubProviderInstanceId = hubKind
        ? resolveHubInstanceId({
            state,
            providerKind: hubKind,
            threadId: body.thread_id,
            explicitInstanceId:
              body.provider_instance_id ?? body.model_selection?.instanceId,
            operation: "send turn",
            requireBinding: false,
          })
        : null
      const legacyKind = hubKind
        ? null
        : state.providers.resolveProviderKind(body.provider_kind)
      const effectiveProviderKind = hubKind ?? legacyKind!
      // Keep the idempotency identity tied to the caller's request. A Hub
      // instance inferred from mutable session state is an execution detail,
      // not part of the immutable retry fingerprint. Legacy (API) providers
      // have no instances: their turns bind, accept and finish under the
      // request's own `provider_instance_id`, so the model selection's
      // instance must not reach their durable dispatch, or binding the
      // accepted turn fails as a pending → pending transition.
      const effectiveProviderInstanceId = hubKind
        ? (body.provider_instance_id ??
          body.model_selection?.instanceId ??
          null)
        : (body.provider_instance_id ?? null)
      const requestFingerprint = body.user_message_id
        ? dispatchRequestFingerprint(
            body,
            body.user_message_id,
            effectiveProviderKind,
            effectiveProviderInstanceId
          )
        : null
      const admissionKey = body.user_message_id
        ? inFlightAdmissionKey(body.thread_id, body.user_message_id)
        : null
      const admissions = inFlightAdmissionsFor(state)
      const inFlight = admissionKey ? admissions.get(admissionKey) : undefined
      if (inFlight) {
        if (inFlight.fingerprint !== requestFingerprint) {
          throw new HttpError(
            409,
            `Dispatch id '${body.user_message_id}' is already bound to a different request.`,
            "dispatch_id_conflict"
          )
        }
        return { ...(await inFlight.response), replayed: true }
      }
      const existingDispatch = existingDurableChatDispatch(
        state,
        body,
        effectiveProviderKind,
        effectiveProviderInstanceId
      )
      if (existingDispatch) {
        return existingDispatchResponse(existingDispatch)
      }
      const admit = async (): Promise<ChatSendResponse> => {
        // The user's "on message send" hooks run here for every message,
        // whichever client sent it and whether or not it prepared the turn
        // itself: one that fails refuses the message before anything is
        // recorded. A goal's turns ran them with the /goal command
        // (controlThreadGoal). A prepared turn (every BetterC0de client
        // sends `prepareTurn`) gets its system instruction built here.
        const prepared = body.prepare_turn === true
        if (!goalHooks && options.messageHooks !== false)
          await runMessageSendHooks(state, body, () =>
            assertNoRunningTurn(state, body.thread_id)
          )
        // Codex loads its own AGENTS.md, skills, and MCP servers natively via
        // `codex app-server` and never reads `systemInstruction`. Skipping the
        // workspace rules/skills/agents disk crawl saves ~200–450ms per turn.
        const skipPreparedSystemInstruction =
          hubKind === "codex" && !body.system_instruction?.trim()
        const preparedInstruction =
          !skipPreparedSystemInstruction &&
          prepared &&
          !body.system_instruction?.trim()
            ? await buildPreparedTurnInstructionWithRules(state, body)
            : null
        const baseSystemInstruction =
          preparedInstruction?.systemInstruction ?? body.system_instruction
        const effectiveSystemInstruction = skipPreparedSystemInstruction
          ? null
          : preparedInstruction?.effectiveRulesResolution
            ? mergeEffectiveRulesIntoSystemInstruction(
                baseSystemInstruction,
                preparedInstruction.effectiveRulesResolution
              )
            : await resolveTurnSystemInstruction(state, {
                workspaceRoot: body.project_path,
                targetPath: body.rule_target_path,
                systemInstruction: baseSystemInstruction,
              })
        let sharedToken: symbol | undefined
        let tokenTransferred = false
        let providerAdmissionStarted = false
        let orchestrationPrepared = false
        let persistedUserMessageId: string | null = null
        try {
          // Reserve the cross-provider thread token before creating a
          // dispatch row. This prevents two different HTTP callers from
          // persisting pending user turns on the same thread while one of
          // them is generating a pre-turn compaction checkpoint.
          sharedToken = await reserveDispatchTurn(
            state,
            body.thread_id,
            `http:${hubKind ? `hub:${hubKind}` : `legacy:${legacyKind}`}`
          )
          if (remoteProviderReservation) {
            state.remoteProviderTurns.assertActive(remoteProviderReservation)
          }
          if (hubKind) {
            state.providerHub.assertCanStartTurn?.(
              hubKind,
              body.thread_id,
              hubProviderInstanceId
            )
          }
          if (legacyKind) {
            state.providers.assertCanDispatch?.(body.thread_id, legacyKind)
          }

          goalHooks?.guard()
          if (!goalHooks)
            threadGoals.get(state)?.pauseForMessage(body.thread_id)
          // A chat waiting to resume after a limit continues with this
          // turn instead (resume-scheduler.ts).
          chatResumes
            .get(state)
            ?.noteDispatch(
              body,
              goalHooks
                ? "scheduler"
                : options.messageHooks === false
                  ? "worker"
                  : "user"
            )
          // The desktop's own send can skip the hooks (they already ran) and
          // is still the user's message.
          if (
            !goalHooks &&
            (options.messageHooks !== false || options.directDesktopSend)
          )
            state.chatBridge?.noteUserTurn(body.thread_id)
          const durableDispatch = reserveDurableChatDispatch(
            state,
            body,
            effectiveProviderKind,
            effectiveProviderInstanceId
          )
          if (durableDispatch?.reservation.kind === "existing") {
            return existingDispatchResponse(durableDispatch.reservation.record)
          }
          persistedUserMessageId = durableDispatch?.messageId ?? null
          if (!durableDispatch) {
            persistedUserMessageId = persistDispatchUserMessage(state, body)
          }
          const dispatchMessageId = persistedUserMessageId
          const providerHandoff = await prepareProviderHandoff(
            state,
            body,
            effectiveProviderKind,
            dispatchMessageId
          )
          const automaticCompaction = providerHandoff
            ? null
            : await compactAutomaticallyBeforeSend(
                state,
                body,
                dispatchMessageId
              )
          const providerHistory = providerHistoryForDispatch(
            state,
            body,
            persistedUserMessageId
          )
          const interruptionContext = previousTurnInterruptionContext(
            state,
            body.thread_id,
            providerHistory
          )
          const orchestrated = await state.orchestrator.prepareForTurn({
            ...body,
            provider_instance_id:
              hubProviderInstanceId ?? body.provider_instance_id,
          })
          orchestrationPrepared = true
          const providerMessageBase = interruptionContext
            ? `${interruptionContext}\n\n${orchestrated.message}`
            : orchestrated.message
          const inbox = state.chatBridge?.prepareForTurn(
            body.thread_id,
            providerMessageBase,
            // CLIs read the history only when their session is new.
            legacyKind ? providerHistory : undefined
          )
          const providerMessage = inbox?.message ?? providerMessageBase
          goalHooks?.guard()
          state.orchestrator.assertDispatchAllowed(body.thread_id)
          const nativeLevel = nativePermissionLevel(state, body, legacyKind)
          setSessionPermission(body.thread_id, body.permission_level)
          // Hub and legacy providers share the admission, permission,
          // compaction, and durable-dispatch work above. The launch below
          // is the only provider-specific step; settlement (owner attach,
          // accepted receipt, error mapping) stays in this function.
          if (hubKind) {
            const providerInstanceId = hubProviderInstanceId
            let durableProviderInstanceId = providerInstanceId
            let acceptedTurnId: string | null = null
            // Transfer the token reserved before durable message persistence;
            // the Hub owns and releases it after this call succeeds.
            try {
              const turn = state.providerHub.startTurn(
                hubKind,
                {
                  providerInstanceId: providerInstanceId ?? undefined,
                  threadId: body.thread_id,
                  message: providerMessage,
                  modelId: body.model_id,
                  modelSelection: body.model_selection ?? undefined,
                  history: providerHistory,
                  ...(providerAttachments.length > 0
                    ? { attachments: providerAttachments }
                    : {}),
                  projectPath: body.project_path ?? null,
                  systemInstruction: effectiveSystemInstruction,
                  permissionLevel: nativeLevel ?? undefined,
                  reasoningEffort: body.reasoning_effort ?? null,
                  chatMode: body.chat_mode ?? null,
                  appMode: body.app_mode ?? null,
                  designContext: body.design_context ?? null,
                  collaborationMode: body.collaborationMode,
                  // Codex Fast Mode (priority compute, serviceTier: "fast").
                  // Boolean flag — adapter decides whether to forward to wire
                  // based on per-model `additionalSpeedTiers` capability.
                  fastMode: body.fast_mode ?? null,
                  sourceProposedPlan: body.source_proposed_plan,
                },
                {
                  bindings: state.providerSessionBindings,
                  sharedToken,
                  // A restrictive grant requires native interception. Only
                  // unmatched calls keep the chat's requested Full Access.
                  bypassForUnmatchedTools:
                    nativeLevel === "ask-on-edit" &&
                    normalizeLevel(body.permission_level) === "bypass" &&
                    (body.chat_mode == null ||
                      body.chat_mode === "agent" ||
                      body.chat_mode === "debug"),
                  onAccepted: (turnId, acceptedProviderInstanceId) => {
                    acceptedTurnId = turnId
                    durableProviderInstanceId =
                      acceptedProviderInstanceId ?? providerInstanceId
                    bindDispatchProviderTurn(state, {
                      messageId: dispatchMessageId,
                      providerTurnId: turnId,
                      providerInstanceId: durableProviderInstanceId,
                    })
                    recordPendingSourceProposedPlanImplementation(state, {
                      sourceProposedPlan: body.source_proposed_plan,
                      implementationThreadId: body.thread_id,
                      providerKind: hubKind,
                      providerInstanceId: durableProviderInstanceId,
                      acceptedTurnId: turnId,
                    })
                  },
                }
              )
              goalHooks?.started({
                turnId: turn.turnId,
                settled: turn.settled ?? turn.completion,
              })
              const ownerAttachment =
                remoteProviderReservation && state.remoteProviderTurns
                  ? state.remoteProviderTurns.attach(
                      remoteProviderReservation,
                      {
                        turnId: turn.turnId,
                        settled: turn.settled ?? turn.completion,
                        interrupt: () =>
                          state.providerHub.interruptTurnIfActive(
                            toThreadId(body.thread_id),
                            turn.turnId
                          ),
                      }
                    )
                  : Promise.resolve()
              remoteProviderReservationTransferred =
                remoteProviderReservation !== null
              providerAdmissionStarted = true
              tokenTransferred = true
              releaseLeaseWhenSettled(
                workspaceLease,
                turn.settled ?? turn.completion
              )
              workspaceLeaseTransferred = true
              void turn.completion.catch((err) => {
                if (body.orchestration_prompt && body.user_message_id)
                  state.orchestrator.endFullAccess(
                    body.thread_id,
                    body.user_message_id
                  )
                if (dispatchMessageId) {
                  markRejectedDispatchMessage(state, {
                    threadId: body.thread_id,
                    messageId: dispatchMessageId,
                    phase: "asynchronous",
                    error: err,
                  })
                }
                clearPendingSourceProposedPlanImplementation(state, {
                  sourceProposedPlan: body.source_proposed_plan,
                  implementationThreadId: body.thread_id,
                  providerKind: hubKind,
                  providerInstanceId: durableProviderInstanceId,
                  acceptedTurnId: turn.turnId,
                })
                logger.error(
                  {
                    err: (err as Error).message,
                    thread: body.thread_id,
                    provider: hubKind,
                  },
                  "hub sendTurn failed"
                )
              })
              markAcceptedDispatchMessage(state, {
                messageId: dispatchMessageId,
                providerTurnId: turn.turnId,
                providerInstanceId: durableProviderInstanceId,
              })
              inbox?.delivered()
              await ownerAttachment
              return {
                status: "streaming",
                turnId: turn.turnId,
                ...(automaticCompaction ? { automaticCompaction } : {}),
                ...(providerHandoff ? { providerHandoff } : {}),
              }
            } catch (err) {
              clearPendingSourceProposedPlanImplementation(state, {
                sourceProposedPlan: body.source_proposed_plan,
                implementationThreadId: body.thread_id,
                providerKind: hubKind,
                providerInstanceId: durableProviderInstanceId,
                acceptedTurnId,
              })
              throw err
            }
          }
          const kind = legacyKind!
          let acceptedTurnId: string | null = null
          const input: ProviderSendTurnInput = {
            thread_id: body.thread_id,
            message: providerMessage,
            model_id: body.model_id,
            reasoning_effort: body.reasoning_effort,
            chat_mode: body.chat_mode,
            app_mode: body.app_mode,
            design_context: body.design_context,
            project_path: body.project_path,
            history: providerHistory,
            ...(providerAttachments.length > 0
              ? { attachments: providerAttachments }
              : {}),
            system_instruction: effectiveSystemInstruction,
            permission_level: nativeLevel,
            openai_transport: body.openai_transport,
            sandbox: body.sandbox,
            approvalPolicy: body.approvalPolicy,
            personality: body.personality,
            serviceTier: body.serviceTier,
            effort: body.effort,
            collaborationMode: body.collaborationMode,
            sourceProposedPlan: body.source_proposed_plan,
          }
          try {
            const turn = state.providers.dispatchTurnWithHandle(input, kind, {
              sharedToken,
              onAccepted: (turnId) => {
                acceptedTurnId = turnId
                bindDispatchProviderTurn(state, {
                  messageId: dispatchMessageId,
                  providerTurnId: turnId,
                  providerInstanceId: body.provider_instance_id,
                })
                recordPendingSourceProposedPlanImplementation(state, {
                  sourceProposedPlan: body.source_proposed_plan,
                  implementationThreadId: body.thread_id,
                  providerKind: kind,
                  providerInstanceId: body.provider_instance_id,
                  acceptedTurnId: turnId,
                })
              },
            })
            // Goals refuse these providers before dispatch; Autonomous
            // Work runs on them too and learns of the turn here.
            goalHooks?.started({
              turnId: turn.turnId,
              settled: turn.settled ?? turn.completion,
            })
            const ownerAttachment =
              remoteProviderReservation && state.remoteProviderTurns
                ? state.remoteProviderTurns.attach(remoteProviderReservation, {
                    turnId: turn.turnId,
                    settled: turn.settled ?? turn.completion,
                    interrupt: () =>
                      state.providers.interruptTurnIfActive(
                        body.thread_id,
                        turn.turnId
                      ),
                  })
                : Promise.resolve()
            remoteProviderReservationTransferred =
              remoteProviderReservation !== null
            providerAdmissionStarted = true
            tokenTransferred = true
            releaseLeaseWhenSettled(
              workspaceLease,
              turn.settled ?? turn.completion
            )
            workspaceLeaseTransferred = true
            void turn.completion.catch((err) => {
              if (dispatchMessageId) {
                markRejectedDispatchMessage(state, {
                  threadId: body.thread_id,
                  messageId: dispatchMessageId,
                  phase: "asynchronous",
                  error: err,
                })
              }
              clearPendingSourceProposedPlanImplementation(state, {
                sourceProposedPlan: body.source_proposed_plan,
                implementationThreadId: body.thread_id,
                providerKind: kind,
                providerInstanceId: body.provider_instance_id,
                acceptedTurnId: turn.turnId,
              })
              logger.error(
                {
                  errorType: errorType(err),
                  thread: body.thread_id,
                  provider: kind,
                },
                "legacy sendTurn failed"
              )
            })
            markAcceptedDispatchMessage(state, {
              messageId: dispatchMessageId,
              providerTurnId: turn.turnId,
              providerInstanceId: body.provider_instance_id,
            })
            inbox?.delivered()
            await ownerAttachment
            return {
              status: "streaming",
              turnId: turn.turnId,
              ...(automaticCompaction ? { automaticCompaction } : {}),
              ...(providerHandoff ? { providerHandoff } : {}),
            }
          } catch (err) {
            clearPendingSourceProposedPlanImplementation(state, {
              sourceProposedPlan: body.source_proposed_plan,
              implementationThreadId: body.thread_id,
              providerKind: kind,
              providerInstanceId: body.provider_instance_id,
              acceptedTurnId,
            })
            throw err
          }
        } catch (err) {
          if (orchestrationPrepared && !providerAdmissionStarted) {
            state.orchestrator.endFullAccess(body.thread_id)
          }
          if (persistedUserMessageId && !providerAdmissionStarted) {
            markRejectedDispatchMessage(state, {
              threadId: body.thread_id,
              messageId: persistedUserMessageId,
              phase: "synchronous",
              error: err,
            })
          }
          throw err
        } finally {
          if (sharedToken && !tokenTransferred) {
            state.threadTurnCoordinator.releaseTurn(body.thread_id, sharedToken)
          }
        }
      }
      // Publish the promise before admission can run a message hook. Identical
      // requests share this outcome even before a durable receipt exists.
      const response = Promise.resolve().then(admit)
      if (admissionKey && requestFingerprint) {
        admissions.set(admissionKey, {
          fingerprint: requestFingerprint,
          response,
        })
      }
      try {
        return await response
      } finally {
        if (
          admissionKey &&
          admissions.get(admissionKey)?.response === response
        ) {
          admissions.delete(admissionKey)
        }
      }
    } finally {
      if (!workspaceLeaseTransferred) workspaceLease?.release()
    }
  } finally {
    if (remoteProviderReservation && !remoteProviderReservationTransferred) {
      state.remoteProviderTurns.cancel(remoteProviderReservation)
    }
  }
}
