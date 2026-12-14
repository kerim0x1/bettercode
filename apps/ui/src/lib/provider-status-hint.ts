import type { UiProvider } from "@/lib/provider-types"

/** Fallback tooltip text per `authType` for providers that don't supply a
 *  `setupHint` from the backend. Keeps the renderer self-sufficient even
 *  when an old backend / a missing override leaves `setupHint` empty. */
const DEFAULT_HINT_BY_AUTH_TYPE: Record<string, string> = {
  "api-key": "Not set up — add an API key in Settings.",
  cli: "Not set up — CLI not installed or not signed in.",
  "local-server": "Not set up — local server not reachable.",
  oauth: "Not set up — sign-in required.",
}

const GENERIC_HINT = "Not set up."

type ProviderSetup = Pick<
  UiProvider,
  "configured" | "modelsReady" | "setupHint" | "authType"
>

/**
 * Resolves the on-hover tooltip text for an unconfigured provider entry
 * in the model picker. Priority:
 *   1. `provider.setupHint` from the backend (most specific).
 *   2. Per-`authType` default copy.
 *   3. Generic "Nicht eingerichtet." fallback.
 *
 * Returns `undefined` for configured providers so the dropdown items
 * can be rendered without a tooltip wrapper at all.
 */
export function resolveProviderSetupHint(
  provider: ProviderSetup
): string | undefined {
  if (!isProviderUnconfigured(provider)) return undefined
  if (provider.setupHint) return provider.setupHint
  if (provider.authType && DEFAULT_HINT_BY_AUTH_TYPE[provider.authType]) {
    return DEFAULT_HINT_BY_AUTH_TYPE[provider.authType]
  }
  return GENERIC_HINT
}

/** Keep ordinary unknown statuses enabled on first paint. Dynamic catalogs
 * can explicitly supply a setup hint while their first check is pending. */
export function isProviderUnconfigured(provider: ProviderSetup): boolean {
  return (
    provider.configured === false ||
    (provider.configured === undefined &&
      provider.modelsReady === false &&
      !!provider.setupHint)
  )
}
