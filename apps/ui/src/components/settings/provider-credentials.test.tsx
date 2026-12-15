// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getSettings, updateSettings } from "@/services/backend/coreApi"
import {
  addApiKey,
  editApiKey,
  listApiKeys,
  validateProviderKey,
} from "@/services/backend/providersApi"
import { SettingsProvidersSection } from "./providers-section"
import { SettingsCodeSearchSection } from "./code-search-section"

vi.mock("@/lib/ui-preview", () => ({ affectUI: true }))
vi.mock("@/services/backend/runtime", () => ({ isRemoteRuntime: () => false }))
vi.mock("@/hooks/use-provider-status", () => ({
  useProviderStatus: () => ({ status: new Map() }),
}))
vi.mock("@/components/dialogs/confirm-provider", () => ({
  useConfirm: () => vi.fn(),
}))
vi.mock("@/lib/settings-store", () => ({
  SETTINGS_UPDATED_EVENT: "betterc0de:settings-updated",
}))
vi.mock("@/services/backend/coreApi", () => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}))
vi.mock("@/services/backend/providersApi", () => ({
  listProviderCatalog: async () =>
    ["openrouter", "openai"].map((id) => ({
      id,
      name: id,
      defaultModels: [],
      authMethods: [{ type: "api-key", label: "API key" }],
    })),
  listProviderSettingsModels: async () => [],
  listProviderInstances: async () => [
    {
      instanceId: "claude",
      driver: "claude",
      displayName: "Inherited",
      enabled: true,
      environment: [
        variable("ANTHROPIC_API_KEY", true),
        variable("ANTHROPIC_AUTH_TOKEN", true),
      ],
      config: { binaryPath: "claude" },
    },
    {
      instanceId: "betterc0de",
      driver: "betterc0de",
      displayName: "Legacy",
      enabled: true,
      environment: [],
      config: {
        serverUrl: "https://legacy.example.test",
        binaryPath: "custom-cli",
        serverPassword: { configured: true, storage: "encrypted" },
      },
    },
  ],
  getCliStatus: async () => ({ cli: {} }),
  listLmStudioModels: async () => ({ data: [] }),
  validateProviderKey: vi.fn(),
  addApiKey: vi.fn(),
  editApiKey: vi.fn(),
  listApiKeys: vi.fn(),
}))

const stored = { configured: true, storage: "encrypted" as const }
const empty = { ...stored, configured: false }
const variable = (name: string, configured: boolean) => ({
  name,
  sensitive: true,
  value: "",
  secretState: configured ? stored : empty,
  valueRedacted: configured,
})
const instance = {
  driver: "betterc0de",
  config: { serverUrl: "https://example.test", serverPassword: stored },
  environment: [
    variable("OPENAI_API_KEY", false),
    variable("SERVICE_TOKEN", true),
  ],
}
const settings = {
  providers: {
    openrouter: { api_key: empty },
    betterc0de: {
      serverUrl: "https://legacy.example.test",
      serverPassword: stored,
    },
  },
  provider_instances: { work: instance, other: { driver: "codex" } },
}

let host: HTMLDivElement
let root: Root
function input(label: string) {
  return host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
}
function type(label: string, value: string, index = 0) {
  const field = host.querySelectorAll<HTMLInputElement>(
    `input[aria-label="${label}"]`
  )[index]
  fill(field, value)
}
function fill(field: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(field, value)
    field.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
async function click(selector: string) {
  await act(async () =>
    host.querySelector<HTMLButtonElement>(selector)!.click()
  )
}
async function open(name: string) {
  await click(`article[aria-label="${name}"] button[aria-expanded]`)
}
async function submit(label: string) {
  await act(async () => input(label).form!.requestSubmit())
}
function field(name: string) {
  const label = [...host.querySelectorAll("label")].find(
    (item) => item.querySelector("span")?.textContent === name
  )!
  return label.querySelector("input")!
}
async function changeDestination(name: string, value: string) {
  const input = field(name)
  act(() => input.focus())
  fill(input, value)
  await act(async () => input.blur())
}

describe("provider settings credentials", () => {
  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.mocked(getSettings).mockResolvedValue(settings)
    host = document.createElement("div")
    document.body.appendChild(host)
    root = createRoot(host)
    // Exercise the saved credential forms independently of the visible CLI catalog.
    await act(async () =>
      root.render(<SettingsProvidersSection cliOnly={false} />)
    )
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.resetAllMocks()
    vi.unstubAllGlobals()
  })

  it("only submits the direct key on Save, keeps a failed draft, and clears only on request", async () => {
    const label = "openrouter API key"
    await open("openrouter")
    type(label, " fixture-value ")
    act(() => {
      input(label).focus()
      input(label).blur()
    })
    expect(updateSettings).not.toHaveBeenCalled()
    vi.mocked(updateSettings)
      .mockRejectedValueOnce(new Error("fixture-value"))
      .mockResolvedValueOnce({ providers: { openrouter: { api_key: stored } } })
      .mockResolvedValueOnce(settings)
    vi.mocked(validateProviderKey).mockResolvedValue({ ok: true, valid: true })
    await submit(label)
    expect(input(label).value).toBe(" fixture-value ")
    expect(host.querySelector('[role="alert"]')?.textContent).not.toContain(
      "fixture-value"
    )
    expect(validateProviderKey).not.toHaveBeenCalled()
    await click('form button[type="submit"]')
    expect(updateSettings).toHaveBeenLastCalledWith({
      providers: { openrouter: { api_key: { set: "fixture-value" } } },
    })
    expect(input(label).value).toBe("")
    expect(host.textContent).toContain("Saved on this device")
    expect(validateProviderKey).toHaveBeenCalledTimes(1)
    expect(host.innerHTML).not.toContain("fixture-value")
    await click('form button[type="button"]')
    expect(updateSettings).toHaveBeenLastCalledWith({
      providers: { openrouter: { api_key: { clear: true } } },
    })
    expect(host.textContent).not.toContain("Saved on this device")
  })

  it("keeps the Jev key until confirmed and disables search on explicit removal", async () => {
    const initial = { jev_search_enabled: false, jev_api_key: empty }
    const saved = { ...initial, jev_api_key: stored }
    vi.mocked(getSettings).mockResolvedValue(initial)
    vi.mocked(updateSettings)
      .mockRejectedValueOnce(new Error("jev-fixture"))
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(saved)
      .mockResolvedValueOnce(initial)
    await act(async () => root.render(<SettingsCodeSearchSection />))
    const field = host.querySelector<HTMLInputElement>("#jev-api-key")!
    fill(field, "  jev-fixture  ")
    await act(async () => field.form!.requestSubmit())
    expect(field.value).toBe("  jev-fixture  ")
    expect(host.textContent).not.toContain("jev-fixture")
    await click('form button[type="submit"]')
    expect(field.value).toBe("  jev-fixture  ")
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
    await click('form button[type="submit"]')
    expect(updateSettings).toHaveBeenLastCalledWith({
      jev_api_key: { set: "jev-fixture" },
    })
    expect(field.value).toBe("")
    expect(host.textContent).toContain("Key saved and encrypted")
    expect(host.innerHTML).not.toContain("jev-fixture")
    await click('form button[type="button"]')
    expect(updateSettings).toHaveBeenCalledTimes(4)
    expect(updateSettings).toHaveBeenLastCalledWith({
      jev_api_key: { clear: true },
      jev_search_enabled: false,
    })
    expect(host.textContent).not.toContain("Key saved and encrypted")
  })

  it("does not submit on close or accept missing save confirmation", async () => {
    await open("openrouter")
    const label = "openrouter API key"
    type(label, "unsent")
    await open("openrouter")
    expect(updateSettings).not.toHaveBeenCalled()
    await open("openrouter")
    expect(input(label).value).toBe("")
    vi.mocked(updateSettings).mockResolvedValue(settings)
    type(label, "fixture")
    await submit(label)
    expect(input(label).value).toBe("fixture")
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
  })

  it("sets a previously empty redacted slot, preserving a sibling and other profiles", async () => {
    await open("work")
    const label = "Value of OPENAI_API_KEY"
    type(label, "fixture")
    expect(input(label).type).toBe("password")
    expect(updateSettings).not.toHaveBeenCalled()
    const saved = {
      ...instance,
      environment: [
        variable("OPENAI_API_KEY", true),
        variable("SERVICE_TOKEN", true),
      ],
    }
    vi.mocked(updateSettings)
      .mockResolvedValueOnce(settings)
      .mockResolvedValueOnce({ provider_instances: { work: saved } })
      .mockResolvedValueOnce(settings)
    await submit(label)
    expect(input(label).value).toBe("fixture")
    await submit(label)
    expect(updateSettings).toHaveBeenLastCalledWith({
      provider_instances: {
        work: {
          environment: [
            {
              name: "OPENAI_API_KEY",
              value: { set: "fixture" },
              sensitive: true,
            },
            variable("SERVICE_TOKEN", true),
          ],
        },
      },
    })
    expect(input(label).value).toBe("")
    expect(input(label).placeholder).toBe("Stored secret")
    expect(host.textContent).toContain("Environment saved")
    await click('button[aria-label="Clear OPENAI_API_KEY"]')
    expect(updateSettings).toHaveBeenCalledTimes(2)
    await submit(label)
    expect(updateSettings).toHaveBeenLastCalledWith({
      provider_instances: {
        work: {
          environment: [
            { name: "OPENAI_API_KEY", sensitive: true, value: { clear: true } },
            variable("SERVICE_TOKEN", true),
          ],
        },
      },
    })
  })

  it("preserves password whitespace and leaves the existing endpoint out of the patch", async () => {
    await open("work")
    expect(input("Server password").value).toBe("")
    vi.mocked(updateSettings).mockResolvedValue(settings)
    type("Server password", " fixture ")
    await submit("Server password")
    expect(updateSettings).toHaveBeenCalledWith({
      provider_instances: {
        work: {
          config: { serverPassword: { set: " fixture " } },
        },
      },
    })
    expect(input("Server password").value).toBe("")
  })

  it("restores the confirmed address and gates credential writes during a rejected destination change", async () => {
    await open("work")
    let reject!: () => void
    vi.mocked(updateSettings).mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = () => fail(new Error("destination change denied"))
        })
    )
    await changeDestination("Server URL", "https://new.example.test")
    expect(input("Server password").matches(":disabled")).toBe(true)
    expect(input("Value of OPENAI_API_KEY").matches(":disabled")).toBe(true)
    await act(async () => reject())
    expect(field("Server URL").value).toBe("https://example.test")
    expect(input("Server password").matches(":disabled")).toBe(false)
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
    expect(updateSettings).toHaveBeenCalledTimes(1)
  })

  it("restores rejected binary, home and username edits and accepts only confirmed changes", async () => {
    await open("work")
    vi.mocked(updateSettings).mockResolvedValue(settings)
    await changeDestination("Username", "unconfirmed")
    expect(field("Username").value).toBe("")
    await changeDestination("Binary", "unconfirmed")
    expect(field("Binary").value).toBe("")
    await open("work")
    await open("other")
    await changeDestination("CODEX_HOME", "/unconfirmed")
    expect(field("CODEX_HOME").value).toBe("")
    vi.mocked(updateSettings).mockResolvedValueOnce({
      provider_instances: {
        other: { driver: "codex", config: { homePath: "/confirmed" } },
      },
    })
    await changeDestination("CODEX_HOME", "/confirmed")
    expect(field("CODEX_HOME").value).toBe("/confirmed")
  })

  it("does not carry password or environment drafts to a newly confirmed server", async () => {
    const profile = (serverUrl: string) => ({
      providers: {},
      provider_instances: {
        work: {
          driver: "betterc0de",
          config: { serverUrl, serverPassword: empty },
          environment: [variable("SERVICE_TOKEN", false)],
        },
      },
    })
    vi.mocked(getSettings).mockResolvedValue(
      profile("https://old.example.test")
    )
    await act(async () => root.render(null))
    await act(async () =>
      root.render(<SettingsProvidersSection cliOnly={false} />)
    )
    await open("work")
    type("Server password", "old-password-draft")
    type("Value of SERVICE_TOKEN", "old-token-draft")
    vi.mocked(updateSettings).mockResolvedValueOnce(
      profile("https://new.example.test")
    )
    await changeDestination("Server URL", "https://new.example.test")
    expect(field("Server URL").value).toBe("https://new.example.test")
    expect(input("Server password").value).toBe("")
    expect(input("Value of SERVICE_TOKEN").value).toBe("")
    await submit("Server password")
    await submit("Value of SERVICE_TOKEN")
    expect(updateSettings).toHaveBeenCalledTimes(1)
    expect(updateSettings).toHaveBeenCalledWith({
      provider_instances: {
        work: { config: { serverUrl: "https://new.example.test" } },
      },
    })
  })

  it("requires a deliberate choice for each inherited credential before creating an explicit setup", async () => {
    await open("Inherited")
    await changeDestination("Claude home", "/profile")
    expect(updateSettings).not.toHaveBeenCalled()
    const key = "Value of ANTHROPIC_API_KEY"
    type(key, "replacement")
    await submit(key)
    expect(updateSettings).not.toHaveBeenCalled()
    expect(input(key).value).toBe("replacement")
    await click('button[aria-label="Clear ANTHROPIC_AUTH_TOKEN"]')
    vi.mocked(updateSettings).mockResolvedValueOnce({
      provider_instances: {
        claude: {
          driver: "claude",
          config: { binaryPath: "claude" },
          environment: [
            variable("ANTHROPIC_API_KEY", true),
            variable("ANTHROPIC_AUTH_TOKEN", false),
          ],
        },
      },
    })
    await submit(key)
    expect(updateSettings).toHaveBeenCalledTimes(1)
    expect(updateSettings).toHaveBeenCalledWith({
      provider_instances: {
        claude: expect.objectContaining({
          environment: [
            {
              name: "ANTHROPIC_API_KEY",
              sensitive: true,
              value: { set: "replacement" },
            },
            {
              name: "ANTHROPIC_AUTH_TOKEN",
              sensitive: true,
              value: { clear: true },
            },
          ],
        }),
      },
    })
  })

  it("clears the inherited password in the same request as the first explicit profile", async () => {
    await open("Legacy")
    const config = {
      serverUrl: "https://legacy.example.test",
      binaryPath: "custom-cli",
      serverPassword: empty,
    }
    vi.mocked(updateSettings).mockResolvedValueOnce({
      providers: { betterc0de: config },
      provider_instances: {
        betterc0de: { driver: "betterc0de", displayName: "Legacy", config },
      },
    })
    await act(async () =>
      input("Server password")
        .form!.querySelector<HTMLButtonElement>("button[type=button]")!
        .click()
    )
    expect(updateSettings).toHaveBeenCalledExactlyOnceWith({
      providers: { betterc0de: { serverPassword: { clear: true } } },
      provider_instances: {
        betterc0de: expect.objectContaining({
          config: { ...config, serverPassword: { clear: true } },
        }),
      },
    })
    expect(input("Server password").placeholder).toBe("Optional")
  })

  it("keeps the original endpoint when creating a profile from a legacy setup", async () => {
    await open("Legacy")
    const label = "Server password"
    expect(input(label).value).toBe("")
    const enabled = host.querySelector<HTMLButtonElement>(
      'article[aria-label="Legacy"] [role=switch]'
    )!
    await act(async () => enabled.click())
    expect(updateSettings).not.toHaveBeenCalled()
    vi.mocked(updateSettings).mockResolvedValueOnce({
      providers: { betterc0de: { serverPassword: empty } },
      provider_instances: {
        betterc0de: {
          ...instance,
          displayName: "Legacy",
          config: {
            ...instance.config,
            serverUrl: "https://legacy.example.test",
            binaryPath: "custom-cli",
          },
        },
      },
    })
    type(label, "replacement")
    await submit(label)
    expect(updateSettings).toHaveBeenCalledWith({
      providers: { betterc0de: { serverPassword: { clear: true } } },
      provider_instances: {
        betterc0de: expect.objectContaining({
          driver: "betterc0de",
          config: {
            serverUrl: "https://legacy.example.test",
            binaryPath: "custom-cli",
            serverPassword: { set: "replacement" },
          },
        }),
      },
    })
  })

  it("keeps a failed pool draft private, adds it once, and omits the key on a label edit", async () => {
    const pool = {
      provider: "openai" as const,
      enabled: true,
      managed: true,
      keys: [
        {
          id: "one",
          label: "Work",
          secret: stored,
          enabled: true,
          source: "settings" as const,
          status: "untested" as const,
          message: null,
          retryAt: null,
          checkedAt: null,
        },
      ],
    }
    vi.mocked(listApiKeys).mockResolvedValue({ ...pool, keys: [] })
    vi.mocked(addApiKey)
      .mockRejectedValueOnce(new Error("pool-fixture"))
      .mockResolvedValueOnce(pool)
    await open("openai")
    type("New key name", "Work")
    type("New API key", "pool-fixture")
    await submit("New API key")
    expect(input("New API key").value).toBe("pool-fixture")
    expect(host.textContent).not.toContain("pool-fixture")
    vi.mocked(listApiKeys).mockResolvedValue(pool)
    await submit("New API key")
    expect(addApiKey).toHaveBeenCalledTimes(2)
    expect(input("New API key").value).toBe("")
    const edit = [...host.querySelectorAll("button")].find(
      (item) => item.textContent === "Edit"
    )!
    act(() => edit.click())
    expect(input("Replacement API key").value).toBe("")
    vi.mocked(editApiKey).mockResolvedValue({
      ...pool,
      keys: [{ ...pool.keys[0], label: "New label" }],
    })
    type("Key name", "New label")
    await submit("Key name")
    expect(editApiKey).toHaveBeenCalledWith("openai", "one", {
      label: "New label",
    })
    expect(input("Replacement API key")).toBeNull()
  })

  it("ignores duplicate submits and a stale validation after clearing", async () => {
    const label = "openrouter API key"
    await open("openrouter")
    let finish!: () => void
    vi.mocked(updateSettings)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () =>
              resolve({ providers: { openrouter: { api_key: stored } } })
          })
      )
      .mockResolvedValueOnce(settings)
    let verified!: () => void
    vi.mocked(validateProviderKey).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          verified = () => resolve({ ok: true, valid: true })
        })
    )
    type(label, "pending")
    await act(async () => {
      input(label).form!.requestSubmit()
      input(label).form!.requestSubmit()
    })
    expect(updateSettings).toHaveBeenCalledTimes(1)
    expect(input(label).disabled).toBe(true)
    await act(async () => finish())
    await click('form button[type="button"]')
    await act(async () => verified())
    expect(host.querySelector('[aria-label="Key verified"]')).toBeNull()
    expect(host.querySelector('[aria-label="No key"]')).not.toBeNull()
  })

  it("stages newly named tokens locally, rejects duplicate names, and never saves on blur", async () => {
    await open("other")
    const add = [...host.querySelectorAll("button")].find(
      (item) => item.textContent === "Add variable"
    )!
    act(() => add.click())
    type("Variable name", "MY_API_TOKEN")
    const token = "Value of MY_API_TOKEN"
    expect(input(token).type).toBe("password")
    type(token, "new-value")
    act(() => {
      input(token).focus()
      input(token).blur()
      add.click()
    })
    type("Variable name", "MY_API_TOKEN", 1)
    expect(
      host.querySelector<HTMLButtonElement>('form button[type="submit"]')!
        .disabled
    ).toBe(true)
    await submit(token)
    expect(updateSettings).not.toHaveBeenCalled()
    act(() =>
      host
        .querySelectorAll<HTMLButtonElement>(
          'button[aria-label="Remove MY_API_TOKEN"]'
        )[1]
        .click()
    )
    vi.mocked(updateSettings).mockResolvedValueOnce({
      provider_instances: {
        other: {
          driver: "codex",
          environment: [variable("MY_API_TOKEN", true)],
        },
      },
    })
    await submit(token)
    expect(updateSettings).toHaveBeenCalledWith({
      provider_instances: {
        other: {
          environment: [
            {
              name: "MY_API_TOKEN",
              value: { set: "new-value" },
              sensitive: true,
            },
          ],
        },
      },
    })
  })
})
