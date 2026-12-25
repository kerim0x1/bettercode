// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import { getSettings, updateSettings } from "@/services/backend/coreApi"
import {
  listLmStudioModels,
  listProviderInstances,
  listProviderSettingsModels,
} from "@/services/backend/providersApi"
import { SettingsProvidersSection } from "./providers-section"
import { SettingsModelVisibilitySection } from "./model-visibility-section"
import { SettingsBetterC0deSection } from "./betterc0de-section"

const providers = [
  ["codex", "Codex", "cli"],
  ["claude", "Claude Code", "cli"],
  ["grok-cli", "Grok CLI", "cli"],
  ["antigravity", "Antigravity", "cli"],
  ["cursor", "Cursor", "cli"],
  ["openai", "OpenAI API", "api-key"],
  ["anthropic", "Claude API", "api-key"],
  ["grok", "Grok API", "api-key"],
  ["openrouter", "OpenRouter", "api-key"],
  ["lmstudio", "LM Studio", "local-server"],
].map(([id, name, authType]) => ({
  id,
  name,
  authType,
  models: [],
  defaultModels: [],
  authMethods:
    id === "codex"
      ? [{ type: authType }, { type: "api-key", label: "Alternate API key" }]
      : [{ type: authType }],
}))

vi.mock("@/lib/ui-preview", () => ({ affectUI: true }))
vi.mock("@/hooks/use-provider-status", () => ({
  useProviderStatus: () => ({ status: new Map() }),
}))
vi.mock("@/hooks/use-providers", () => ({
  useProviders: () => providers,
}))
vi.mock("@/lib/preferences-store", () => ({
  usePreferencesStore: () => ({ hiddenProviders: [], hiddenModels: [] }),
  providerActivationKeys: (id: string) => [id],
}))
vi.mock("@/components/dialogs/confirm-provider", () => ({
  useConfirm: () => vi.fn(),
}))
vi.mock("@/lib/settings-store", () => ({
  SETTINGS_UPDATED_EVENT: "settings-updated",
}))
vi.mock("@/services/backend/coreApi", () => ({
  getSettings: vi.fn(async () => ({
    providers: { openrouter: { api_key: { configured: true } } },
    provider_instances: {
      "other-name": { driver: "openrouter", displayName: "Hidden instance" },
      work: { driver: "grok_cli", displayName: "Work CLI" },
    },
  })),
  updateSettings: vi.fn(),
}))
vi.mock("@/services/backend/providersApi", () => ({
  listProviderCatalog: async () => providers,
  listProviderSettingsModels: vi.fn(async () => []),
  listLmStudioModels: vi.fn(async () => ({ data: [] })),
  listProviderInstances: vi.fn(async () => [
    { instanceId: "local", driver: "lmstudio", displayName: "Local instance" },
  ]),
  getCliStatus: async () => ({ cli: {} }),
}))
vi.mock("@/lib/chat-store", () => ({
  useActiveThread: () => ({ projectPath: "/work" }),
}))
vi.mock("@/services/backend/workspaceApi", () => ({
  listProjectAgents: async () => [],
  listProjectCommands: async () => [],
  listProjectConfigSettings: async () => [
    { key: "model", value: "openrouter/hidden" },
  ],
  listProjectFormatters: async () => [],
  listProjectInstructions: async () => [],
  listProjectLspServers: async () => [],
  listProjectMcpServers: async () => [],
  listProjectPermissions: async () => [],
  listProjectPlugins: async () => [],
  listProjectReferences: async () => [],
  listProjectTools: async () => [],
  listProjectProviders: async () => ({
    enabledProviders: ["openrouter", "codex"],
    disabledProviders: ["lmstudio"],
    defaultModel: "openrouter/hidden",
    smallModel: "codex/small",
    providers: [{ id: "openrouter", name: "OpenRouter" }],
    authAccounts: [{ serviceId: "lmstudio" }],
  }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

it("shows only CLI connections throughout Settings without changing stored connections", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const host = document.createElement("main")
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <>
          <SettingsProvidersSection />
          <SettingsModelVisibilitySection />
          <SettingsBetterC0deSection />
        </>
      )
    )
    expect(getSettings).toHaveBeenCalled()
    const accounts = host.querySelector('section[aria-label="CLI accounts"]')
    const models = host.querySelector('section[aria-label="Model visibility"]')
    const codex = accounts!.querySelector<HTMLButtonElement>(
      'article[aria-label="Codex"] button[aria-expanded]'
    )!
    await act(async () => codex.click())
    expect(codex.getAttribute("aria-expanded")).toBe("true")
    expect(host.textContent).not.toContain("Alternate API key")
    for (const { name, authType } of providers) {
      if (authType === "cli") {
        expect(accounts?.textContent).toContain(name)
        expect(models?.textContent).toContain(name)
      } else {
        expect(host.textContent).not.toContain(name)
      }
    }
    expect(host.textContent).toContain("Work CLI")
    expect(host.textContent).toContain("codex/small")
    expect(host.textContent).not.toMatch(
      /hidden instance|local instance|openrouter|lmstudio|API keys|local models|refresh API models/i
    )
    expect(listLmStudioModels).not.toHaveBeenCalled()
    expect(listProviderSettingsModels).not.toHaveBeenCalled()
    expect(updateSettings).not.toHaveBeenCalled()
  } finally {
    await act(async () => root.unmount())
  }
})

it.each([
  ["running", true],
  ["unchanged", false],
])(
  "shows the %s state of a provider update (spinner: %s)",
  async (status, spinning) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.mocked(listProviderInstances).mockResolvedValue([
      {
        instanceId: "work",
        driver: "grok_cli",
        displayName: "Work CLI",
        updateState: {
          status,
          startedAt: null,
          finishedAt: null,
          message: "Provider still appears outdated.",
          output: null,
        },
      },
    ] as never)
    const host = document.createElement("main")
    const root = createRoot(host)
    try {
      await act(async () => root.render(<SettingsProvidersSection />))
      const line = Array.from(host.querySelectorAll("p")).find((element) =>
        element.textContent?.startsWith(`Update ${status}`)
      )
      expect(line).toBeDefined()
      expect(line!.querySelector('[class*="animate-spin"]') !== null).toBe(
        spinning
      )
    } finally {
      await act(async () => root.unmount())
    }
  }
)
