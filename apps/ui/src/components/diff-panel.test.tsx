// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { DiffPanel } from "./diff-panel"
import { ChangedFilesFilter, DiffSidebarEmpty } from "./diff-panel-sidebar"

describe("diff panel surfaces", () => {
  it("starts a workspace review on the requested side only in its own worktree", () => {
    const target = {
      cwd: "C:/worktree",
      path: "staged.ts",
      source: "staged" as const,
    }
    const render = (cwd: string) => {
      const host = document.createElement("div")
      host.innerHTML = renderToStaticMarkup(
        <DiffPanel
          open
          cwd={cwd}
          onClose={() => {}}
          initialDiff={target}
          reviewMode="expandable"
        />
      )
      return host
    }
    const selected = '[role="tab"][aria-selected="true"]'
    const workspace = render(target.cwd)
    expect(workspace.querySelector(selected)?.textContent).toContain("Staged")
    expect(
      workspace.querySelector('[aria-label="Expand review"]')
    ).not.toBeNull()
    expect(render("C:/repo").querySelector(selected)?.textContent).toContain(
      "Unstaged"
    )
  })
  it("renders only the file list in the editor sidebar", () => {
    const html = renderToStaticMarkup(
      <DiffPanel
        open
        cwd="C:/repo"
        onClose={() => {}}
        onSelectDiff={() => {}}
      />
    )
    expect(html).toContain('aria-label="Filter changed files"')
    expect(html).toContain("diff-panel-files")
    expect(html).not.toContain('aria-label="Code diff"')
    expect(html).not.toContain('aria-label="Diff layout"')
    expect(html).not.toContain("diff-file-list-resizer")
    expect(html).not.toContain('aria-label="Hide file list"')
  })

  it("distinguishes untracked files from changes in the other set", () => {
    const render = (staged: boolean, otherCount: number, untracked: number) =>
      renderToStaticMarkup(
        <DiffSidebarEmpty
          staged={staged}
          otherCount={otherCount}
          untracked={untracked}
          onSwitch={() => {}}
          onOpenGit={() => {}}
        />
      )
    const unstaged = render(false, 2, 1)
    expect(unstaged).toContain("Stage 1 untracked file in Git")
    expect(unstaged).toContain("View staged changes")
    expect(unstaged).toContain("Open Git")
    expect(render(true, 1, 0)).toContain("View unstaged changes")
    const clean = render(false, 0, 0)
    expect(clean).toContain("No unstaged changes")
    expect(clean).not.toContain("View staged changes")
  })

  it("clears the editor file filter with Escape or its button and keeps focus", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    const host = document.createElement("div")
    document.body.append(host)
    const root = createRoot(host)
    const onChange = vi.fn()
    try {
      act(() =>
        root.render(<ChangedFilesFilter value="src/" onChange={onChange} />)
      )
      const input = host.querySelector("input")!
      input.focus()
      act(() => {
        input.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
        )
      })
      expect(onChange).toHaveBeenCalledWith("")
      const clearButton = host.querySelector("button")!
      clearButton.focus()
      act(() => clearButton.click())
      expect(onChange).toHaveBeenCalledTimes(2)
      expect(document.activeElement).toBe(input)
    } finally {
      act(() => root.unmount())
      host.remove()
      vi.unstubAllGlobals()
    }
  })

  it("fixes an editor comparison to its source and file without a second file list", () => {
    const html = renderToStaticMarkup(
      <DiffPanel
        open
        cwd="C:/repo"
        onClose={() => {}}
        fileTarget={{ cwd: "C:/repo", path: "deleted.ts", source: "staged" }}
      />
    )
    expect(html).toContain("HEAD → Index")
    expect(html).toContain('aria-label="Code diff"')
    expect(html).toContain("No changes in this comparison")
    expect(html).not.toContain('aria-label="Change set"')
    expect(html).not.toContain('aria-label="Changed files"')
    expect(html).not.toContain('aria-label="Show file list"')
    expect(html).not.toContain("Working tree is clean")
  })

  it("keeps the full viewer available for Design and Agent modes", () => {
    const html = renderToStaticMarkup(
      <DiffPanel open cwd="C:/repo" onClose={() => {}} />
    )
    expect(html).toContain('aria-label="Change set"')
    expect(html).toContain('aria-label="Diff layout"')
    expect(html).toContain('aria-label="Code diff"')
    expect(html).not.toContain("diff-panel-files")
  })
})
