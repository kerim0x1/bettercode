// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ComposerModelPanel } from "@/components/chat/composer-model-panel"
import { resolveProviderModelSelection } from "@/lib/provider-model-selection"
import type { UiProvider } from "@/lib/provider-types"
import { SETTINGS_UPDATED_EVENT } from "@/lib/settings-store"
import { getSettings } from "@/services/backend/coreApi"
import { listLmStudioModels } from "@/services/backend/providersApi"
import { useProviders } from "./use-providers"
import { useProvidersWithLmStudio } from "./use-providers-with-lm-studio"

vi.mock("@/lib/ui-preview", () => ({ affectUI: true, demoAvailable: false }))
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

function Picker({ current = "codex" }: { current?: string }) {
  const providers = useProvidersWithLmStudio(true)
  const { provider, modelId } = resolveProviderModelSelection({
    providers,
    selectedProviderId: current,
    selectedModel: "saved-model",
  })
  return (
    <>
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
        onSelectModel={vi.fn()}
        compare={{
          threadId: null,
          available: false,
          active: false,
          models: [],
          progress: null,
          extraCount: 0,
          isRowSelected: () => false,
          handleModelClick: () => false,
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
      expect(
        host.querySelectorAll('[data-provider-id][aria-label$="not set up"]')
      ).toHaveLength(2)
      expect(host.querySelector("[data-model-key]")).toBeNull()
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
  })

  it("folds an offline server and a keyed router with no custom model under Not set up", async () => {
    await render([router, local, family])
    expect(rail()).toEqual(["codex", "or-qwen"])
    await click('button[aria-expanded="false"]')
    await click('[data-provider-id="lmstudio"]')
    expect(host.textContent).toContain("Start the local server")
    await click('[data-provider-id="openrouter"]')
    expect(host.textContent).toContain("Custom Models")
  })

  it("keeps a keyless router locked even with saved model IDs and an old selection", async () => {
    vi.mocked(getSettings).mockResolvedValue(settings)
    await render([{ ...router, configured: false }], "openrouter")
    expect(host.textContent).toContain("Add an OpenRouter API key")
    expect(host.querySelector("[data-model-key]")).toBeNull()
  })

  it("follows settings changes, preserving keyed families unless the router itself is disabled", async () => {
    vi.mocked(getSettings).mockResolvedValue(settings)
    await render([router, family])
    expect(rail()).toEqual(["codex", "openrouter", "or-qwen"])
    await click('[data-provider-id="openrouter"]')
    expect(
      host.querySelector('[data-model-key="openrouter::vendor/sample"]')
    ).toBeTruthy()
    vi.mocked(getSettings).mockResolvedValue({
      providers: {
        openrouter: { enabled: false, custom_models: ["vendor/sample"] },
      },
    })
    await act(async () => {
      window.dispatchEvent(new Event(SETTINGS_UPDATED_EVENT))
    })
    expect(rail()).toEqual(["codex"])
    expect(host.textContent).toContain("disabled")
    vi.mocked(getSettings).mockResolvedValue(settings)
    await act(async () => {
      window.dispatchEvent(new Event(SETTINGS_UPDATED_EVENT))
    })
    expect(rail()).toEqual(["codex", "openrouter", "or-qwen"])
  })

  it("offers a local model only while the server is serving it", async () => {
    vi.mocked(listLmStudioModels).mockResolvedValueOnce({ data: [] })
    await render([local])
    expect(rail()).toEqual(["codex"])
    await click('button[aria-expanded="false"]')
    await click('[data-provider-id="lmstudio"]')
    expect(host.textContent).toContain("Load a model")
    vi.mocked(listLmStudioModels).mockResolvedValueOnce({
      data: [{ id: "local/test" }],
    })
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(
      host.querySelector('[data-model-key="lmstudio::local/test"]')
    ).toBeTruthy()
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(host.querySelector("[data-model-key]")).toBeNull()
    expect(host.textContent).toContain("Start the local server")
  })
})
