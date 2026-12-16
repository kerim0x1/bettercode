import { TURN_IDLE_TIMEOUT_DEFAULT_MS } from "../../turnLimits"
import {
  buildAntigravityAcpSpawnInput,
  type AntigravityAcpRuntimeSettings,
} from "./AntigravityAcpSupport"
import {
  createAcpRuntime,
  type AcpEvent,
  type AcpExit,
  type AcpMode,
  type AcpModeState,
  type AcpPermissionRequest,
  type AcpPlanUpdate,
  type AcpRuntime,
  type AcpRuntimeOptions,
  type AcpRuntimeProfile,
  type AcpSessionSetupResult,
  type AcpStarted,
  type AcpToolCallState,
} from "../acp/AcpRuntimeBase"

/**
 * Google Antigravity CLI's `agy acp` runtime. The protocol machinery lives in
 * `acp/AcpRuntimeBase`; this file only declares Antigravity's wire profile.
 */

export type AntigravityAcpMode = AcpMode
export type AntigravityAcpModeState = AcpModeState
export type AntigravityAcpStarted = AcpStarted
export type AntigravityAcpSessionSetupResult = AcpSessionSetupResult
export type AntigravityAcpToolCallState = AcpToolCallState
export type AntigravityAcpPlanUpdate = AcpPlanUpdate
export type AntigravityAcpPermissionRequest = AcpPermissionRequest
export type AntigravityAcpExit = AcpExit
export type AntigravityAcpEvent = AcpEvent
export type AntigravityAcpRuntime = AcpRuntime
export type AntigravityAcpRuntimeOptions =
  AcpRuntimeOptions<AntigravityAcpRuntimeSettings>

const ANTIGRAVITY_CLIENT_CAPABILITIES = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
} as const

export function antigravityAuthError(cause: unknown): Error {
  const detail = cause instanceof Error ? cause.message : String(cause)
  return new Error(
    `Antigravity CLI is not authenticated. Run \`agy login\` (or set GEMINI_API_KEY) and try again. (${detail})`
  )
}

export const ANTIGRAVITY_RUNTIME_PROFILE: AcpRuntimeProfile<AntigravityAcpRuntimeSettings> =
  {
    label: "Antigravity",
    buildSpawnInput: buildAntigravityAcpSpawnInput,
    clientCapabilities: ANTIGRAVITY_CLIENT_CAPABILITIES,
    // agy can acknowledge a launch as "completed" with only rawInput, then
    // wait silently for its native workers. Use the hub's bounded allowance
    // until a result arrives. The runtime resets the tool map each turn.
    extendedIdleLimitMs(tools) {
      for (const { data, status } of tools) {
        if (
          data.toolName === "invoke_subagent" &&
          status !== "failed" &&
          status !== "cancelled" &&
          data.rawOutput == null
        )
          return TURN_IDLE_TIMEOUT_DEFAULT_MS
      }
      return undefined
    },
    // A signed-in `agy acp` serves sessions directly without an eager
    // `authenticate` round-trip. Only fall back when session setup asks for auth.
    auth: { strategy: "lazy", toAuthError: antigravityAuthError },
  }

export function createAntigravityAcpRuntime(
  options: AntigravityAcpRuntimeOptions
): AntigravityAcpRuntime {
  return createAcpRuntime(ANTIGRAVITY_RUNTIME_PROFILE, options)
}
