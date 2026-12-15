// @vitest-environment jsdom
import { act, useLayoutEffect } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ComposerModelPanel } from "@/components/chat/composer-model-panel"
import { useModelMenu } from "@/components/chat/use-model-menu"
import { resolveProviderModelSelection } from "@/lib/provider-model-selection"
import type { UiProvider } from "@/lib/provider-types"
import { SETTINGS_UPDATED_EVENT } from "@/lib/settings-store"
import { getSettings } from "@/services/backend/coreApi"
import { listLmStudioModels } from "@/services/backend/providersApi"
import { useProviders } from "./use-providers"
import { useProvidersWithLmStudio } from "./use-providers-with-lm-studio"

vi.mock("@/lib/ui-preview", () => ({ affectUI: true, demoAvailable: false }))
vi.mock("@/components/dialogs/confirm-provider", () => ({
  useConfirm: () => vi.fn(),
}))
vi.mock("@/lib/settings-store", () => ({
  SETTINGS_UPDATED_EVENT: "betterc0de:settings-updated",
}))
vi.mock("./use-providers", () => ({ useProviders: vi.fn() }))
vi.mock("@/services/backend/coreApi", () => ({ getSettings: vi.fn() }))
vi.mock("@/services/backend/providersApi", () => ({
  listLmStudioModels: vi.fn(),
  listOpenRouterModels: async () => ({ data: [] }),
}))

const model = { id: "astra", name: "Astra", tier: "Runtime", context: "1M" }
const codex = { id: "codex", name: "Codex", logo: "", models: [model] }
const local = {
  id: "lmstudio",
  name: "LM Studio",
  logo: "",
  configured: true,
  models: [],
}
const router = {
  id: "openrouter",
  providerKind: "openrouter",
  name: "OpenRouter",
  logo: "",
  configured: true,
  models: [],
  setupHint: "Add an OpenRouter API key.",
}
const family = { ...router, id: "or-qwen", name: "Qwen", models: [model] }
const settings = {
  providers: { openrouter: { custom_models: ["vendor/sample"] } },
}

const choose = vi.fn()
let catalog: UiProvider[]
const entry = (id: string) => catalog.find((provider) => provider.id === id)

function Picker({ current = "codex" }: { current?: string }) {
  const providers = useProvidersWithLmStudio(true)
  useLayoutEffect(() => {
    catalog = providers
  }, [providers])
  const menu = useModelMenu({
    providers,
    favoriteEntries: providers.map((provider) => ({
      key: provider.id,
      provider,
      model,
    })),
  })
  const { provider, modelId } = resolveProviderModelSelection({
    providers,
    selectedProviderId: current,
    selectedModel: "saved-model",
  })
  return (
    <>
      <span
        data-favorites={menu.favoriteEntries.map(({ key }) => key).join(",")}
      />
      <output>
        {provider?.id}:{modelId}
      </output>
      <ComposerModelPanel
        threadId={null}
        providers={providers}
        isFavorite={() => false}
        currentProvider={providers.find((provider) => provider.id === current)}
        selectedModel={model.id}
        currentModelName={model.name}
        thinkingMode={null}
        fastMode={false}
        setFastMode={vi.fn()}
        isLmStudio={current === "lmstudio"}
        compare={{
          threadId: null,
          available: false,
          active: false,
          models: [],
          progress: null,
          extraCount: 0,
          isRowSelected: () => false,
          handleModelClick: (_, provider, modelId) => choose(provider, modelId),
          handleModelKeyDown: vi.fn(),
          setThinking: vi.fn(),
          clear: vi.fn(),
        }}
      />
    </>
  )
}

describe("model picker setup for dynamic catalogs", () => {
  let host: HTMLDivElement
  let root: Root
  const rail = () =>
    [...host.querySelectorAll<HTMLElement>("[data-provider-id]")].map(
      (row) => row.dataset.providerId
    )
  const click = async (selector: string) => {
    await act(async () =>
      host.querySelector<HTMLButtonElement>(selector)!.click()
    )
  }
  async function render(providers: UiProvider[], current?: string) {
    vi.mocked(useProviders).mockReturnValue([codex, ...providers])
    await act(async () => root.render(<Picker current={current} />))
    // jsdom has no layout or scrolling.
    host.querySelector<HTMLElement>(
      '[role="group"][aria-label$=" models"]'
    )!.scrollTo = vi.fn()
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal("CSS", { escape: (value: string) => value })
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
    vi.mocked(listLmStudioModels).mockResolvedValue({ error: "not_running" })
    vi.mocked(getSettings).mockResolvedValue({ providers: {} })
    host = document.createElement("div")
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.restoreAllMocks()
    vi.resetAllMocks()
    vi.unstubAllGlobals()
  })

  it.each(["lmstudio", "openrouter"])(
    "keeps a saved %s choice during discovery without listing it as ready",
    async (current) => {
      vi.mocked(getSettings).mockReturnValue(new Promise(() => {}))
      vi.mocked(listLmStudioModels).mockReturnValue(new Promise(() => {}))
      await render([local, router], current)
      expect(host.querySelector("output")?.textContent).toBe(
        current + ":saved-model"
      )
      expect(rail()).toEqual(["codex"])
      expect(host.querySelector('[data-model-key="codex::astra"]')).toBeTruthy()
      expect(host.textContent).not.toContain("Not set up")
    }
  )

  it("keeps failed lookups out of the ready list and ignores an older settings response", async () => {
    vi.mocked(getSettings).mockRejectedValueOnce(new Error("offline"))
    vi.mocked(listLmStudioModels).mockRejectedValueOnce(new Error("offline"))
    await render([local, router])
    expect(rail()).toEqual(["codex"])
    let finish!: (value: typeof settings) => void
    vi.mocked(getSettings).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    await act(async () => {
      window.dispatchEvent(new Event(SETTINGS_UPDATED_EVENT))
      window.dispatchEvent(new Event(SETTINGS_UPDATED_EVENT))
    })
    await act(async () => {
      finish(settings)
    })
    expect(rail()).toEqual(["codex"])
    expect(entry("openrouter")?.models).toEqual([])
  })

  it("only lists CLI setup entries even when local and API setup hints exist", async () => {
    await render([
      router,
      local,
      family,
      { ...codex, id: "cursor", name: "Cursor", configured: false },
    ])
    expect(rail()).toEqual(["codex"])
    await click('button[aria-expanded="false"]')
    expect(rail()).toEqual(["codex", "cursor"])
    expect(entry("lmstudio")?.setupHint).toContain("Start the local server")
    expect(entry("openrouter")?.setupHint).toContain("Custom Models")
  })

  it("excludes hidden providers from favorites, keyboard selection and search", async () => {
    vi.mocked(getSettings).mockResolvedValue(settings)
    await render([router, local, family])
    expect(
      host.querySelector<HTMLElement>("[data-favorites]")?.dataset.favorites
    ).toBe("codex")
    const input = host.querySelector("input")!
    async function search(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )!.set!.call(input, value)
        input.dispatchEvent(new Event("input", { bubbles: true }))
      })
      await act(async () => {
        input.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
        )
      })
    }
    await search("vendor/sample")
    expect(host.querySelector("[data-model-key]")).toBeNull()
    expect(choose).not.toHaveBeenCalled()
    await search("Astra")
    expect(choose).toHaveBeenCalledWith(codex, "astra")
  })

  it("keeps a keyless router locked even with saved model IDs and an old selection", async () => {
    vi.mocked(getSettings).mockResolvedValue(settings)
    await render([{ ...router, configured: false }], "openrouter")
    expect(entry("openrouter")?.setupHint).toContain(
      "Add an OpenRouter API key"
    )
    expect(rail()).toEqual(["codex"])
    expect(host.textContent).not.toContain("OpenRouter")
  })

  it("follows settings changes, preserving keyed families unless the router itself is disabled", async () => {
    vi.mocked(getSettings).mockResolvedValue(settings)
    await render([router, family])
    expect(rail()).toEqual(["codex"])
    expect(entry("openrouter")?.models.map((m) => m.id)).toEqual([
      "vendor/sample",
    ])
    expect(entry("or-qwen")?.models).toEqual([model])
    vi.mocked(getSettings).mockResolvedValue({
      providers: {
        openrouter: { enabled: false, custom_models: ["vendor/sample"] },
      },
    })
    await act(async () => {
      window.dispatchEvent(new Event(SETTINGS_UPDATED_EVENT))
    })
    expect(rail()).toEqual(["codex"])
    expect(entry("openrouter")?.setupHint).toContain("disabled")
    expect(entry("or-qwen")?.models).toEqual([])
    vi.mocked(getSettings).mockResolvedValue(settings)
    await act(async () => {
      window.dispatchEvent(new Event(SETTINGS_UPDATED_EVENT))
    })
    expect(rail()).toEqual(["codex"])
    expect(entry("openrouter")?.models.map((m) => m.id)).toEqual([
      "vendor/sample",
    ])
    expect(entry("or-qwen")?.models).toEqual([model])
  })

  it("offers a local model only while the server is serving it", async () => {
    vi.mocked(listLmStudioModels).mockResolvedValueOnce({ data: [] })
    await render([local])
    expect(rail()).toEqual(["codex"])
    expect(entry("lmstudio")?.setupHint).toContain("Load a model")
    vi.mocked(listLmStudioModels).mockResolvedValueOnce({
      data: [{ id: "local/test" }],
    })
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(entry("lmstudio")?.models.map((m) => m.id)).toEqual(["local/test"])
    expect(rail()).toEqual(["codex"])
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(entry("lmstudio")?.models).toEqual([])
    expect(entry("lmstudio")?.setupHint).toContain("Start the local server")
  })
})
