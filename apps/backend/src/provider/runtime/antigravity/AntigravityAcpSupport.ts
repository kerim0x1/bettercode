import { createModelCapabilities, type ProviderModel } from "@betterc0de/schema"
import {
  buildAcpDiscoveredModelsFromConfigOptions,
  buildAcpDiscoveredModelsFromSessionModels,
  findAcpModelConfigOption,
} from "../acp/AcpSessionConfig"
import type { AcpStarted } from "../acp/AcpRuntimeBase"
import { ANTIGRAVITY_BINARY_NAME } from "./AntigravityBinaryResolution"

export interface AntigravityAcpRuntimeSettings {
  readonly binaryPath?: string | null
}

export interface AntigravityAcpSpawnInput {
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly cwd: string
  readonly env?: NodeJS.ProcessEnv
}

const EFFORT_ORDER = ["low", "medium", "high", "xhigh", "max"] as const
const EFFORT_LABELS: Readonly<Record<(typeof EFFORT_ORDER)[number], string>> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra",
  max: "Max",
}

/**
 * Google Antigravity CLI exposes its native Agent Client Protocol server via
 * `agy acp` (JSON-RPC 2.0 over stdio).
 */
export function buildAntigravityAcpSpawnInput(
  settings: AntigravityAcpRuntimeSettings | null | undefined,
  cwd: string,
  environment?: NodeJS.ProcessEnv
): AntigravityAcpSpawnInput {
  return {
    command: settings?.binaryPath || ANTIGRAVITY_BINARY_NAME,
    args: ["acp"],
    cwd,
    ...(environment ? { env: environment } : {}),
  }
}

/**
 * Antigravity's `session/new` advertises both:
 *  - `configOptions` with the clean base model ids (`gemini-4-neon`,
 *    `claude-opus-5-5`, …) and the active model's `thought_level` select; and
 *  - `models.availableModels` with every `<base>-<effort>` variant enabled on
 *    the user's account (`gemini-4-neon-xhigh`, `claude-opus-5-5-high`, …).
 *
 * Combining both lets us populate accurate per-model Thinking Level descriptors
 * for every model on the very first probe without issuing extra RPC round-trips.
 */
export function buildAntigravityDiscoveredModels(
  started: AcpStarted
): ReadonlyArray<ProviderModel> {
  const modelOption = findAcpModelConfigOption(started.configOptions)
  if (!modelOption) {
    return buildAcpDiscoveredModelsFromSessionModels(
      started.sessionSetupResult?.models
    )
  }
  const baseModels = buildAcpDiscoveredModelsFromConfigOptions(
    started.configOptions
  )
  const variants = started.sessionSetupResult?.models?.availableModels ?? []
  if (variants.length === 0) return baseModels

  const variantIds = new Set(
    variants
      .map((entry) => entry.modelId?.trim().toLowerCase())
      .filter((id): id is string => Boolean(id))
  )
  const thoughtOption = started.configOptions.find(
    (option) =>
      option.type === "select" &&
      (option.category?.trim().toLowerCase() === "thought_level" ||
        option.id.trim().toLowerCase() === "thought_level")
  )
  const thoughtLabel = thoughtOption?.name?.trim() || "Thinking Level"

  return baseModels.map((model) => {
    if ((model.capabilities?.optionDescriptors?.length ?? 0) > 0) {
      return model
    }
    const baseKey = model.slug.trim().toLowerCase()
    const matchedEfforts = EFFORT_ORDER.filter((effort) =>
      variantIds.has(`${baseKey}-${effort}`)
    )
    if (matchedEfforts.length === 0) return model
    const defaultEffort = matchedEfforts.includes("high")
      ? "high"
      : matchedEfforts.includes("medium")
        ? "medium"
        : matchedEfforts[0]!
    return {
      ...model,
      capabilities: createModelCapabilities({
        optionDescriptors: [
          {
            id: "reasoning",
            label: thoughtLabel,
            type: "select",
            currentValue: defaultEffort,
            options: matchedEfforts.map((effort) => ({
              id: effort,
              label: EFFORT_LABELS[effort],
              ...(effort === defaultEffort ? { isDefault: true as const } : {}),
            })),
          },
        ],
      }),
    }
  })
}
