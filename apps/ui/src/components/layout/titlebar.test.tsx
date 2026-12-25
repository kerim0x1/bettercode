// @vitest-environment jsdom
import { act, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useAppUiStore } from "@/lib/app-ui-store"
import { useChatStore } from "@/lib/chat-store"
import { toast } from "@/lib/toast"
import { Titlebar } from "./titlebar"

const uiState = useAppUiStore.getState()
const chatState = useChatStore.getState()
const openExternal = vi.fn()
let host: HTMLElement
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
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
  act(() =>
    root.render(
      <TooltipProvider>
        <Titlebar
          {...({
            appMode: "agent",
            chatUiStyle: "simple",
            electronApi: {
              windowMinimize: vi.fn(),
              openExternal,
              getAppInfo: async () => ({ appVersion: "1.2.3" }),
            },
          } as unknown as ComponentProps<typeof Titlebar>)}
        />
      </TooltipProvider>
    )
  )
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useAppUiStore.setState(uiState, true)
  useChatStore.setState(chatState, true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function choose(menu: string, item: string) {
  const trigger = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === menu
  )!
  await act(async () => {
    trigger.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, button: 0 })
    )
    trigger.click()
  })
  const entry = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"], button'),
  ].find((element) => element.textContent?.startsWith(item))!
  await act(async () => entry.click())
}

it("asks for the project of a new chat like Ctrl+N does", async () => {
  const createThread = vi.fn()
  useChatStore.setState({ createThread })
  await choose("File", "New Chat")
  expect(useAppUiStore.getState().newThreadModalOpen).toBe(true)
  expect(createThread).not.toHaveBeenCalled()
})

it("reports issues where the project keeps them", async () => {
  await choose("Help", "Report Issue")
  expect(openExternal).toHaveBeenCalledWith(
    "https://github.com/kerim0x1/bettercode/issues"
  )
})

it("tells the version", async () => {
  const info = vi.spyOn(toast, "info")
  await choose("Help", "About BetterC0de")
  expect(info).toHaveBeenCalledWith("BetterC0de 1.2.3")
})
