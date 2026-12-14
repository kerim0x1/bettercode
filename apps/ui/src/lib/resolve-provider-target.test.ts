import { beforeEach, describe, expect, it, vi } from "vitest"
import { getSettings } from "@/services/backend/coreApi"
import { resolveProviderTarget } from "./resolve-provider-target"

vi.mock("@/services/backend/coreApi", () => ({ getSettings: vi.fn() }))

const stored = { configured: true, storage: "encrypted" }
const missing = { ...stored, configured: false }
const direct = { id: "anthropic-api", providerKind: "anthropic" }
const model = "anthropic/model"

describe("provider target selection with redacted credentials", () => {
  beforeEach(() => vi.mocked(getSettings).mockReset())

  it("uses a saved enabled backup for a direct provider after restart", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      providers: {
        anthropic: {
          api_key: missing,
          api_keys: [
            { enabled: false, api_key: stored },
            { enabled: true, api_key: stored },
          ],
        },
        openrouter: { api_key: stored },
      },
    })
    expect(await resolveProviderTarget(direct, model)).toMatchObject({
      providerKind: "anthropic",
    })
  })

  it.each([
    { api_key: missing },
    { api_key: stored, api_keys: [] },
    { api_key: stored, api_keys: [{ enabled: false, api_key: stored }] },
    { api_keys: [{ enabled: true, api_key: missing }] },
  ])(
    "falls back only with a configured router and no direct key",
    async (anthropic) => {
      vi.mocked(getSettings).mockResolvedValue({
        providers: { anthropic, openrouter: { api_key: stored } },
      })
      expect(await resolveProviderTarget(direct, model)).toMatchObject({
        providerKind: "openrouter",
      })
    }
  )

  it.each([{ api_key: missing }, { enabled: false, api_key: stored }])(
    "doesn't treat empty metadata or a disabled router as a credential",
    async (openrouter) => {
      vi.mocked(getSettings).mockResolvedValue({ providers: { openrouter } })
      expect(await resolveProviderTarget(direct, model)).toMatchObject({
        providerKind: "anthropic",
      })
    }
  )

  it("keeps explicitly selected transports, working accounts, CLI profiles and non-routed models", async () => {
    for (const provider of [
      { ...direct, configured: true },
      { ...direct, providerInstanceId: "work" },
      { id: "codex" },
      { id: "cursor" },
      { id: "openai", openaiTransport: "api" as const },
    ]) {
      const result = await resolveProviderTarget(provider, model)
      expect(result.providerKind).not.toBe("openrouter")
    }
    await resolveProviderTarget(direct, "model")
    expect(getSettings).not.toHaveBeenCalled()
  })
})
