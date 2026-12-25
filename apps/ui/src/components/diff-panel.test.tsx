// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import * as git from "@/services/backend/gitApi"
import { HttpError } from "@/lib/errors/types"
import { resetWorkspaceGitStore } from "@/lib/workspace-git-store"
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

  it("shows branch history only after both comparisons settle, and follows Git mutations", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.useFakeTimers()
    const cwd = "C:/repo"
    const host = document.createElement("div")
    document.body.append(host)
    const root = createRoot(host)
    const openGit = vi.fn()
    const empty = {
      diff: "",
      diff_text: "",
      diffText: "",
      totalBytes: 0,
      truncated: false,
    }
    vi.spyOn(git, "isGitRepo").mockResolvedValue(true)
    vi.spyOn(git, "gitStatus").mockResolvedValue({
      branch: "main",
      is_clean: true,
      upstream: "origin/main",
      ahead: 2,
      behind: 1,
      modified: [],
      untracked: [],
      staged: [],
    })
    vi.spyOn(git, "gitDiff").mockResolvedValue(empty)
    const staged = vi
      .spyOn(git, "gitDiffStaged")
      .mockResolvedValueOnce({ ...empty, truncated: true })
      .mockResolvedValue(empty)
    const log = vi.spyOn(git, "gitLog").mockResolvedValue({
      commits: [
        {
          hash: "0123456789",
          message: "Add fixtures",
          author: "Ada",
          date: "",
        },
      ],
    })
    const changed = (path: string) =>
      act(async () => {
        window.dispatchEvent(
          new CustomEvent("betterc0de:git-mutated", {
            detail: { cwd: path, kind: "stage" },
          })
        )
        await vi.advanceTimersByTimeAsync(310)
      })
    try {
      await act(async () =>
        root.render(
          <DiffPanel
            open
            cwd={cwd}
            onOpenGit={openGit}
            onSelectDiff={() => {}}
            onClose={() => {}}
          />
        )
      )
      expect(log).not.toHaveBeenCalled()
      await changed("C:/unrelated")
      expect(staged).toHaveBeenCalledTimes(1)
      await changed(cwd)
      expect(log).toHaveBeenCalledWith(cwd, 6)
      expect(host.textContent).toContain("Tracking origin/main")
      expect(host.textContent).toContain("1 behind")
      expect(host.textContent).toContain("2 ahead")
      expect(host.textContent).toContain("Add fixtures")
      expect(
        host.querySelector('[aria-label="Copy commit hash 0123456"]')
      ).not.toBeNull()
      const buttons = Array.from(host.querySelectorAll("button"))
      for (const label of ["View log", "main", "Open Git"]) {
        buttons.find((button) => button.textContent?.trim() === label)!.click()
      }
      expect(openGit.mock.calls).toEqual([["log"], ["branches"], ["changes"]])
      staged.mockResolvedValue({
        ...empty,
        diff_text:
          "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n",
      })
      await changed(cwd)
      expect(host.textContent).not.toContain("Recent commits")
      expect(host.textContent).toContain("View staged changes")
    } finally {
      act(() => root.unmount())
      host.remove()
      resetWorkspaceGitStore()
      vi.restoreAllMocks()
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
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

  it("requests only the selected Git comparison in an editor tab", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    const root = createRoot(document.createElement("div"))
    const empty = {
      diff: "",
      diff_text: "",
      diffText: "",
      totalBytes: 0,
      truncated: false,
    }
    const unstaged = vi.spyOn(git, "gitDiff").mockResolvedValue(empty)
    const staged = vi.spyOn(git, "gitDiffStaged").mockResolvedValue(empty)
    const render = (source: "staged" | "unstaged") =>
      act(async () =>
        root.render(
          <DiffPanel
            open
            cwd="/repo"
            onClose={() => {}}
            fileTarget={{ cwd: "/repo", path: "example.ts", source }}
          />
        )
      )
    try {
      await render("staged")
      expect(staged).toHaveBeenCalledOnce()
      expect(unstaged).not.toHaveBeenCalled()
      await render("unstaged")
      expect(unstaged).toHaveBeenCalledOnce()
      expect(staged).toHaveBeenCalledOnce()
    } finally {
      act(() => root.unmount())
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })

  it("shows the next change after a collapsed one was staged, and a conflict only where it happened", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    const host = document.body.appendChild(document.createElement("div"))
    const root = createRoot(host)
    const hunk = (line: number) =>
      `@@ -${line} +${line} @@\n-old ${line}\n+new ${line}\n`
    const diff = (...lines: number[]) => {
      const text = `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n${lines.map(hunk).join("")}`
      return {
        diff: text,
        diff_text: text,
        diffText: text,
        totalBytes: text.length,
        truncated: false,
      }
    }
    const unstaged = vi
      .spyOn(git, "gitDiff")
      .mockResolvedValue(diff(10, 20, 30))
    vi.spyOn(git, "gitDiffStaged").mockResolvedValue(diff(1))
    const apply = vi
      .spyOn(git, "gitApplyHunk")
      .mockImplementationOnce(async () => {
        unstaged.mockResolvedValue(diff(20, 30))
        return {} as Awaited<ReturnType<typeof git.gitApplyHunk>>
      })
      .mockRejectedValueOnce(new HttpError("hunk changed", 409, "/git/hunk"))
    const click = (selector: string) =>
      act(async () => host.querySelector<HTMLElement>(selector)!.click())
    const stage = '[title="Accept and stage this change"]'
    const open = () =>
      [...host.querySelectorAll(".diff-hunk-toggle")].map(
        (toggle) =>
          `${toggle.querySelector("small")?.textContent} ${toggle.getAttribute("aria-expanded")}`
      )
    try {
      await act(async () =>
        root.render(<DiffPanel open cwd="C:/repo" onClose={() => {}} />)
      )
      await click('[aria-label="Collapse change 1"]')
      expect(open()).toEqual(["Line 10 false", "Line 20 true", "Line 30 true"])
      await click(stage)
      expect(apply).toHaveBeenCalledTimes(1)
      expect(open()).toEqual(["Line 20 true", "Line 30 true"])

      await click(stage)
      expect(host.textContent).toContain("Diff changed")
      const tab = [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find(
        (item) => item.textContent?.startsWith("Staged")
      )!
      await act(async () => {
        tab.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, button: 0 })
        )
      })
      expect(open()).toEqual(["Line 1 true"])
      expect(host.textContent).not.toContain("Diff changed")
    } finally {
      act(() => root.unmount())
      host.remove()
      vi.restoreAllMocks()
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
