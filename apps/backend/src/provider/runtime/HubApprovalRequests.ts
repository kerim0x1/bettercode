import { randomUUID } from "node:crypto"
import {
  approvalRequestId,
  threadId,
  type ProviderAdapterShape,
  type ProviderApprovalDecision,
  type ProviderKind,
  type ProviderRuntimeEvent,
} from "./contracts"
import {
  configuredAgentAllowMayAutoApprove,
  currentAgentPermissionRuntimeContext,
  listConfiguredAgentPermissionGrants,
  updateAgentPermissionRuntimeLevel,
} from "../agent-permission-runtime"
import { normalizeLevel } from "../permissions"
import {
  decideHubApproval,
  type HubApprovalDecision,
} from "./hubApprovalPolicy"

interface ApprovalInstance {
  readonly instanceId: string
  readonly provider?: ProviderKind | null
  readonly adapter: Pick<ProviderAdapterShape, "provider" | "respondToRequest">
}

type PermissionMode = "default" | "plan" | "acceptEdits" | "bypassPermissions"

interface PendingApproval {
  readonly instance: ApprovalInstance
  readonly event: ProviderRuntimeEvent
  hidden: boolean
  response?: Promise<void>
}

/** Live requests only; the runtime event journal remains the durable source. */
export class HubApprovalRequests {
  private readonly pending = new Map<string, PendingApproval>()

  constructor(
    private readonly callbacks: {
      emit: (event: ProviderRuntimeEvent, provider: ProviderKind) => void
      onError: (
        event: ProviderRuntimeEvent,
        instanceId: string,
        provider: ProviderKind,
        error: unknown
      ) => void
    }
  ) {}

  updatePermissionMode(
    thread: string,
    mode: PermissionMode,
    permissionLevel?: string
  ): {
    nativeMode: PermissionMode | null
    applied: "live" | "queued"
    isCurrent: () => boolean
  } {
    const level =
      mode === "plan"
        ? "read-only"
        : (permissionLevel ??
          (mode === "bypassPermissions"
            ? "bypass"
            : mode === "acceptEdits"
              ? "allow-edits"
              : "ask-on-edit"))
    const context = updateAgentPermissionRuntimeLevel(thread, level)
    const mayAutoApprove = configuredAgentAllowMayAutoApprove(thread)
    const bypass = normalizeLevel(level) === "bypass"
    const restrictiveGrants = listConfiguredAgentPermissionGrants(thread).some(
      (grant) => grant.behavior !== "allow"
    )
    return {
      isCurrent: () => currentAgentPermissionRuntimeContext(thread) === context,
      // Never remove a native ceiling or durable grant to implement a preset.
      nativeMode:
        context?.chatMode === "plan" || context?.chatMode === "ask"
          ? null
          : (bypass || mode === "acceptEdits") &&
              (!mayAutoApprove || restrictiveGrants)
            ? "default"
            : mode,
      applied: context && bypass && mayAutoApprove ? "live" : "queued",
    }
  }

  /** Classify before projection, but do not answer until after journaling. */
  deliver(instance: ApprovalInstance, incoming: ProviderRuntimeEvent): void {
    const provider = instance.provider ?? instance.adapter.provider
    // The automatic decision is host-owned, never an adapter instruction.
    const event =
      incoming.type === "request.opened" && incoming.autoDecision !== undefined
        ? { ...incoming, autoDecision: undefined }
        : incoming
    if (
      event.type === "request.opened" &&
      event.kind === "tool_approval" &&
      event.requestId
    ) {
      const key = this.key(instance, event)
      const context = currentAgentPermissionRuntimeContext(event.threadId)
      const decision = this.classify(event)
      const autoDecision =
        decision.kind === "ignore"
          ? undefined
          : decision.kind === "deny-ceiling" || decision.decision === "deny"
            ? "deny"
            : "approve"
      this.callbacks.emit(
        autoDecision ? { ...event, autoDecision } : event,
        provider
      )
      if (this.pending.has(key)) return
      const pending = { instance, event, hidden: Boolean(autoDecision) }
      this.pending.set(key, pending)
      void this.apply(pending, decision, context).catch(() => undefined)
      return
    }

    this.callbacks.emit(event, provider)
    if (
      event.type === "request.resolved" ||
      event.type === "approval.resolved"
    ) {
      this.pending.delete(this.key(instance, event))
    } else if (
      event.type === "turn.completed" ||
      event.type === "turn.aborted" ||
      event.type === "session.exited"
    ) {
      for (const [pendingKey, pending] of this.pending) {
        if (
          pending.instance === instance &&
          pending.event.threadId === event.threadId
        )
          this.pending.delete(pendingKey)
      }
    }
  }

  async reconcile(instance: ApprovalInstance, thread: string): Promise<void> {
    for (const pending of [...this.pending.values()]) {
      if (pending.instance === instance && pending.event.threadId === thread)
        await this.apply(pending, this.classify(pending.event))
    }
  }

  private reveal(pending: PendingApproval): void {
    if (!pending.hidden) return
    pending.hidden = false
    this.callbacks.emit(
      { ...pending.event, eventId: randomUUID(), at: Date.now() },
      pending.instance.provider ?? pending.instance.adapter.provider
    )
  }

  private async apply(
    pending: PendingApproval,
    initial: HubApprovalDecision,
    context = currentAgentPermissionRuntimeContext(pending.event.threadId)
  ): Promise<void> {
    const { instance, event } = pending
    const key = this.key(instance, event)
    const request = event.requestId
    if (!request || this.pending.get(key) !== pending) return
    if (pending.response) return pending.response
    if (initial.kind === "ignore") return
    const provider = instance.provider ?? instance.adapter.provider
    pending.response = Promise.resolve()
      .then(async () => {
        if (this.pending.get(key) !== pending) return
        // An immediate downgrade can precede this scheduled RPC. The context
        // object changes on every switch, but its turn ownership is preserved.
        const current = currentAgentPermissionRuntimeContext(event.threadId)
        const decision = current === context ? initial : this.classify(event)
        if (decision.kind === "ignore") {
          this.reveal(pending)
          return
        }
        const answer: Extract<
          ProviderApprovalDecision,
          { kind: "tool_approval" }
        > =
          decision.kind === "deny-ceiling" || decision.decision === "deny"
            ? {
                kind: "tool_approval",
                decision: "deny",
                message: decision.reason,
              }
            : { kind: "tool_approval", decision: "approve" }

        if (decision.kind === "durable" && decision.decision === "deny") {
          this.callbacks.emit(
            {
              threadId: event.threadId,
              providerKind: event.providerKind ?? provider,
              providerInstanceId:
                event.providerInstanceId ?? instance.instanceId,
              eventId: randomUUID(),
              at: Date.now(),
              type: "tool.denied",
              turnId: event.turnId,
              payload: { toolName: decision.toolName, reason: decision.reason },
            } as ProviderRuntimeEvent,
            provider
          )
        }
        try {
          await instance.adapter.respondToRequest(
            threadId(event.threadId),
            approvalRequestId(request),
            answer
          )
          if (this.pending.get(key) === pending) this.pending.delete(key)
        } catch (error) {
          if (this.pending.get(key) !== pending) return
          this.callbacks.onError(event, instance.instanceId, provider, error)
          // Never turn a policy denial into a user-overridable request.
          if (answer.decision === "approve") this.reveal(pending)
          throw error
        }
      })
      .finally(() => {
        pending.response = undefined
      })
    return pending.response
  }

  private classify(event: ProviderRuntimeEvent): HubApprovalDecision {
    try {
      return decideHubApproval(event)
    } catch {
      // If reading trust or a rule fails, settle the native request without
      // granting access or leaving the CLI blocked on invisible input.
      return {
        kind: "deny-ceiling",
        toolName:
          event.type === "request.opened" ? (event.tool ?? "tool") : "tool",
        reason: "Unable to verify the workspace permission rules. Try again.",
      }
    }
  }

  private key(instance: ApprovalInstance, event: ProviderRuntimeEvent): string {
    return JSON.stringify([
      instance.instanceId,
      event.threadId,
      event.requestId,
    ])
  }
}
