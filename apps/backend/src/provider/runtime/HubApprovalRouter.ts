import type {
  ApprovalRequestId,
  ProviderApprovalDecision,
  ProviderKind,
  ProviderRuntimeEvent,
  ThreadId,
} from "./contracts"
import type { HubApprovalRequests } from "./HubApprovalRequests"
import { ProviderInstanceUnavailableError } from "./ProviderHubErrors"
import type { ProviderRuntimeInstance } from "./ProviderHubTypes"
import type { ProviderSessionBindingStore } from "./ProviderSessionBindingStore"
import {
  pendingRequestKindFromDecisionKind,
  StalePendingProviderRequestError,
} from "./pendingRequestErrors"

/** What approval routing needs from the hub. */
export interface HubApprovalRouterHost {
  resolveInstance(input: {
    readonly provider?: ProviderKind | null
    readonly instanceId?: string | null
  }): ProviderRuntimeInstance | null
  /** The instance the thread's active turn runs on, if any. */
  activeTurnInstanceId(thread: string): string | null | undefined
}

/**
 * Routes approval answers and permission-mode changes to the instance that
 * owns the thread's live session. The live request bookkeeping and the policy-driven auto-answers stay in
 * {@link HubApprovalRequests}; this class only decides where a response goes.
 */
export class HubApprovalRouter {
  constructor(
    private readonly requests: HubApprovalRequests,
    private readonly host: HubApprovalRouterHost
  ) {}

  /** Classify requests on the way into the hub's single delivery lane. */
  deliver(
    instance: ProviderRuntimeInstance,
    event: ProviderRuntimeEvent
  ): void {
    this.requests.deliver(instance, event)
  }

  async respondToRequest(
    provider: ProviderKind,
    thread: ThreadId,
    requestId: ApprovalRequestId,
    decision: ProviderApprovalDecision,
    instanceId?: string | null,
    bindings?: ProviderSessionBindingStore
  ): Promise<void> {
    const instance = this.resolveRequestInstance(
      provider,
      thread,
      instanceId,
      bindings
    )
    if (!instance.adapter.hasSession(thread)) {
      throw new StalePendingProviderRequestError(
        pendingRequestKindFromDecisionKind(decision.kind),
        requestId
      )
    }
    await instance.adapter.respondToRequest(thread, requestId, decision)
  }

  async setPermissionMode(
    provider: ProviderKind,
    thread: ThreadId,
    mode: "default" | "plan" | "acceptEdits" | "bypassPermissions",
    instanceId?: string | null,
    bindings?: ProviderSessionBindingStore,
    permissionLevel?: string
  ): Promise<{ applied: "live" | "queued" | "unsupported" }> {
    const instance = this.resolveRequestInstance(
      provider,
      thread,
      instanceId,
      bindings
    )
    const change = this.requests.updatePermissionMode(
      thread,
      mode,
      permissionLevel
    )
    await this.requests.reconcile(instance, thread)
    // A newer choice can arrive while a pending approval is settling.
    // Never send the old SDK mode into the new turn.
    if (!change.isCurrent()) return { applied: "queued" }
    if (
      instance.adapter.setPermissionMode &&
      change.nativeMode &&
      instance.adapter.hasSession(thread)
    ) {
      const native = await instance.adapter.setPermissionMode(
        thread,
        change.nativeMode
      )
      return { applied: change.applied === "live" ? "live" : native.applied }
    }
    return { applied: change.applied }
  }

  private resolveRequestInstance(
    provider: ProviderKind,
    thread: ThreadId,
    instanceId?: string | null,
    bindings?: ProviderSessionBindingStore
  ): ProviderRuntimeInstance {
    const activeInstanceId = this.host.activeTurnInstanceId(thread)
    const requestedInstanceId =
      instanceId ??
      activeInstanceId ??
      bindings?.getLatestForThreadProvider(thread, provider)
        ?.providerInstanceId ??
      null
    const instance = this.host.resolveInstance({
      provider,
      instanceId: requestedInstanceId,
    })
    if (
      !instance ||
      (activeInstanceId && activeInstanceId !== instance.instanceId)
    ) {
      throw new ProviderInstanceUnavailableError(provider, requestedInstanceId)
    }
    return instance
  }
}
