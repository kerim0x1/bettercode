// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatMessage, OrchestratorSession } from "@betterc0de/schema"
import { WorkspaceRightPanel } from "@/components/layout/workspace-right-panel"
import { FileTreeNode } from "@/components/file-tree/file-tree-node"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { PlanEntry } from "@/hooks/use-chat-streaming-state"
import type { EditorDiffTarget } from "@/lib/editor-diff"
import { usePreferencesStore, type WorkspaceTab } from "@/lib/preferences-store"
import * as workspaceApi from "@/services/backend/workspaceApi"
import * as gitApi from "@/services/backend/gitApi"
import { openFleetThread } from "./live-fleet-data"

const data = vi.hoisted(() => {
  const thread = {
    id: "chat",
    title: "Review schema migration",
    projectName: "Desktop",
    projectPath: "C:\\repo",
    worktreePath: "C:\\worktree",
    branch: "feature/schemas",
    messages: [
      {
        id: "a",
        role: "user",
        content: "Review",
        createdAt: "2026-03-20T01:00:00Z",
      },
      {
        id: "b",
        role: "assistant",
        content: "Done",
        createdAt: "2026-03-20T01:00:05Z",
      },
    ] as ChatMessage[],
  }
  const events = [
    {
      id: "1",
      threadId: thread.id,
      kind: "turn.completed",
      tone: "info",
      summary: "Schema check passed",
      createdAt: "2026-03-20T01:00:05Z",
    },
    {
      id: "2",
      threadId: thread.id,
      kind: "approval.requested",
      tone: "approval",
      summary: "Check permissions",
      createdAt: "2026-03-20T01:00:04Z",
    },
  ]
  const state = {
    threads: [thread],
    settingsByThread: {},
    streamingByThread: {},
    activitiesByThread: { chat: events },
    messageHydrationErrorsByThread: { chat: "" },
    hydrateThreadMessages: vi.fn(),
  }
  const gitStatus = {
    branch: thread.branch,
    is_clean: false,
    staged: ["mixed.ts", "staged.ts"],
    modified: ["mixed.ts"],
    untracked: ["src/new.ts"],
    upstream: null,
    ahead: 0,
    behind: 0,
  }
  return {
    thread,
    events,
    state,
    gitStatus,
    teamPermission: null as OrchestratorSession["permissionLevel"],
    folderChats: [] as {
      id: string
      name: string
      path: string
      worktreePath?: string
    }[],
    gitError: "",
    refresh: vi.fn(),
    loadBranches: vi.fn(),
    plans: [] as PlanEntry[],
  }
})

vi.mock("@/lib/ui-preview", () => ({ affectUI: true, demoAvailable: false }))
vi.mock("@/lib/workspace-git-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace-git-store")>()),
  useWorkspaceGit: () => ({
    isRepo: data.gitError ? null : true,
    status: data.gitError ? null : data.gitStatus,
    diffStats: { byFile: { "mixed.ts": { additions: 4, deletions: 2 } } },
    error: data.gitError || null,
    refresh: data.refresh,
    loadBranches: data.loadBranches,
    branches: {
      current: data.gitStatus.branch,
      branches: [data.gitStatus.branch, "main"],
    },
  }),
}))
vi.mock("@/lib/chat-store", () => ({
  useChatStore: Object.assign(
    (select: (state: typeof data.state) => unknown) => select(data.state),
    { getState: () => data.state }
  ),
  useThreadById: () => data.thread,
  useThreadActivities: () => data.events,
  getThreadStream: () => ({
    isStreaming: false,
    pendingQuestions: [],
    streamingTools: [],
  }),
}))
vi.mock("@/hooks/use-chat-streaming-state", () => ({
  usePlanStreamingState: () => ({
    isPlanStreaming: false,
    allPlans: data.plans,
  }),
}))
vi.mock("@/hooks/use-open-targets", () => ({
  useOpenTargets: () => ({ targets: [], loading: false }),
}))
vi.mock("@/hooks/use-providers", () => ({ useProviders: () => [] }))
vi.mock("./live-orchestration", () => ({
  useLiveOrchestration: () => ({
    session: data.teamPermission
      ? {
          threadId: data.thread.id,
          permissionLevel: data.teamPermission,
          jobs: [],
        }
      : null,
  }),
}))
vi.mock("./live-fleet-data", () => ({
  useLiveChatBranches: () =>
    data.folderChats.map((row) => ({
      ...row,
      thread: { branch: "fix/totals" },
      children: [],
      signal: "idle",
      status: "Idle",
      icon: { name: "Codex", id: "codex" },
      model: "GPT-6.3-Astra",
      usage: { usedTokens: 11000, maxTokens: 200000 },
      updatedAt: "2026-03-20T01:00:05Z",
    })),
  openFleetThread: vi.fn(),
}))
vi.mock("./live-navigation", () => ({
  openLivePage: vi.fn(),
  closeLivePage: vi.fn(),
}))
vi.mock("@/components/ai-elements/message", () => ({
  MessageResponse: () => null,
}))
vi.mock("@/components/git-panel/pull-request-section", () => ({
  PullRequestSection: () => null,
}))
vi.mock("@/components/file-tree/project-file-tree", () => ({
  ProjectFileTree: () => null,
}))
vi.mock("@/components/browser-preview/browser-tab-strip", () => ({
  BrowserTabStrip: () => null,
}))
vi.mock("@/components/browser-preview/browser-workspace", () => ({
  BrowserWorkspace: ({ active }: { active: boolean }) => (
    <div data-browser={String(active)} />
  ),
}))
vi.mock("@/components/terminal-panel", () => ({
  TerminalPanel: ({
    cwd,
    threadId,
    onClose,
  }: {
    cwd: string
    threadId: string
    onClose: () => void
  }) => (
    <button data-terminal={cwd} onClick={onClose}>
      {threadId}
    </button>
  ),
}))
vi.mock("@/components/diff-panel", () => ({
  DiffPanel: ({
    fileTarget,
    initialDiff,
    onClose,
  }: {
    fileTarget?: EditorDiffTarget
    initialDiff?: EditorDiffTarget
    onClose: () => void
  }) => (
    <button
      data-review={JSON.stringify(fileTarget ?? initialDiff)}
      onClick={onClose}
    >
      Close review
    </button>
  ),
}))

describe("live workspace", () => {
  let host: HTMLDivElement
  let root: Root
  const setWorkspaceTab = vi.fn()
  const setEditingFile = vi.fn()
  const setPlanModalContent = vi.fn()
  beforeEach(() => {
    const staged =
      "diff --git a/staged.ts b/staged.ts\n+one\n+two\n-old\ndiff --git a/mixed.ts b/mixed.ts\n+staged\n"
    vi.spyOn(gitApi, "gitDiffStaged").mockResolvedValue({
      diff: staged,
      diff_text: staged,
      diffText: staged,
      truncated: false,
      totalBytes: staged.length,
    })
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
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    data.gitError = ""
    data.teamPermission = null
    data.plans.length = 0
    data.folderChats.length = 0
    data.thread.messages.splice(2)
    data.state.messageHydrationErrorsByThread.chat = ""
    usePreferencesStore.setState({ terminalOpen: false })
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })
  async function render(
    tab: WorkspaceTab,
    activeThread: typeof data.thread | null = data.thread
  ) {
    await act(async () =>
      root.render(
        <TooltipProvider>
          <WorkspaceRightPanel
            rightSidebarOpen
            setRightSidebarOpen={vi.fn()}
            rightSidebarWidth={380}
            onResizeStart={vi.fn()}
            isResizingRight={false}
            workspaceTab={tab}
            setWorkspaceTab={setWorkspaceTab}
            activeThread={activeThread}
            setPlanModalContent={setPlanModalContent}
            setEditingFile={setEditingFile}
          />
        </TooltipProvider>
      )
    )
    await act(async () => vi.dynamicImportSettled())
  }
  const click = async (selector: string) => {
    const button = host.querySelector<HTMLButtonElement>(selector)
    expect(button, selector).not.toBeNull()
    await act(async () => button!.click())
    await act(async () => vi.dynamicImportSettled())
  }
  const review = () =>
    JSON.parse(
      host.querySelector<HTMLElement>("[data-review]")!.dataset.review!
    )
  function mapResult(paths: string[]): workspaceApi.WorkspaceMapOverview {
    return {
      rootName: "test-checkout",
      totalFiles: paths.length,
      scannedFiles: paths.length,
      truncated: false,
      files: paths.map((path, index) => ({
        path,
        name: path.split("/").at(-1)!,
        directory: "",
        extension: "ts",
        sizeBytes: 920,
        kind: "source",
        lineCount: 20 + index,
      })),
      totalBytes: paths.length * 920,
      codeFiles: paths.length,
      topDirectories: [],
      extensions: [],
      importantFiles: [],
      largestFiles: [],
    }
  }

  it("opens Repo Map from Files and joins line counts and Git details at the focused worktree", async () => {
    const scan = vi
      .spyOn(workspaceApi, "getWorkspaceMap")
      .mockResolvedValue(
        mapResult(["mixed.ts", "staged.ts", "src/new.ts", "src/session.ts"])
      )
    await render("files")
    await click('[aria-label="Show repo map"]')
    expect(setWorkspaceTab).toHaveBeenCalledWith("repo-map")
    await render("repo-map")
    expect(scan).toHaveBeenCalledWith(data.thread.worktreePath, 20000, {
      includeLineCounts: true,
    })
    expect(host.querySelector(".repo-map-summary")?.textContent).toContain(
      "3 of 4 files changed"
    )
    expect(host.querySelector(".repo-map-summary")?.textContent).toContain(
      data.thread.branch
    )
    expect(
      host
        .querySelector('[data-repo-file="mixed.ts"]')
        ?.getAttribute("aria-label")
    ).toContain("20 lines, Unstaged, 4 added, 2 removed")
    expect(gitApi.gitDiffStaged).toHaveBeenCalledWith(data.thread.worktreePath)
    expect(
      host
        .querySelector('[data-repo-file="staged.ts"]')
        ?.getAttribute("aria-label")
    ).toContain("Staged, 2 added, 1 removed")
    expect(host.querySelector('[data-repo-review="src/new.ts"]')).toBeNull()
    await click('[data-repo-file="src/session.ts"]')
    expect(setEditingFile).toHaveBeenCalledWith("C:\\worktree\\src\\session.ts")
    await click('[aria-label="Changed files only"]')
    expect(host.querySelectorAll("[data-repo-file]")).toHaveLength(3)
    await click('[data-repo-review="mixed.ts"]')
    expect(setWorkspaceTab).toHaveBeenCalledWith("diff")
    await render("diff")
    expect(review()).toEqual({
      cwd: data.thread.worktreePath,
      path: "mixed.ts",
      source: "unstaged",
    })
  })
  it("keeps all indexed paths searchable, pages a large map and routes deleted files to review", async () => {
    const scan = vi
      .spyOn(workspaceApi, "getWorkspaceMap")
      .mockResolvedValue(
        mapResult([
          "mixed.ts",
          "src/other-repo-map.tsx",
          "lib/src/repo-map.tsx",
          ...Array.from({ length: 32 }, (_, i) => "src/test-" + i + ".ts"),
          "src/repo-map.tsx",
          "repo-map.tsx",
        ])
      )
    await render("repo-map")
    expect(host.querySelectorAll("[data-repo-file]")).toHaveLength(24)
    await click('[aria-label="Next files"]')
    expect(
      host.querySelector('[data-repo-file="src/test-31.ts"]')
    ).not.toBeNull()
    const input = host.querySelector<HTMLInputElement>(
      '[aria-label="Find a file on the map"]'
    )!
    const enterText = (text: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )!.set!.call(input, text)
        input.dispatchEvent(new Event("input", { bubbles: true }))
      })
    const pressEnter = (shiftKey = false) =>
      act(() => {
        input.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            shiftKey,
            bubbles: true,
          })
        )
      })
    enterText("TEST-2.")
    expect(host.querySelectorAll("[data-repo-file]")).toHaveLength(1)
    pressEnter()
    expect(setEditingFile).toHaveBeenLastCalledWith(
      "C:\\worktree\\src\\test-2.ts"
    )
    enterText("repo-map.tsx")
    expect(host.querySelectorAll("[data-repo-file]")).toHaveLength(4)
    pressEnter()
    expect(setEditingFile).toHaveBeenLastCalledWith(
      "C:\\worktree\\repo-map.tsx"
    )
    enterText(".\\src\\REPO-MAP.tsx")
    expect(host.querySelectorAll("[data-repo-file]")).toHaveLength(2)
    pressEnter()
    expect(setEditingFile).toHaveBeenLastCalledWith(
      "C:\\worktree\\src\\repo-map.tsx"
    )
    enterText("mixed.ts")
    pressEnter(true)
    expect(setWorkspaceTab).toHaveBeenCalledWith("diff")
    expect(scan).toHaveBeenCalledTimes(1)
    await click('[aria-label="Clear file search"]')
    await click('[data-repo-file="staged.ts"]')
    await render("diff")
    expect(review()).toEqual({
      cwd: data.thread.worktreePath,
      path: "staged.ts",
      source: "staged",
    })
  })
  it("uses the spelling on disk for the editor and the Git spelling for a diff on Windows", async () => {
    vi.spyOn(workspaceApi, "getWorkspaceMap").mockResolvedValue(
      mapResult(["Mixed.ts", "staged.ts", "src/new.ts"])
    )
    await render("repo-map")
    expect(host.querySelectorAll("[data-repo-file]")).toHaveLength(3)
    await click('[data-repo-file="Mixed.ts"]')
    expect(setEditingFile).toHaveBeenCalledWith("C:\\worktree\\Mixed.ts")
    await click('[data-repo-review="Mixed.ts"]')
    await render("diff")
    expect(review()).toEqual({
      cwd: data.thread.worktreePath,
      path: "mixed.ts",
      source: "unstaged",
    })
  })

  it("coalesces edits inside this checkout, ignores staging and stops scanning when the map closes", async () => {
    const scan = vi
      .spyOn(workspaceApi, "getWorkspaceMap")
      .mockResolvedValue(mapResult(["src/a.ts"]))
    await render("repo-map")
    vi.useFakeTimers()
    const change = (detail: object) =>
      window.dispatchEvent(
        new CustomEvent("betterc0de:file-changed", { detail })
      )
    const wait = () =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(1000)
      })
    change({ path: "C:\\worktree-other\\src\\a.ts" })
    change({ projectPath: data.thread.worktreePath, source: "diff-review" })
    const mutate = (kind: string) =>
      window.dispatchEvent(
        new CustomEvent("betterc0de:git-mutated", {
          detail: { cwd: data.thread.worktreePath, kind },
        })
      )
    mutate("stage")
    await wait()
    expect(scan).toHaveBeenCalledTimes(1)
    change({ path: "c:\\WORKTREE\\src\\a.ts" })
    change({ projectPath: data.thread.worktreePath, path: "src/a.ts" })
    expect(scan).toHaveBeenCalledTimes(1)
    await wait()
    expect(scan).toHaveBeenCalledTimes(2)
    mutate("checkout")
    await wait()
    expect(scan).toHaveBeenCalledTimes(3)
    change({ path: "C:\\worktree\\src\\a.ts" })
    act(() => root.render(null))
    change({ path: "C:\\worktree\\src\\b.ts" })
    await wait()
    expect(scan).toHaveBeenCalledTimes(3)
  })

  it("allows retry and never reuses a previous map after switching worktrees", async () => {
    const scan = vi
      .spyOn(workspaceApi, "getWorkspaceMap")
      .mockRejectedValueOnce(new Error("Cannot read directory."))
      .mockResolvedValueOnce(mapResult(["original.ts"]))
      .mockResolvedValueOnce(mapResult(["new-checkout.ts"]))
    await render("repo-map")
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Cannot read directory."
    )
    await click('[role="alert"] button')
    expect(host.querySelector('[data-repo-file="original.ts"]')).not.toBeNull()
    await render("repo-map", { ...data.thread, worktreePath: "C:\\other" })
    expect(scan.mock.calls.at(-1)?.[0]).toBe("C:\\other")
    expect(host.querySelector('[data-repo-file="original.ts"]')).toBeNull()
    expect(
      host.querySelector('[data-repo-file="new-checkout.ts"]')
    ).not.toBeNull()
  })
  it("uses the focused worktree, de-duplicates changed files and opens the right version", async () => {
    await render("overview")
    expect(host.textContent).toContain(data.thread.title)
    expect(host.textContent).toContain(data.events[0]!.summary)
    expect(host.querySelector(".patch-list")?.children.length).toBe(3)
    expect(host.querySelector('[title="mixed.ts"]')?.textContent).toContain(
      "+4"
    )
    await click('button[title="src/new.ts"]')
    expect(setEditingFile).toHaveBeenCalledWith("C:\\worktree\\src\\new.ts")
    await click('button[title="staged.ts"]')
    expect(setWorkspaceTab).toHaveBeenCalledWith("diff")
    await render("diff")
    expect(review()).toEqual({
      cwd: data.thread.worktreePath,
      path: "staged.ts",
      source: "staged",
    })
    await render("files")
    await click('[aria-label="Changed files only"]')
    await click('[aria-label="Review unstaged changes in mixed.ts"]')
    await render("diff")
    expect(review()).toEqual({
      cwd: data.thread.worktreePath,
      path: "mixed.ts",
      source: "unstaged",
    })
  })
  it("groups other chats from the focused checkout and opens them without mixing worktrees", async () => {
    data.folderChats.push(
      {
        id: "chat",
        name: data.thread.title,
        path: "C:\\repo",
        worktreePath: "C:\\worktree",
      },
      {
        id: "same",
        name: "Review totals",
        path: "C:\\repo",
        worktreePath: "c:/WorkTree/",
      },
      {
        id: "other",
        name: "Other checkout",
        path: "C:\\repo",
        worktreePath: "D:\\worktree",
      },
      { id: "root", name: "Root", path: "C:\\repo" }
    )
    await render("overview")
    const section = host.querySelector(".workspace-folder")!
    expect(section.textContent).toContain(data.thread.projectPath)
    expect(section.textContent).toContain(data.thread.worktreePath)
    expect(section.textContent).toContain(data.thread.branch)
    expect(section.textContent).toContain("fix/totals")
    expect(section.textContent).not.toContain("Other checkout")
    expect(section.querySelectorAll(".folder-chat")).toHaveLength(1)
    expect(section.querySelector(".folder-chat")?.textContent).toContain(
      "Review totals"
    )
    expect(
      section.querySelector(".compact-context")?.getAttribute("aria-label")
    ).toContain("11,000")
    await click(".folder-chats-toggle")
    expect(
      section
        .querySelector(".folder-chats-toggle")
        ?.getAttribute("aria-expanded")
    ).toBe("false")
    await click(".folder-chats-toggle")
    await click(".folder-chat")
    expect(openFleetThread).toHaveBeenCalledWith(
      expect.objectContaining({ id: "same" }),
      [],
      expect.any(Function)
    )
    await click(".workspace-folder .desk-heading button")
    expect(setWorkspaceTab).toHaveBeenCalledWith("files")
  })

  it("shows the current branch once, refreshes the active Git view and confirms checkout", async () => {
    const checkout = vi.spyOn(gitApi, "gitCheckoutBranch").mockResolvedValue()
    const log = vi.spyOn(gitApi, "gitLog").mockResolvedValue({
      commits: [
        { hash: "abcd123456", author: "Ada", message: "Add schema", date: "" },
      ],
    })
    await render("git")
    const editor = host.querySelector("textarea")
    const tabs = host.querySelectorAll<HTMLButtonElement>(
      '.git-view-toolbar [role="tab"]'
    )
    expect(tabs).toHaveLength(3)
    const selectTab = async (index: number) => {
      await act(async () => tabs[index].focus())
      expect(tabs[index].getAttribute("aria-selected")).toBe("true")
    }
    await selectTab(1)
    expect(host.querySelector(".git-log-entry")?.textContent).toContain(
      "Add schema"
    )
    await click('button[aria-label="Refresh git status"]')
    expect(log).toHaveBeenCalledTimes(2)
    await selectTab(2)
    const panel = host.querySelector(".live-git")!
    expect(panel.textContent?.split(data.gitStatus.branch)).toHaveLength(2)
    expect(panel.querySelectorAll(".git-branch-row")).toHaveLength(1)
    await click('button[aria-label="Refresh git status"]')
    expect(data.loadBranches).toHaveBeenCalledTimes(2)
    await click(".git-branch-row")
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "Switch branch?"
    )
    expect(checkout).not.toHaveBeenCalled()
    const cancel = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')
    ).find((button) => button.textContent === "Cancel")
    await act(async () => cancel!.click())
    await selectTab(0)
    expect(host.querySelector("textarea")).toBe(editor)
    expect(checkout).not.toHaveBeenCalled()
  })
  it("keeps a failed branch draft for correction and clears it after creation", async () => {
    const checkout = vi
      .spyOn(gitApi, "gitCheckoutBranch")
      .mockRejectedValueOnce(new Error("Invalid branch name"))
      .mockResolvedValueOnce()
    await render("git")
    const tabs = host.querySelectorAll<HTMLButtonElement>(
      '.git-view-toolbar [role="tab"]'
    )
    await act(async () => tabs[2].focus())
    const input = host.querySelector<HTMLInputElement>(
      '[aria-label="New branch name"]'
    )!
    const type = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )!.set!.call(input, value)
        input.dispatchEvent(new Event("input", { bubbles: true }))
      })
    type("main")
    await act(async () => input.form!.requestSubmit())
    expect(checkout).not.toHaveBeenCalled()
    type("bad branch")
    await click('.git-new-branch [type="submit"]')
    expect(host.querySelector(".git-branch-error")?.textContent).toBe(
      "Invalid branch name"
    )
    expect(input.value).toBe("bad branch")
    type(" feature/changes ")
    await act(async () => input.form!.requestSubmit())
    expect(checkout).toHaveBeenLastCalledWith(
      data.thread.worktreePath,
      "feature/changes",
      true
    )
    expect(input.value).toBe("")
    expect(host.querySelector(".git-branch-error")).toBeNull()
    expect(
      host.querySelector(".git-repository-summary strong")?.textContent
    ).toBe("feature/changes")
  })
  it("keeps the Git commit editor mounted during a staged review", async () => {
    await render("git")
    const editor = host.querySelector("textarea")
    expect(editor).not.toBeNull()
    expect(host.querySelectorAll(".git-file-stats")).toHaveLength(1)
    await click('button[title="staged.ts"]')
    expect(review()).toEqual({
      cwd: data.thread.worktreePath,
      path: "staged.ts",
      source: "staged",
    })
    await click("[data-review]")
    expect(host.querySelector("textarea")).toBe(editor)
    await click('button[title="src/new.ts"]')
    expect(setEditingFile).toHaveBeenCalledWith("C:\\worktree\\src\\new.ts")
  })
  it("expands recorded changes and paginates attachments without changing workspace tabs", async () => {
    data.thread.messages.push({
      id: "c",
      role: "assistant",
      createdAt: "2026-03-20T01:00:06Z",
      content: "Saved",
      diffs: [
        {
          path: "past.ts",
          oldText: "previous",
          newText: "revised",
          isNew: false,
          additions: 1,
          deletions: 1,
        },
      ],
      attachments: Array.from({ length: 4 }, (_, i) => ({
        type: "file",
        url: "https://example.test/notes-" + i,
        mediaType: "text/plain",
        filename: "notes-" + i,
      })),
    })
    await render("overview")
    await click('button[title="past.ts"]')
    expect(host.textContent).toContain("revised")
    expect(host.textContent).not.toContain("notes-3")
    const more = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Show 1 more"
    )
    act(() => more!.click())
    expect(
      host.querySelector('a[href="https://example.test/notes-3"]')
    ).not.toBeNull()
    expect(setWorkspaceTab).not.toHaveBeenCalled()
  })
  it("searches inside the worktree and opens matching files with Enter", async () => {
    const search = vi
      .spyOn(workspaceApi, "searchEntriesDetailed")
      .mockResolvedValue({
        entries: [
          { name: "model", path: "model", is_dir: true },
          { name: "model.ts", path: "src/model.ts", is_dir: false },
        ],
        truncated: true,
      })
    await render("files")
    const input = host.querySelector<HTMLInputElement>(
      '[aria-label="Find a file"]'
    )!
    vi.useFakeTimers()
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, "model")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(search).toHaveBeenCalledWith(data.thread.worktreePath, "model")
    expect(host.textContent).toContain("Showing partial results")
    expect(
      host.querySelector(".live-file-results img")?.getAttribute("src")
    ).toBe("/file-icons/typescript.svg")
    act(() => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      )
    })
    expect(setEditingFile).toHaveBeenCalledWith("C:\\worktree\\src\\model.ts")
  })
  it("focuses file actions from the keyboard, hides desktop-only actions in browsers and restores focus", () => {
    const noop = vi.fn()
    act(() =>
      root.render(
        <FileTreeNode
          item={{ name: "src", path: "src", type: "folder" }}
          depth={0}
          expandedPaths={new Set()}
          loadingDirectoryPaths={new Set()}
          failedDirectoryPaths={new Set()}
          toggleExpanded={noop}
          creating={null}
          renaming={null}
          onStartCreate={noop}
          onCommitCreate={noop}
          onCancelCreate={noop}
          onStartRename={noop}
          onCommitRename={noop}
          onCancelRename={noop}
          onDelete={noop}
          resolveEntryPath={(path) => "/workspace/" + path}
          relativeEntryPath={(path) => path}
        />
      )
    )
    const button = host.querySelector<HTMLButtonElement>(
      "button[aria-expanded]"
    )!
    expect(host.querySelector("img.patch-glyph")?.getAttribute("src")).toBe(
      "/file-icons/folder-src.svg"
    )
    button.focus()
    const press = (key: string, shiftKey = false) =>
      act(() => {
        document.activeElement?.dispatchEvent(
          new KeyboardEvent("keydown", { key, shiftKey, bubbles: true })
        )
      })
    press("F10", true)
    expect(document.activeElement?.textContent).toContain("Copy Relative Path")
    expect(document.querySelector('[role="menu"]')?.textContent).not.toContain(
      "Open in OS"
    )
    press("ArrowDown")
    expect(document.activeElement?.textContent).toContain("Copy Path")
    press("Escape")
    expect(document.activeElement).toBe(button)
    expect(noop).not.toHaveBeenCalled()
  })
  it("reports a Git status failure and allows a retry", async () => {
    data.gitError = "Git unavailable"
    await render("git")
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      data.gitError
    )
    await click('[role="alert"] button')
    expect(data.refresh).toHaveBeenCalledOnce()
  })
  it("can retry failed chat history without losing the folder overview", async () => {
    data.state.messageHydrationErrorsByThread.chat = "Connection closed"
    await render("overview")
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Connection closed"
    )
    expect(host.querySelector(".patch-list")).not.toBeNull()
    await click('[role="alert"] button')
    expect(data.state.hydrateThreadMessages).toHaveBeenCalledWith("chat", true)
  })
  it("renders completed steps and keeps both plan actions on their owning chat", async () => {
    const content =
      "# Review schema\n\n## Tasks\n- [x] Read schema\n- [ ] Verify callers"
    data.plans.push({ id: "plan", content, preview: content, streaming: false })
    await render("plan")
    expect(host.querySelector(".plan-status strong")?.textContent).toBe(
      "Review schema"
    )
    expect(host.querySelector(".step-count")?.textContent).toBe("1 / 2")
    expect(host.querySelectorAll('.step-list [data-done="true"]')).toHaveLength(
      1
    )
    await click("[data-workspace-plan] footer button:first-child")
    await click("[data-workspace-plan] footer button:last-child")
    expect(setPlanModalContent).toHaveBeenCalledTimes(2)
    for (const [plan] of setPlanModalContent.mock.calls) {
      expect(plan).toMatchObject({
        threadId: data.thread.id,
        content,
        sourceProposedPlan: null,
        implemented: false,
      })
    }
  })
  it.each([
    ["bypass", "Full access"],
    ["ask-on-edit", "Ask before editing"],
    ["read-only", "Read only"],
  ] as const)(
    "shows %s team permissions in the agent overview",
    async (permission, label) => {
      data.teamPermission = permission
      await render("agents")
      expect(host.textContent).toContain(`Team permissions · ${label}`)
    }
  )
  it("shows a clear fallback when the selected metric has no data", async () => {
    await render("agents")
    await click('[aria-label="Agent metric"] button:last-child')
    expect(host.textContent).toContain("No context usage reported")
    expect(host.querySelector(".run-track > span")).toBeNull()
  })
  it("allows a folderless chat to inspect activity and filter for approvals", async () => {
    await render("activity", {
      ...data.thread,
      projectPath: "",
      worktreePath: "",
    })
    expect(host.querySelectorAll(".live-activity li")).toHaveLength(2)
    const tabs = host.querySelectorAll<HTMLButtonElement>(
      '[aria-label="Filter activity"] [role="tab"]'
    )
    expect(Array.from(tabs, (tab) => tab.textContent)).toEqual([
      "All2",
      "Tools0",
      "Approvals1",
      "Errors0",
    ])
    await act(async () => tabs[2].focus())
    expect(tabs[2].getAttribute("aria-selected")).toBe("true")
    expect(host.querySelectorAll(".live-activity li")).toHaveLength(1)
    expect(host.textContent).toContain("Check permissions")
    expect(host.querySelector(".live-activity small")?.textContent).toBe(
      "Approval requested"
    )
    await act(async () => tabs[3].focus())
    expect(
      host.querySelector('.activity-feed [role="status"]')?.textContent
    ).toBe("No errors recorded.")
    await render("activity", null)
    expect(host.textContent).toContain("Choose a chat")
  })
  it("keeps repeated session exits distinct and groups the visible history by local date", async () => {
    const events = [
      {
        kind: "session.exited",
        summary: "Provider session exited",
        createdAt: "2026-03-23T12:41:08",
      },
      {
        kind: "session.exited",
        summary: "Provider session exited",
        createdAt: "2026-03-23T12:41:54",
      },
      {
        kind: "tool.updated",
        summary: "Progress",
        createdAt: "2026-03-23T12:41:55",
      },
      {
        kind: "context-window.updated",
        summary: "Context",
        createdAt: "2026-03-23T12:41:56",
      },
    ].map((event, index) => ({
      ...data.events[0],
      ...event,
      id: "session-" + index,
    }))
    data.events.push(...events)
    try {
      await render("activity")
      expect(
        host.querySelector(".activity-filters .panel-count")?.textContent
      ).toBe("4")
      expect(host.querySelectorAll(".activity-day")).toHaveLength(2)
      const recent = host.querySelector(".live-activity")!
      expect(
        Array.from(recent.querySelectorAll("time"), (node) => node.dateTime)
      ).toEqual([events[1].createdAt, events[0].createdAt])
      expect(recent.querySelector("small")).toBeNull()
      expect(recent.querySelector("strong")?.textContent).toBe(
        "Provider session exited"
      )
    } finally {
      data.events.splice(-events.length)
    }
  })
  it("keeps a hidden browser inactive, docks a terminal and avoids duplicate terminal panes", async () => {
    await render("browser")
    expect(host.querySelector('[data-browser="true"]')).not.toBeNull()
    await render("files")
    expect(
      host.querySelector('[data-browser="false"]')?.closest("[inert]")
    ).not.toBeNull()
    await click('[aria-label="Toggle terminal"]')
    expect(
      host.querySelector<HTMLElement>("[data-terminal]")?.dataset.terminal
    ).toBe(data.thread.worktreePath)
    await click("[data-terminal]")
    expect(host.querySelector("[data-terminal]")).toBeNull()
    act(() => usePreferencesStore.setState({ terminalOpen: true }))
    await render("terminal")
    expect(host.querySelector("[data-terminal]")).toBeNull()
    expect(host.textContent).toContain("Move terminal here")
  })
})
