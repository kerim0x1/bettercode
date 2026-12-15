// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { EditorWorkspaceNavigation } from "./editor-workspace-navigation"

describe("editor workspace navigation", () => {
  it("keeps all primary views reachable and moves focus without changing views", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    const host = document.createElement("div")
    document.body.appendChild(host)
    const root = createRoot(host)
    const change = vi.fn()
    try {
      act(() =>
        root.render(
          <EditorWorkspaceNavigation
            projectPath="C:/work/project"
            view="outline"
            onViewChange={change}
            onOpenFolder={() => {}}
          >
            <div>Active workspace panel</div>
          </EditorWorkspaceNavigation>
        )
      )
      const buttons = Array.from(
        host.querySelectorAll<HTMLButtonElement>("nav button")
      )
      expect(
        buttons.map((button) => button.getAttribute("aria-label"))
      ).toEqual([
        "Files",
        "Search",
        "Git",
        "Diff",
        "Code Map",
        "More editor views",
      ])
      expect(buttons.at(-1)?.getAttribute("aria-current")).toBe("page")
      expect(host.textContent).toContain("Active workspace panel")
      const navigate = (key: string) => {
        const event = new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
        })
        document.activeElement?.dispatchEvent(event)
        return event.defaultPrevented
      }
      buttons[0].focus()
      navigate("ArrowUp")
      expect(document.activeElement).toBe(buttons.at(-1))
      navigate("Home")
      navigate("ArrowRight")
      expect(document.activeElement).toBe(buttons[1])
      expect(navigate("Tab")).toBe(false)
      expect(change).not.toHaveBeenCalled()
      buttons[1].click()
      expect(change).toHaveBeenCalledWith("search")
    } finally {
      act(() => root.unmount())
      host.remove()
      vi.unstubAllGlobals()
    }
  })
  it("labels the project and makes the current view visible to assistive technology", () => {
    const html = renderToStaticMarkup(
      <EditorWorkspaceNavigation
        projectPath="C:/work/project"
        projectName="Project"
        view="search"
        onViewChange={() => {}}
        onOpenFolder={() => {}}
      />
    )
    expect(html).toContain('aria-label="Workspace: Project. Switch workspace"')
    expect(html).toContain('aria-label="Editor views"')
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    expect(html).toContain('aria-label="More editor views"')
    expect(html).not.toContain("Activity Bar")
  })
  it.each([
    ["diff", "Diff"],
    ["map", "Code Map"],
  ] as const)(
    "offers %s directly and marks it as the selected view",
    (view, label) => {
      const html = renderToStaticMarkup(
        <EditorWorkspaceNavigation
          projectPath="C:/worktrees/project-feature"
          view={view}
          onViewChange={() => {}}
          onOpenFolder={() => {}}
        />
      )
      expect(html).toMatch(
        new RegExp(`<button[^>]*aria-current="page"[^>]*title="${label}"`)
      )
      expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    }
  )
})
