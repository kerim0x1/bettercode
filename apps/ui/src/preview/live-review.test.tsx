// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DiffPanel } from "@/components/diff-panel"
import { PullRequestFiles } from "@/components/pull-requests/pull-request-files"
import { FileChangesBar } from "@/components/ai-elements/file-changes-bar"
import { emptyStreamState, useChatStore } from "@/lib/chat-store"

const git = vi.hoisted(() => ({
  working: "",
  staged: "",
  truncated: false,
  apply: vi.fn(),
  stage: vi.fn(),
  unstage: vi.fn(),
}))

vi.mock("@/lib/ui-preview", () => ({ affectUI: true, demoAvailable: false }))
vi.mock("@/services/backend/gitApi", () => ({
  gitDiff: async () => ({ diff_text: git.working, truncated: git.truncated }),
  gitDiffStaged: async () => ({ diff_text: git.staged }),
  gitApplyHunk: git.apply,
  gitStage: git.stage,
  gitUnstage: git.unstage,
}))
vi.mock("@/services/backend/github-api", () => ({
  githubPullRequestDiff: async () => ({
    diff: git.working,
    truncated: git.truncated,
  }),
}))
vi.mock("@/lib/workspace-git-store", () => ({
  normalizeWorkspaceGitKey: (cwd: string) => cwd,
  isPathInWorkspace: (cwd: string, path: string) => cwd === path,
  useWorkspaceGit: () => ({ status: { branch: "feat/review", untracked: [] } }),
}))
vi.mock("@/lib/diff-syntax", async (original) => ({
  ...(await original<typeof import("@/lib/diff-syntax")>()),
  highlightDiff: async () => ({ old: new Map(), new: new Map() }),
}))

function patch(path: string, value: string) {
  return [
    `diff --git a/${path} b/${path}`,
    "index 341e08a..bc869aa 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1 +1 @@",
    "-original",
    "+" + value,
    "",
  ].join("\n")
}

describe("live file reviews", () => {
  let host: HTMLDivElement
  let root: Root
  const cwd = "/fixture"
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    git.working = patch("first.ts", "first") + patch("src/other.ts", "second")
    git.staged = patch("first.ts", "staged")
    git.truncated = false
    host = document.createElement("div")
    document.body.appendChild(host)
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })
  const render = (element: ReactNode) => act(async () => root.render(element))
  const click = (selector: string) =>
    act(async () => {
      const target = host.querySelector<HTMLElement>(selector)
      expect(target, selector).not.toBeNull()
      target!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))
      target!.click()
    })
  const checked = () =>
    host.querySelectorAll(".patch-card input:checked").length

  it("folds long reviews and preserves the user's choice only for the current turn", async () => {
    const saved = useChatStore.getState()
    const update = (turn: string, paths: string[]) =>
      act(() => {
        useChatStore.setState({
          streamingByThread: {
            example: {
              ...emptyStreamState,
              activeTurnId: turn,
              streamingDiffs: paths.map((path) => ({
                path,
                oldText: "before",
                newText: "after",
                additions: 1,
                deletions: 1,
                isNew: false,
              })),
            },
          },
        })
      })
    const files = ["src/View.tsx", "src/style.css", "index.html"]
    try {
      useChatStore.setState({
        threads: [
          {
            id: "example",
            title: "Test review",
            projectName: "Example",
            projectPath: cwd,
            createdAt: "2026-09-05",
            updatedAt: "2026-09-05",
            messages: [],
          },
        ],
      })
      update("one", files)
      await render(<FileChangesBar threadId="example" />)
      const toggle = () => host.querySelector(".turn-review-toggle")
      expect(toggle()?.getAttribute("aria-expanded")).toBe("false")
      expect(host.textContent).toContain("Accept all")
      expect(host.querySelector(".turn-review-files img")).toBeNull()
      await click(".turn-review-toggle")
      expect(toggle()?.getAttribute("aria-expanded")).toBe("true")
      expect(host.querySelectorAll(".turn-review-files img")).toHaveLength(3)
      update("one", [...files, "README.md"])
      expect(host.textContent).toContain("README.md")
      update("two", files)
      expect(toggle()?.getAttribute("aria-expanded")).toBe("false")
      update("three", ["src/View.tsx", "src/View.tsx", "docs/index.html"])
      expect(toggle()?.getAttribute("aria-expanded")).toBe("true")
      expect(host.querySelectorAll(".turn-review-files img")).toHaveLength(2)
      expect(git.stage).not.toHaveBeenCalled()
    } finally {
      await render(null)
      useChatStore.setState(saved, true)
    }
  })

  it("navigates change sets independently from diff layout and Git actions", async () => {
    await render(<DiffPanel open cwd={cwd} onClose={vi.fn()} />)
    const tabs = host.querySelectorAll<HTMLButtonElement>(
      '.diff-tabs [role="tab"]'
    )
    expect(
      Array.from(tabs, (tab) => tab.querySelector(".panel-count")?.textContent)
    ).toEqual(["2", "1"])
    await click('[aria-label="Split view"]')
    await act(async () => tabs[1].focus())
    expect(tabs[1].getAttribute("aria-selected")).toBe("true")
    expect(
      host.querySelector('[role="tabpanel"]')?.getAttribute("aria-labelledby")
    ).toBe(tabs[1].id)
    expect(
      host
        .querySelector('[aria-label="Split view"]')
        ?.getAttribute("aria-pressed")
    ).toBe("true")
    expect(host.querySelectorAll(".patch-card")).toHaveLength(1)
    expect(git.stage).not.toHaveBeenCalled()
    expect(git.unstage).not.toHaveBeenCalled()
  })

  it("tracks review separately from staging and invalidates only a changed patch", async () => {
    await render(<DiffPanel open cwd={cwd} onClose={vi.fn()} />)
    expect(host.querySelectorAll(".patch-card")).toHaveLength(2)
    expect(host.querySelectorAll(".diff-hunk")).toHaveLength(1)
    await click('[aria-label="Expand all"]')
    expect(host.querySelectorAll(".diff-hunk")).toHaveLength(2)
    await click(".review-progress button")
    expect(checked()).toBe(2)
    await click(".diff-tabs button:last-child")
    expect(checked()).toBe(0)
    await click(".diff-tabs button:first-child")
    expect(checked()).toBe(2)
    git.working = patch("first.ts", "updated") + patch("src/other.ts", "second")
    await click('[aria-label="Refresh changes"]')
    expect(checked()).toBe(1)
    expect(
      host.querySelector('[data-patch="src/other.ts"] input:checked')
    ).not.toBeNull()
    expect(git.stage).not.toHaveBeenCalled()
    expect(git.apply).not.toHaveBeenCalled()
  })

  it("targets the right patch when multiple files and both sides are available", async () => {
    const onOpenFile = vi.fn()
    await render(
      <DiffPanel open cwd={cwd} onOpenFile={onOpenFile} onClose={vi.fn()} />
    )
    await click('[aria-label="Expand all"]')
    const second = '[data-patch="src/other.ts"] '
    await click(second + '[aria-label="Open file in editor"]')
    expect(onOpenFile).toHaveBeenCalledWith(cwd + "/src/other.ts")
    await click(second + '[aria-label="Stage file"]')
    expect(git.stage).toHaveBeenCalledWith(cwd, ["src/other.ts"])
    await click(second + '[title="Accept and stage this change"]')
    expect(git.apply).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "src/other.ts",
        source: "unstaged",
        action: "accept",
        patch: expect.stringContaining("+second"),
      })
    )
    await click(".diff-tabs button:last-child")
    await click('[title="Move this change back to unstaged files"]')
    expect(git.apply).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "first.ts",
        source: "staged",
        action: "unstage",
        patch: expect.stringContaining("+staged"),
      })
    )
  })

  it("keeps a document comparison pinned and never reports a truncated set complete", async () => {
    git.truncated = true
    await render(
      <DiffPanel
        open
        cwd={cwd}
        onClose={vi.fn()}
        fileTarget={{ cwd, source: "unstaged", path: "src/other.ts" }}
      />
    )
    expect(host.querySelectorAll(".patch-card")).toHaveLength(1)
    expect(host.textContent).toContain("Diff truncated")
    expect(host.textContent).toContain("second")
    expect(host.querySelector(".review-progress")).toBeNull()
    git.working = patch("first.ts", "first")
    await click('[aria-label="Refresh changes"]')
    expect(host.querySelector(".patch-card")).toBeNull()
    expect(host.textContent).toContain("File not in the displayed diff")
  })

  it("guards the incomplete file and keeps the full change set available", async () => {
    git.truncated = true
    await render(<DiffPanel open cwd={cwd} onClose={vi.fn()} />)
    await click('[aria-label="Show file list"]')
    await click('[aria-label="Expand all"]')
    const disabled = (selector: string) =>
      host.querySelector<HTMLButtonElement>(selector)!.disabled
    const partial = '[data-patch="src/other.ts"] '
    expect(disabled('[aria-label="Stage first.ts"]')).toBe(false)
    expect(disabled('[aria-label="Stage src/other.ts"]')).toBe(true)
    expect(disabled(partial + '[aria-label="Stage file"]')).toBe(true)
    expect(disabled(partial + '[title="Accept and stage this change"]')).toBe(
      true
    )
    await click(".diff-tabs button:last-child")
    expect(host.textContent).not.toContain("Diff truncated")
    expect(disabled('[aria-label="Unstage first.ts"]')).toBe(false)
    await click('[aria-label="Unstage first.ts"]')
    expect(git.unstage).toHaveBeenCalledWith(cwd, ["first.ts"])
  })

  it("refreshes the other open reviews of the same workspace after a mutation", async () => {
    await render(
      <>
        <DiffPanel open cwd={cwd} onClose={vi.fn()} />
        <DiffPanel open cwd={cwd} onClose={vi.fn()} />
        <DiffPanel open cwd="/different" onClose={vi.fn()} />
      </>
    )
    expect(host.querySelectorAll(".patch-card")).toHaveLength(6)
    git.stage.mockImplementationOnce(async () => {
      git.working = patch("src/other.ts", "second")
    })
    await click('[aria-label="Stage file"]')
    expect(git.stage).toHaveBeenCalledWith(cwd, ["first.ts"])
    expect(
      [...host.querySelectorAll(".diff-panel")].map(
        (panel) => panel.querySelectorAll(".patch-card").length
      )
    ).toEqual([1, 1, 2])
  })

  it("uses the same cards for pull requests without any working tree actions", async () => {
    await render(
      <PullRequestFiles cwd={cwd} number={5} headSha="revision-one" />
    )
    expect(host.querySelectorAll(".patch-card")).toHaveLength(2)
    await click('[aria-label="Expand all"]')
    expect(host.querySelectorAll(".diff-hunk")).toHaveLength(2)
    expect(host.querySelector(".diff-hunk-actions")).toBeNull()
    expect(host.querySelector('[aria-label="Stage file"]')).toBeNull()
    expect(host.querySelector('[aria-label="Open file in editor"]')).toBeNull()
    await click(".review-progress button")
    expect(checked()).toBe(2)
    await render(
      <PullRequestFiles cwd={cwd} number={5} headSha="revision-two" />
    )
    expect(checked()).toBe(0)
  })
})
