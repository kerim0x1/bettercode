// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatMessage } from "@betterc0de/schema"
import { WorkspaceRightPanel } from "@/components/layout/workspace-right-panel"
import { FileTreeNode } from "@/components/file-tree/file-tree-node"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { PlanEntry } from "@/hooks/use-chat-streaming-state"
import type { EditorDiffTarget } from "@/lib/editor-diff"
import { usePreferencesStore, type WorkspaceTab } from "@/lib/preferences-store"
import * as workspaceApi from "@/services/backend/workspaceApi"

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
    gitError: "",
    refresh: vi.fn(),
    plans: [] as PlanEntry[],
  }
})

vi.mock("@/lib/ui-preview", () => ({ affectUI: true, demoAvailable: false }))
vi.mock("@/lib/workspace-git-store", () => ({
  useWorkspaceGit: () => ({
    isRepo: data.gitError ? null : true,
    status: data.gitError ? null : data.gitStatus,
    diffStats: { byFile: { "mixed.ts": { additions: 4, deletions: 2 } } },
    error: data.gitError || null,
    refresh: data.refresh,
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
  useLiveOrchestration: () => ({ session: null }),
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
    data.plans.length = 0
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
    const filter = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Approvals"
    )
    act(() => filter!.click())
    expect(host.querySelectorAll(".live-activity li")).toHaveLength(1)
    expect(host.textContent).toContain("Check permissions")
    expect(host.querySelector(".live-activity small")?.textContent).toBe(
      "Approval requested"
    )
    await render("activity", null)
    expect(host.textContent).toContain("Choose a chat")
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
