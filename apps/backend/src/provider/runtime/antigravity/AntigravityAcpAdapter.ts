import {
  AcpAdapterBase,
  type AcpAdapterOptions,
  type AcpProviderProfile,
} from "../acp/AcpAdapterBase"
import { findAcpModelConfigOption } from "../acp/AcpSessionConfig"
import {
  buildAntigravityDiscoveredModels,
  type AntigravityAcpRuntimeSettings,
} from "./AntigravityAcpSupport"
import {
  ANTIGRAVITY_RUNTIME_PROFILE,
  type AntigravityAcpRuntime,
  type AntigravityAcpRuntimeOptions,
} from "./AntigravityAcpRuntime"
import {
  ANTIGRAVITY_BINARY_NAME,
  resolveAntigravityBinaryAsync,
} from "./AntigravityBinaryResolution"
import {
  antigravityAccountModels,
  antigravityModelAccountIdentity,
  saveAntigravityAccountModels,
} from "./AntigravityAccountModels"

/**
 * Google Antigravity CLI provider — drives `agy acp` over the Agent Client
 * Protocol. Session lifecycle, turn dispatch, permission routing and cleanup
 * quarantine live in `acp/AcpAdapterBase`; this file declares only
 * Antigravity's profile: async binary resolution, per-model Thinking Level
 * discovery, native `plan`/`accept-edits`/`default` mode mapping, and a
 * per-tool-call read-only ceiling for Ask/Read-Only/Security modes.
 */

export interface AntigravityAcpAdapterOptions extends AcpAdapterOptions<AntigravityAcpRuntimeSettings> {
  readonly runtimeFactory?: AntigravityAcpRuntimeFactory
  readonly modelCacheDir?: string
  readonly modelHomeDir?: string
  /** Deterministic account namespace for a runtime-factory test. */
  readonly modelAccountIdentity?: string | null
}

export type AntigravityAcpRuntimeFactory = (
  input: AntigravityAcpRuntimeOptions
) => AntigravityAcpRuntime

export function isAntigravityReadOnlyIntent(input: {
  readonly chatMode?: string | null
  readonly runtimeMode?: string | null
}): boolean {
  const values = [input.chatMode, input.runtimeMode].map((value) =>
    value?.trim().toLowerCase()
  )
  return values.some(
    (value) => value === "ask" || value === "security" || value === "read-only"
  )
}

export function antigravityReadOnlyDeniesAcpKind(
  kind: string | "unknown"
): boolean {
  switch (kind) {
    case "read":
    case "fetch":
    case "search":
      return false
    default:
      return true
  }
}

export const ANTIGRAVITY_PROFILE: AcpProviderProfile<
  AntigravityAcpRuntimeSettings,
  AntigravityAcpAdapterOptions
> = {
  kind: "antigravity",
  displayName: "Antigravity",
  label: "Antigravity",
  defaultInstanceId: "antigravity",
  continuationPrefix: "antigravity",
  errorCodePrefix: "ANTIGRAVITY_ACP",
  modelProbeThreadId: "_antigravity-model-probe",
  // The bounded async status/runtime path performs binary verification.
  isConfigured: () => true,
  resolveRuntimeSettings: async (options) => {
    const binaryPath = options.runtimeFactory
      ? options.binaryPath?.trim() || ANTIGRAVITY_BINARY_NAME
      : ((await resolveAntigravityBinaryAsync(options.binaryPath))
          ?.binaryPath ?? null)
    if (!binaryPath) {
      throw new Error(
        process.platform === "win32"
          ? "Antigravity CLI (`agy`) not found. Install it via `irm https://antigravity.google/cli/install.ps1 | iex`, or set its full path in Settings → Providers."
          : "Antigravity CLI (`agy`) not found. Install it via `curl -fsSL https://antigravity.google/cli/install.sh | bash`, or set its full path in Settings → Providers."
      )
    }
    return { binaryPath }
  },
  runtimeProfile: ANTIGRAVITY_RUNTIME_PROFILE,
  models: {
    fallback: (options) => antigravityAccountModels(options),
    cacheIdentity: (options) => antigravityModelAccountIdentity(options),
    onLiveModels: (options, models) =>
      saveAntigravityAccountModels(options, models),
    fromStarted: buildAntigravityDiscoveredModels,
    isEmptyAuthoritative: (started) =>
      Boolean(findAcpModelConfigOption(started.configOptions)) ||
      Array.isArray(started.sessionSetupResult?.models?.availableModels),
    unconfiguredCheckedAt: "probe-start",
  },
  // Antigravity advertises `default`, `accept-edits`, and `plan`, but not a
  // read-only mode. Enforce read-only / ask / security per tool call before
  // durable grants so workspace-changing tools are always refused.
  permissionCeiling: ({ runtimeMode, kind }) =>
    isAntigravityReadOnlyIntent({ runtimeMode }) &&
    antigravityReadOnlyDeniesAcpKind(kind)
      ? {
          reason:
            "Read-only mode: Antigravity may read and search this workspace but not change it.",
        }
      : null,
  supportsUserInput: false,
  setModelFailure: "throw",
  missingSafeMode: { behaviour: "keep-native" },
  approvalModeAliases: ["ask", "default"],
  autoAcceptEditsModeAliases: ["accept-edits", "accept_edits"],
}

export class AntigravityAcpAdapter extends AcpAdapterBase<
  AntigravityAcpRuntimeSettings,
  AntigravityAcpAdapterOptions
> {
  constructor(options: AntigravityAcpAdapterOptions = {}) {
    super(ANTIGRAVITY_PROFILE, options)
  }
}
