// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/dialogs/confirm-provider"
import { TooltipProvider } from "@/components/ui/tooltip"
import { applyPermissionModeLive } from "@/lib/permission-mode-live"
import { ChatComposer } from "./chat-composer"
import type { ChatComposerProps } from "./chat-composer-types"
import { PERMISSION_LEVELS } from "./composer-mode-tables"

vi.mock("@/lib/permission-mode-live", () => ({
  applyPermissionModeLive: vi.fn(),
}))

const provider = {
  id: "test",
  providerKind: "codex",
  name: "Test provider",
  logo: "",
  models: [],
}
const choose = vi.fn()
let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  host = document.createElement("div")
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

async function open(
  minimalChat: boolean,
  permissionLevel: ChatComposerProps["permissionLevel"] = "ask-on-edit"
) {
  const props = {
    minimalChat,
    currentProvider: provider,
    selectedProvider: provider,
    selectedProviderId: provider.id,
    selectedModel: "gpt-6",
    currentModelName: "GPT-6",
    providers: [provider],
    favoriteEntries: [],
    thinkingMode: "High",
    chatMode: "agent",
    permissionLevel,
    setPermissionLevel: choose,
    deepgram: { isRecording: false },
  } as unknown as ChatComposerProps
  await act(async () =>
    root.render(
      <ConfirmProvider>
        <TooltipProvider>
          <ChatComposer {...props} />
        </TooltipProvider>
      </ConfirmProvider>
    )
  )
  const trigger = host.querySelector<HTMLElement>("[data-approval-trigger]")!
  await act(async () => {
    trigger.focus()
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      })
    )
  })
  return trigger
}

function options() {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')
  )
}

describe.each([true, false])("approval picker (minimal=%s)", (minimal) => {
  it("explains all five levels and keeps the selected preset checked", async () => {
    const trigger = await open(minimal)
    expect(trigger.getAttribute("aria-label")).toBe("Request approval")
    expect(options().map((row) => row.dataset.approvalOption)).toEqual([
      "ask-on-edit",
      "default",
      "bypass",
    ])
    expect(options()[0].getAttribute("aria-checked")).toBe("true")
    expect(options()[1].textContent).toContain("provider decide")
    const learn = document.querySelector<HTMLElement>(
      '[data-approval-heading] [role="menuitem"]'
    )!
    await act(async () => learn.click())
    expect(learn.getAttribute("aria-expanded")).toBe("true")
    expect(options().map((row) => row.dataset.approvalOption)).toEqual(
      PERMISSION_LEVELS.map((row) => row.id)
    )
    expect(choose).not.toHaveBeenCalled()
    await act(async () => options()[2].click())
    expect(choose).toHaveBeenCalledExactlyOnceWith("default")
    expect(applyPermissionModeLive).toHaveBeenCalledExactlyOnceWith(
      "default",
      provider,
      null
    )
  })

  it("keeps the existing full-access confirmation and does nothing on cancel", async () => {
    await open(minimal, "read-only")
    expect(
      options().find((row) => row.getAttribute("aria-checked") === "true")
        ?.dataset.approvalOption
    ).toBe("read-only")
    await act(async () => options().at(-1)!.click())
    const alert = document.querySelector('[role="alertdialog"]')!
    expect(alert.textContent).toContain("Enable Bypass mode?")
    const cancel = alert.querySelector<HTMLButtonElement>(
      '[data-slot="alert-dialog-cancel"]'
    )!
    expect(document.activeElement).toBe(cancel)
    await act(async () => cancel.click())
    expect(choose).not.toHaveBeenCalled()
    expect(applyPermissionModeLive).not.toHaveBeenCalled()
  })
})
