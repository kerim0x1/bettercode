import { describe, expect, it } from "vitest"
import type { UiProvider } from "@/lib/provider-types"
import { groupProviders, providerGroup } from "./model-provider-groups"

function provider(id: string, extra: Partial<UiProvider> = {}): UiProvider {
  return { id, name: id, logo: "", models: [], ...extra }
}

describe("model menu provider groups", () => {
  it("keeps CLI and API accounts distinct even when the names match", () => {
    const cli = provider("claude", { name: "Claude" })
    const api = provider("anthropic-api", {
      name: "Claude",
      providerKind: "anthropic",
    })
    const extra = provider("work", { providerKind: "claudeAgent" })
    expect(groupProviders([api, cli, extra])).toEqual([
      { label: "CLI", providers: [cli, extra] },
      { label: "API", providers: [api] },
    ])
  })

  it("uses explicit transports and recognized runtime aliases", () => {
    expect(providerGroup(provider("openai", { openaiTransport: "cli" }))).toBe(
      "CLI"
    )
    expect(providerGroup(provider("codex", { openaiTransport: "api" }))).toBe(
      "API"
    )
    expect(providerGroup(provider("agy"))).toBe("CLI")
    expect(providerGroup(provider("grok-cli"))).toBe("CLI")
    expect(providerGroup(provider("grok"))).toBe("API")
    expect(providerGroup(provider("openrouter"))).toBe("API")
    expect(providerGroup(provider("lmstudio"))).toBe("Local")
  })

  it("keeps plugins and local providers without adding empty groups", () => {
    const local = provider("server", { authType: "local-server" })
    const cli = provider("shell", { authType: "cli" })
    const plugin = provider("plugin")
    expect(groupProviders([plugin, cli, local])).toEqual([
      { label: "CLI", providers: [cli] },
      { label: "Local", providers: [local] },
      { label: "Other", providers: [plugin] },
    ])
    expect(groupProviders([])).toEqual([])
  })
})
