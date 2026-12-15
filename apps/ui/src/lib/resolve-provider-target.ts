import { isRecord } from "@betterc0de/schema"
import { getSettings } from "@/services/backend/coreApi"
import type { OpenAiTransport } from "@/lib/provider-types"

function configured(value: unknown): boolean {
  return isRecord(value)
    ? value.configured === true
    : typeof value === "string" && value.trim().length > 0
}

function hasEnabledKey(config: unknown): boolean {
  if (!isRecord(config) || config.enabled === false) return false
  // A managed list supersedes the legacy field, even when it is empty.
  return Array.isArray(config.api_keys)
    ? config.api_keys.some(
        (entry) =>
          isRecord(entry) &&
          entry.enabled !== false &&
          configured(entry.api_key)
      )
    : configured(config.api_key)
}

/**
 * Resolve the backend provider + transport to actually use for a send.
 *
 * The UI lets users pick a provider conceptually (e.g. "Claude"), but the
 * actual wire call may need to go somewhere else — e.g. if the user hasn't
 * configured an API key for the direct provider but has OpenRouter set up
 * with a compatible model ID, we transparently reroute through OpenRouter.
 *
 * Returns `{ providerKind, openaiTransport }`. `openaiTransport` is only
 * meaningful for OpenAI-family providers (`api` / `oauth` / `cli`).
 */
export async function resolveProviderTarget(
  provider:
    | {
        id: string
        providerKind?: string
        openaiTransport?: OpenAiTransport
        providerInstanceId?: string
        configured?: boolean
      }
    | undefined,
  modelId: string
): Promise<{
  providerKind: string
  openaiTransport: OpenAiTransport | null
  providerInstanceId: string | null
}> {
  const providerKind = provider?.providerKind ?? provider?.id ?? "openai"
  const openaiTransport = provider?.openaiTransport ?? null
  const providerInstanceId = provider?.providerInstanceId ?? null

  const selected = { providerKind, openaiTransport, providerInstanceId }

  // A CLI, an explicit transport/instance, or a working direct provider
  // (including environment credentials) always keeps its own destination.
  if (
    !modelId.includes("/") ||
    providerInstanceId ||
    openaiTransport ||
    provider?.configured ||
    !["openai", "anthropic", "google", "grok", "deepseek"].includes(
      providerKind
    )
  )
    return selected

  try {
    const { providers } = await getSettings()
    if (
      isRecord(providers) &&
      !hasEnabledKey(providers[providerKind]) &&
      hasEnabledKey(providers.openrouter)
    )
      return {
        providerKind: "openrouter",
        openaiTransport: null,
        providerInstanceId: null,
      }
  } catch {
    // Without a settings snapshot, keep the user's selected destination.
  }
  return selected
}
