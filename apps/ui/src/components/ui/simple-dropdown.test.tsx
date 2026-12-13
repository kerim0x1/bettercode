// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import {
  SimpleDropdown,
  SimpleDropdownItem,
  SimpleDropdownSub,
  SimpleDropdownSubItem,
} from "./simple-dropdown"

vi.mock("@/lib/ui-preview", () => ({ affectUI: true }))

it("enters portaled menu rows, skips disabled rows and restores focus one level at a time", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  )
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const press = (key: string) =>
    act(() => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
      )
    })
  try {
    act(() =>
      root.render(
        <SimpleDropdown trigger={<button type="button">Add</button>}>
          <SimpleDropdownItem>Open</SimpleDropdownItem>
          <SimpleDropdownItem disabled>Unavailable</SimpleDropdownItem>
          <SimpleDropdownSub trigger="More">
            <SimpleDropdownSubItem>Browse</SimpleDropdownSubItem>
          </SimpleDropdownSub>
        </SimpleDropdown>
      )
    )
    const trigger = host.querySelector("button")!
    act(() => trigger.click())
    expect(document.activeElement?.textContent).toBe("Open")
    press("ArrowDown")
    expect(document.activeElement?.textContent).toBe("More")
    press("ArrowRight")
    expect(document.activeElement?.textContent).toBe("Browse")
    press("Escape")
    expect(document.activeElement?.textContent).toBe("More")
    press("Escape")
    expect(document.activeElement).toBe(trigger)
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
