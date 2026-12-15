// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { builtinProviders } from "@/lib/builtin-providers"
import { ConfirmProvider } from "@/components/dialogs/confirm-provider"
import { withDemoModels } from "./demo-providers"
import Integrations from "./integrations"
import { useStudio } from "./studio-store"

describe("browser integrations", () => {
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
    useStudio.setState({ provider: "codex" })
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
    act(() =>
      root.render(
        <ConfirmProvider>
          <Integrations inline providers={withDemoModels(builtinProviders)} />
        </ConfirmProvider>
      )
    )
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStudio.setState(useStudio.getInitialState(), true)
    vi.unstubAllGlobals()
  })

  const rows = () =>
    [...host.querySelectorAll<HTMLElement>(".int-item .app-badge")].map(
      (el) => el.dataset.name
    )
  function click(name: string) {
    const option = [...document.querySelectorAll("button")].find(
      (button) =>
        (button.getAttribute("aria-label") ?? button.textContent?.trim()) ===
        name
    )
    expect(option, name).toBeDefined()
    act(() => option!.click())
  }

  it("shows each app once and moves the active provider's connections first", () => {
    expect(host.querySelector(".int-category h2")?.textContent).toContain(
      "Codex apps"
    )
    expect(rows().slice(0, 2)).toEqual(["GitHub", "Linear"])
    expect(new Set(rows()).size).toBe(rows().length)
    click("Available")
    expect(rows()).not.toContain("GitHub")
    click("Connected")
    expect(rows()).toEqual(["GitHub", "Linear"])
    click("Claude")
    click("Connected")
    expect(rows()).toEqual(["Slack"])
    click("AGY · Gemini")
    click("Connected")
    expect(rows()).toEqual(["Google Drive", "Gmail"])
  })

  it("isolates similarly named servers and app toggles, including disabled servers", () => {
    act(() => {
      useStudio.setState({
        detected: {
          codex: [
            { name: "GitHub", source: "Local config", disabled: true },
            { name: "Gmail", source: "Local config" },
          ],
        },
      })
    })
    click("Connected")
    expect(rows()).toEqual(["GitHub", "Linear"])
    expect(host.querySelector('input[type="file"]')).toBeNull()
    click("Manage GitHub")
    expect(document.querySelector(".int-detail")?.textContent).not.toMatch(
      /MCP|server|settings/i
    )
    click("Disconnect demo")
    expect(rows()).toEqual(["Linear"])
    click("Servers")
    expect(host.querySelector('input[type="file"]')).not.toBeNull()
    expect(rows()).toEqual(["GitHub", "Gmail"])
    click("Connect Gmail")
    click("Connect demo")
    expect(
      host.querySelector('[data-connected="true"] strong')?.textContent
    ).toBe("Gmail")
    click("Connected")
    expect(rows()).toEqual(["Linear"])
    click("Servers")
    click("Clear file")
    expect(rows()).toEqual([])
  })
})
