// @vitest-environment jsdom
import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SlashCommandMenu } from "./slash-commands"
import { useCanvasAgentBridge } from "@/lib/canvas-agent-bridge"
import { detectSlashCommandTrigger } from "@/lib/slash-command-query"

vi.mock("@/services/backend/workspaceApi", () => ({
  listProjectCommands: vi.fn(),
  listProjectSkills: vi.fn(),
  listProjectConfigSettings: vi.fn(),
}))

const provider = {
  id: "local",
  name: "Local",
  logo: "",
  models: [],
  slashCommands: [{ name: "fixture-add" }, { name: "fixture-build" }],
  skills: [{ name: "fixture-check", path: "SKILL.md", enabled: true }],
}

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  )
  host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  useCanvasAgentBridge.setState(null, true)
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function openMenu(selectedProvider = provider) {
  const select = vi.fn()
  const submit = vi.fn()
  const insert = vi.fn()
  const editorKeys = vi.fn()
  function Pane() {
    const [visible, setVisible] = useState(true)
    const [query, setQuery] = useState("fixture-")
    return (
      <div data-composer-thread="active">
        <SlashCommandMenu
          query={query}
          visible={visible}
          selectedProvider={selectedProvider}
          setInputText={insert}
          onSelect={(command, text) => {
            select(command, text)
            setVisible(false)
          }}
          onClose={() => setVisible(false)}
        />
        <form
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <textarea
            name="message"
            defaultValue="/fixture-"
            onInput={(event) => setQuery(event.currentTarget.value.slice(1))}
            onKeyDown={(event) => {
              editorKeys(event.key)
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                !event.shiftKey
              )
                event.currentTarget.form?.requestSubmit()
            }}
          />
          <button type="button">Add</button>
        </form>
      </div>
    )
  }
  act(() =>
    root.render(
      <>
        <div data-composer-thread="other">
          <form>
            <textarea name="message" />
          </form>
        </div>
        <Pane />
      </>
    )
  )
  const [other, input] = host.querySelectorAll("textarea")
  input.focus()
  return { input, other, select, insert, submit, editorKeys }
}

function key(
  target: HTMLElement,
  key: string,
  options: KeyboardEventInit = {}
) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...options,
  })
  act(() => {
    target.dispatchEvent(event)
  })
  return event.defaultPrevented
}

function activeCommand() {
  return host.querySelector<HTMLElement>(
    '[data-command-id][aria-current="true"]'
  )?.dataset.commandId
}

function filter(label: string) {
  return [
    ...host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
  ].find((button) => button.textContent === label)!
}

describe("slash menu in the composer", () => {
  it("offers /canvas only while the board is mounted and leaves the completed request to the composer", () => {
    const { input, insert, submit } = openMenu()
    act(() => {
      input.value = "/canv"
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(host.querySelector('[data-command-id="canvas"]')).toBeNull()
    act(() =>
      useCanvasAgentBridge.setState(
        { threadId: "active", selected: 0, issue: null, start: vi.fn() },
        true
      )
    )
    expect(activeCommand()).toBe("canvas")
    expect(key(input, "Tab")).toBe(true)
    expect(insert).toHaveBeenCalledWith("/canvas ")
    for (const text of ["/canvas ", "/canvas Map the login flow"])
      expect(detectSlashCommandTrigger(text)).toBeNull()
    expect(key(input, "Enter")).toBe(false)
    expect(submit).toHaveBeenCalledOnce()
  })
  it("uses a distinct icon for each navigation direction and restores the fallback when a provider mark fails", () => {
    const { input } = openMenu({
      ...provider,
      logo: "/local.svg",
      slashCommands: [{ name: "fixture-unknown" }, { name: "fixture-fast" }],
    })
    const glyph = (id: string) =>
      host.querySelector<HTMLElement>(
        `[data-command-id="${id}"] .command-glyph`
      )!
    const mark = glyph("provider-fixture-unknown")
    const logo = mark.querySelector("img")!
    expect(logo.getAttribute("src")).toBe("/local.svg")
    expect(mark.querySelector("svg")).toBeNull()
    act(() => {
      logo.dispatchEvent(new Event("error"))
    })
    expect(mark.querySelector("img")).toBeNull()
    expect(mark.querySelector("svg")).toBeTruthy()
    expect(
      glyph("provider-fixture-fast").querySelector("svg.lucide-zap")
    ).toBeTruthy()

    act(() => {
      input.value = "/"
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    for (const id of ["model", "favorite"]) {
      for (const direction of ["next", "previous"]) {
        const node = glyph(id + "-" + direction)
        expect(node.dataset.direction).toBe(direction)
        expect(node.getAttribute("aria-hidden")).toBe("true")
      }
    }
  })

  it.each(["Enter", "Tab"])(
    "handles arrows and %s before the draft can submit",
    (accept) => {
      const { input, select, insert, submit, editorKeys } = openMenu()
      expect(key(input, "ArrowUp")).toBe(true)
      expect(activeCommand()).toBe("provider-fixture-add")
      expect(key(input, "ArrowDown")).toBe(true)
      expect(activeCommand()).toBe("provider-fixture-build")
      expect(host.querySelector('[role="status"]')?.textContent).toContain(
        "/fixture-build, 2 of "
      )
      expect(key(input, accept)).toBe(true)
      expect(select).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ name: "/fixture-build" }),
        "/fixture-build "
      )
      expect(insert).toHaveBeenCalledExactlyOnceWith("/fixture-build ")
      expect(editorKeys).not.toHaveBeenCalled()
      expect(submit).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(input)

      // Once dismissed, the composer handles the next Enter normally.
      key(input, "Enter")
      expect(submit).toHaveBeenCalledOnce()
    }
  )

  it("scrolls the suggestion list to reveal the active row in either direction", () => {
    const { input } = openMenu()
    const list = host.querySelector<HTMLElement>("[data-suggestion-list]")!
    const [first, second] = list.querySelectorAll("button")
    const box = (top: number) => ({
      ...input.getBoundingClientRect(),
      top,
      y: top,
      height: 32,
      bottom: top + 32,
    })
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue(box(100))
    vi.spyOn(second, "getBoundingClientRect").mockReturnValue(box(132))
    key(input, "ArrowDown")
    expect(list.scrollTop).toBe(32)
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(box(68))
    key(input, "ArrowUp")
    expect(list.scrollTop).toBe(0)
    expect(document.activeElement).toBe(input)
  })

  it("leaves IME, modified keys, and text editing with the editor", () => {
    const { input, select, editorKeys } = openMenu()
    for (const name of ["ArrowDown", "Enter", "Tab", "Escape"])
      expect(key(input, name, { isComposing: true })).toBe(false)
    expect(key(input, "Enter", { shiftKey: true })).toBe(false)
    expect(key(input, "Tab", { ctrlKey: true })).toBe(false)
    expect(key(input, "ArrowDown", { metaKey: true })).toBe(false)
    expect(key(input, "Escape", { altKey: true })).toBe(false)
    expect(key(input, "b")).toBe(false)
    expect(editorKeys).toHaveBeenCalledTimes(9)
    expect(select).not.toHaveBeenCalled()
    expect(activeCommand()).toBe("provider-fixture-add")

    act(() => {
      input.value += "b"
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(activeCommand()).toBe("provider-fixture-build")
  })

  it("lets the draft submit when the query has no matches", () => {
    const { input, submit, select } = openMenu()
    act(() => {
      input.value = "/fixture-missing"
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "No matching"
    )
    expect(key(input, "Tab")).toBe(false)
    key(input, "Enter")
    expect(submit).toHaveBeenCalledOnce()
    expect(select).not.toHaveBeenCalled()
  })

  it("keeps menu controls usable and restores editor focus on Escape", () => {
    const { input, select } = openMenu()
    const commands = filter("Commands")
    act(() => commands.focus())
    expect(key(commands, "Enter")).toBe(false)
    expect(key(commands, "Escape")).toBe(true)
    expect(document.activeElement).toBe(input)
    expect(host.querySelector("[data-slash-command-menu]")).toBeNull()
    expect(select).not.toHaveBeenCalled()
  })

  it("ignores keys in other panes and controls, then dismisses on focus leaving the menu", () => {
    const { input, other, select } = openMenu()
    expect(key(other, "Enter")).toBe(false)
    expect(key(other, "Escape")).toBe(false)
    expect(key(input.form!.querySelector("button")!, "ArrowDown")).toBe(false)
    expect(activeCommand()).toBe("provider-fixture-add")
    act(() => other.focus())
    expect(host.querySelector("[data-slash-command-menu]")).toBeNull()
    expect(document.activeElement).toBe(other)
    expect(select).not.toHaveBeenCalled()
  })

  it("dismisses on outside pointerdown without requiring a focus change", () => {
    const { input } = openMenu()
    act(() => {
      input.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    })
    expect(activeCommand()).toBeDefined()
    act(() => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    })
    expect(host.querySelector("[data-slash-command-menu]")).toBeNull()
  })

  it("filters commands and skills without leaving the editor and inserts the skill token", () => {
    const { input, insert, submit } = openMenu()
    const clickFilter = (label: string) => {
      const button = filter(label)
      act(() => {
        button.dispatchEvent(new Event("pointerdown", { bubbles: true }))
        const mouse = new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
        })
        if (button.dispatchEvent(mouse)) button.focus()
        button.click()
      })
      expect(button.getAttribute("aria-pressed")).toBe("true")
      expect(document.activeElement).toBe(input)
    }
    clickFilter("Commands")
    expect(host.querySelectorAll("[data-command-id]")).toHaveLength(2)
    key(input, "ArrowDown")
    clickFilter("Skills")
    expect(host.querySelectorAll("[data-command-id]")).toHaveLength(1)
    expect(activeCommand()).toBe("skill-fixture-check")
    key(input, "Tab")
    expect(insert).toHaveBeenCalledExactlyOnceWith("$fixture-check ")
    expect(submit).not.toHaveBeenCalled()
  })
})
