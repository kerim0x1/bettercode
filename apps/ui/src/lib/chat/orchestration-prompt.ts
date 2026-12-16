import { parseOrchestrationPrompt } from "@betterc0de/schema"
import { isRemoteRuntime } from "@/services/backend/runtime"

/** A composer hint for opt-in, queueing and comparison only. Never a dispatch plan. */
export function isExplicitDelegationHint(text: string): boolean {
  return !isRemoteRuntime() && parseOrchestrationPrompt(text) !== null
}
