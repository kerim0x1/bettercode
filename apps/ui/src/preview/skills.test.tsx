// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MARKETPLACE_CATALOG } from "@/lib/marketplace-data"
import { Skills } from "./skills"
import { useStudio } from "./studio-store"

describe("browser skill library", () => {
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
    document.body.append(host)
    root = createRoot(host)
    act(() => root.render(<Skills onClose={() => {}} />))
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    useStudio.setState({ agents: useStudio.getInitialState().agents })
    vi.unstubAllGlobals()
  })

  const rows = () =>
    [...host.querySelectorAll(".int-item strong")].map((el) => el.textContent)
  const click = (label: string) => {
    const button = [...document.querySelectorAll("button")].find(
      (b) =>
        b.textContent?.trim() === label ||
        b.querySelector("strong")?.textContent === label
    )
    expect(button, label).toBeDefined()
    act(() => button!.click())
  }
  const owners = (name: string) =>
    useStudio
      .getState()
      .agents.filter((agent) => agent.skills.includes(name))
      .map((agent) => agent.name)
  it("keeps the bundled skills and agent assignments visible in one catalog", () => {
    const catalog = MARKETPLACE_CATALOG.filter(
      (item) => item.category === "skill"
    ).map((item) => item.name)
    expect(rows()).toEqual(expect.arrayContaining(catalog))
    click("Installed")
    const assigned = useStudio
      .getState()
      .agents.flatMap((agent) => agent.skills)
    expect(new Set(rows())).toEqual(new Set(assigned))
    click("Available")
    expect(rows().some((name) => assigned.includes(name!))).toBe(false)
  })

  it("restores the original agents after pausing and enabling a skill", () => {
    const original = owners("Code review")
    expect(original.length).toBeGreaterThan(0)
    const toggle = () =>
      act(() =>
        document.querySelector<HTMLButtonElement>('[role="switch"]')!.click()
      )
    click("Code review")
    toggle()
    click("Save changes")
    expect(owners("Code review")).toEqual([])
    click("Paused")
    expect(rows()).toContain("Code review")
    click("Code review")
    toggle()
    click("Save changes")
    expect(owners("Code review")).toEqual(original)
  })
})
