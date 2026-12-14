// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/dialogs/confirm-provider"
import { usePreferencesStore } from "@/lib/preferences-store"
import { applyModelCycleCommand } from "@/lib/chat-commands/model-actions"
import { useComposerCompare } from "./composer-compare"
import { FastModeButton } from "./composer-model-panel"

const opus = {
  id: "claude-opus-5-5",
  name: "Opus 5.5",
  tier: "Flagship",
  context: "1M",
}
const sonnet = { ...opus, id: "claude-sonnet-5", name: "Sonnet 5" }
const claude = {
  id: "work",
  providerKind: "claude",
  name: "Work",
  logo: "",
  models: [opus, sonnet],
}
const codex = {
  id: "codex",
  name: "Codex",
  logo: "",
  models: [{ ...opus, id: "astra", name: "Astra" }],
}

describe("Claude model changes", () => {
  let root: Root
  let host: HTMLDivElement
  const prefs = usePreferencesStore.getState()
  const change = vi.fn()
  const speed = vi.fn()
  const dialog = () => document.querySelector('[role="alertdialog"]')
  const click = async (label: string) => {
    const target = Array.from(document.querySelectorAll("button")).find(
      (button) =>
        (button.getAttribute("aria-label") ?? button.textContent) === label
    )
    expect(target).toBeTruthy()
    await act(async () => target!.click())
  }

  function Menu({ fast = false }: { fast?: boolean }) {
    const picker = useComposerCompare({
      providers: [codex, claude],
      selectedProviderId: codex.id,
      selectedModel: "astra",
      threadId: null,
      thinkingMode: null,
      contextWindow: "1m",
      fastMode: false,
      setSelectedProviderId: change,
      setSelectedModel: change,
      setContextWindow: change,
      setThinkingMode: change,
    })
    return (
      <>
        <FastModeButton
          threadId={null}
          currentProvider={claude}
          selectedModel={opus.id}
          fastMode={fast}
          setFastMode={speed}
        />
        {claude.models.map((model) => (
          <button
            key={model.id}
            onClick={(event) =>
              picker.handleModelClick(event, claude, model.id)
            }
          >
            {model.name}
          </button>
        ))}
      </>
    )
  }

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.clearAllMocks()
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
    await act(async () =>
      root.render(
        <ConfirmProvider>
          <Menu />
        </ConfirmProvider>
      )
    )
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    usePreferencesStore.setState(prefs, true)
    vi.unstubAllGlobals()
  })

  it("shows the speed change and dismisses the preview without enabling Fast", async () => {
    await click("Fast mode")
    const preview = dialog()?.querySelector("[data-model-route]")
    expect(preview?.textContent).toContain("Opus 5.5")
    expect(preview?.textContent).toMatch(/Standard.*Fast/)
    await click("Close")
    expect(dialog()).toBeNull()
    expect(speed).not.toHaveBeenCalled()
  })

  it("only enables Fast after explicit confirmation and disables it immediately", async () => {
    await click("Fast mode")
    expect(dialog()?.textContent).toContain("API or usage credits")
    expect(document.activeElement?.textContent).toBe("Cancel")
    expect(speed).not.toHaveBeenCalled()
    await click("Cancel")
    expect(speed).not.toHaveBeenCalled()
    await click("Fast mode")
    await click("Enable Fast mode")
    expect(speed).toHaveBeenCalledExactlyOnceWith(true)
    await act(async () =>
      root.render(
        <ConfirmProvider>
          <Menu fast />
        </ConfirmProvider>
      )
    )
    await click("Fast mode")
    expect(dialog()).toBeNull()
    expect(speed).toHaveBeenLastCalledWith(false)
  })

  it("leaves all settings untouched on cancellation and checks the target provider's saved speed", async () => {
    usePreferencesStore.setState({
      modelSelectionByProvider: { work: { fastMode: true } },
    })
    await click("Opus 5.5")
    expect(dialog()?.textContent).toContain("Switch model?")
    expect(dialog()?.textContent).toMatch(/Codex.*Astra.*Work.*Opus 5.5/)
    expect(dialog()?.textContent).toContain("Fast mode will be on")
    expect(change).not.toHaveBeenCalled()
    await click("Cancel")
    expect(change).not.toHaveBeenCalled()
    await click("Sonnet 5")
    expect(dialog()?.textContent).toContain("Fast mode will be off")
    expect(dialog()?.textContent).not.toContain("API or usage credits")
    await click("Switch model")
    expect(change).toHaveBeenCalledWith(sonnet.id, claude.id)
    expect(change).toHaveBeenCalledTimes(4)
  })

  it("does not partially apply a cancelled favorite or model cycle", async () => {
    const result = await applyModelCycleCommand({
      items: [
        {
          providerId: claude.id,
          providerName: claude.name,
          modelId: opus.id,
          modelName: opus.name,
        },
      ],
      direction: 1,
      source: "favorite",
      selectedProviderId: codex.id,
      selectedModel: "astra",
      setSelectedProviderId: change,
      setSelectedModel: change,
      confirmModelSwitch: async () => false,
    })
    expect(result).toBe("")
    expect(change).not.toHaveBeenCalled()
  })
})
