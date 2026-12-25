import { describe, expect, it } from "vitest"
import { asHubProviderKind } from "./dispatch"

describe("asHubProviderKind", () => {
  it("accepts the kinds the hub serves", () => {
    expect(asHubProviderKind("codex")).toBe("codex")
    expect(asHubProviderKind("claude")).toBe("claude")
    expect(asHubProviderKind("cursor")).toBe("cursor")
    expect(asHubProviderKind("grok_cli")).toBe("grok_cli")
  })

  it("folds the settings driver of an extra instance onto its kind", () => {
    expect(asHubProviderKind("grok-cli")).toBe("grok_cli")
    expect(asHubProviderKind("Grok-CLI")).toBe("grok_cli")
  })

  it("leaves API providers and unknown kinds to the caller", () => {
    expect(asHubProviderKind("grok")).toBeNull()
    expect(asHubProviderKind("anthropic")).toBeNull()
    expect(asHubProviderKind("anthropic_cli")).toBeNull()
    expect(asHubProviderKind("openai-api")).toBeNull()
    expect(asHubProviderKind("not-a-provider")).toBeNull()
  })
})
