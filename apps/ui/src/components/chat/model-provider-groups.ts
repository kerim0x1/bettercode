import { canonicalProviderKindAlias } from "@betterc0de/schema/provider-kind"
import type { UiProvider } from "@/lib/provider-types"

const groupOrder = ["CLI", "API", "Local", "Other"] as const
export type ProviderGroup = (typeof groupOrder)[number]

/** Group by connection, so Claude CLI and the Anthropic API stay distinct
 * even if their model catalogs or account display names are identical. */
export function providerGroup(
  provider: Pick<
    UiProvider,
    "id" | "providerKind" | "openaiTransport" | "authType"
  >
): ProviderGroup {
  if (provider.openaiTransport === "cli") return "CLI"
  if (provider.openaiTransport === "api") return "API"
  if (provider.authType === "local-server") return "Local"
  if (provider.authType === "cli") return "CLI"

  const kind = canonicalProviderKindAlias(provider.providerKind ?? provider.id)
  switch (kind) {
    case "claude":
    case "anthropic_cli":
    case "codex":
    case "codex_cli":
    case "cursor":
    case "grok_cli":
    case "antigravity":
      return "CLI"
    case "openai":
    case "anthropic":
    case "google":
    case "grok":
    case "openrouter":
      return "API"
    case "lmstudio":
      return "Local"
    default:
      return provider.authType === "api-key" || provider.id.endsWith("-api")
        ? "API"
        : "Other"
  }
}

/** Preserve instance order within a section, including custom providers. */
export function groupProviders(providers: ReadonlyArray<UiProvider>) {
  const members: Record<ProviderGroup, UiProvider[]> = {
    CLI: [],
    API: [],
    Local: [],
    Other: [],
  }
  for (const provider of providers)
    members[providerGroup(provider)].push(provider)
  return groupOrder.flatMap((label) =>
    members[label].length ? [{ label, providers: members[label] }] : []
  )
}
