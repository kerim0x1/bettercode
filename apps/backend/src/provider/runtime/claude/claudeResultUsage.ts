import { asRecord, readNumber } from "@betterc0de/schema"
import type { ProviderRuntimeEvent } from "../contracts"

export type ClaudeResultUsage = Extract<
  ProviderRuntimeEvent,
  { type: "token.usage" }
>["usage"]

/** The SDK and terminal attach aggregate turn usage to the root result. */
export function claudeResultUsage(
  envelope: Record<string, unknown>
): ClaudeResultUsage | undefined {
  const result = asRecord(envelope.result)
  const usage = [envelope.usage, asRecord(envelope.message).usage, result.usage]
    .map((value) => asRecord(value))
    .find((record) => Object.keys(record).length > 0)
  const totalCostUsd =
    readNumber(envelope, "total_cost_usd", "totalCostUsd") ??
    readNumber(result, "total_cost_usd", "totalCostUsd")
  const durationMs =
    readNumber(envelope, "duration_ms", "durationMs") ??
    readNumber(result, "duration_ms", "durationMs")
  if (!usage && totalCostUsd === undefined && durationMs === undefined)
    return undefined

  const count = (...keys: string[]) => {
    const value = usage && readNumber(usage, ...keys)
    return value !== undefined && Number.isSafeInteger(value) && value >= 0
      ? value
      : 0
  }
  const inputTokens = count("input_tokens", "inputTokens")
  const outputTokens = count("output_tokens", "outputTokens")
  const cacheReadTokens = count(
    "cache_read_input_tokens",
    "cacheReadInputTokens",
    "cache_read_tokens",
    "cacheReadTokens"
  )
  const cacheCreationTokens = count(
    "cache_creation_input_tokens",
    "cacheCreationInputTokens",
    "cache_creation_tokens",
    "cacheCreationTokens"
  )
  const reasoningOutputTokens = count(
    "reasoning_output_tokens",
    "reasoningOutputTokens"
  )
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    ...(cacheReadTokens + cacheCreationTokens > 0
      ? {
          cachedInputTokens: cacheReadTokens + cacheCreationTokens,
          cacheReadTokens,
          cacheCreationTokens,
        }
      : {}),
    ...(reasoningOutputTokens > 0 ? { reasoningOutputTokens } : {}),
    ...(totalCostUsd !== undefined && totalCostUsd >= 0
      ? { totalCostUsd }
      : {}),
    ...(durationMs !== undefined &&
    Number.isSafeInteger(durationMs) &&
    durationMs >= 0
      ? { durationMs }
      : {}),
  }
}
