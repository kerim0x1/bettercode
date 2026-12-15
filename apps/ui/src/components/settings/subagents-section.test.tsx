// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { listRuntimeSkills } from "@/lib/runtime-config"
import { matchSettingsTabs } from "./settings-tabs"
import { SettingsSkillsSection } from "./skills-section"

vi.mock("@/lib/ui-preview", () => ({ affectUI: true, demoAvailable: false }))
vi.mock("@/lib/chat-store", () => ({ useActiveThread: () => null }))
vi.mock("@/components/dialogs/confirm-provider", () => ({
  useConfirm: () => vi.fn(),
}))
vi.mock("@/lib/runtime-config", () => ({
  canManageRuntimeConfig: () => true,
  listRuntimeSkills: vi.fn(),
  listRuntimeSubagents: async () => [],
}))

describe("Subagents in the redesigned settings", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("finds the existing subagent destination without listing skills", () => {
    expect(matchSettingsTabs("skill")).toEqual([])
    expect(matchSettingsTabs("subagents")).toMatchObject([
      { id: "skills", label: "Subagents" },
    ])
  })

  it("opens the subagent editor without loading skills or offering their import", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    const host = document.createElement("div")
    const root = createRoot(host)
    try {
      await act(async () => root.render(<SettingsSkillsSection />))
      expect(listRuntimeSkills).not.toHaveBeenCalled()
      expect(host.textContent).not.toMatch(/skill|sync from cli/i)
      const add = [...host.querySelectorAll("button")].find(
        (button) => button.textContent === "Add subagent"
      )
      act(() => add!.click())
      expect(host.querySelector('form[aria-label="New subagent"]')).toBeTruthy()
    } finally {
      act(() => root.unmount())
    }
  })
})
