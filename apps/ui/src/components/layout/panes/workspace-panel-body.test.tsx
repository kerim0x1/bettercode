// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { usePanes } from "@/hooks/use-panes"
import type { EditorDiffTarget } from "@/lib/editor-diff"
import { Pane, type PaneChatBag } from "./pane"

const data = vi.hoisted(() => ({
  activeThreadId: "a",
  threads: [],
  pinThread: vi.fn(),
  unpinThread: vi.fn(),
  setActiveThread: vi.fn(),
  openFile: vi.fn(),
}))
vi.mock("@/lib/chat-store", () => ({
  useChatStore: Object.assign(
    (select: (state: typeof data) => unknown) => select(data),
    { getState: () => data }
  ),
  useThreadMetaById: (id: string) =>
    id
      ? {
          id,
          worktreePath: "C:\\worktree-" + id,
          projectPath: "C:\\repo-" + id,
        }
      : null,
}))
vi.mock("@/lib/preferences-store", () => {
  const state = { appMode: "agent" }
  return {
    usePreferencesStore: Object.assign(
      (select: (prefs: typeof state) => unknown) => select(state),
      { getState: () => state }
    ),
  }
})
vi.mock("@/lib/ui-preview", () => ({ affectUI: true }))
vi.mock("@/lib/thread-create", () => ({ createEmptyThreadForTab: vi.fn() }))
vi.mock("@/lib/composer-settings", () => ({
  snapshotComposerModelSettings: vi.fn(),
}))
vi.mock("@/lib/chat-list-nav", () => ({ setChatJumpAvailable: vi.fn() }))
vi.mock("@/components/layout/chat-column", () => ({ ChatColumn: () => null }))
vi.mock("./pane-tab-bar", () => ({ PaneTabBar: () => null }))
vi.mock("./plan-list-body", () => ({ PlanListBody: () => null }))
vi.mock("@/components/terminal-panel", () => ({ TerminalPanel: () => null }))
vi.mock("@/components/file-tree/project-file-tree", () => ({
  ProjectFileTree: () => null,
}))
vi.mock("@/components/git-panel", () => ({
  GitPanel: ({
    cwd,
    onOpenChange,
  }: {
    cwd: string
    onOpenChange: (
      path: string,
      source: EditorDiffTarget["source"] | null
    ) => void
  }) => (
    <div data-git={cwd}>
      <textarea />
      <button data-staged onClick={() => onOpenChange("staged.ts", "staged")} />
      <button data-new onClick={() => onOpenChange("src/new.ts", null)} />
      <button data-folder onClick={() => onOpenChange("src/", null)} />
    </div>
  ),
}))
vi.mock("@/preview/live-workspace-files", () => ({
  default: ({
    projectPath,
    review,
  }: {
    projectPath: string
    review: (target: EditorDiffTarget) => void
  }) => (
    <button
      data-files={projectPath}
      onClick={() =>
        review({ cwd: projectPath, path: "mixed.ts", source: "unstaged" })
      }
    />
  ),
}))
vi.mock("@/components/diff-panel", () => ({
  DiffPanel: ({
    threadId,
    fileTarget,
    initialDiff,
    reviewMode,
    onClose,
    onOpenGit,
  }: {
    threadId: string
    fileTarget?: EditorDiffTarget
    initialDiff?: EditorDiffTarget
    reviewMode: string
    onClose: () => void
    onOpenGit?: () => void
  }) => (
    <div
      data-thread={threadId}
      data-review={JSON.stringify(fileTarget ?? initialDiff)}
      data-mode={reviewMode}
    >
      <button data-close onClick={onClose} />
      {onOpenGit && <button data-open-git onClick={onOpenGit} />}
    </div>
  ),
}))

describe("agent pane review", () => {
  let controller: ReturnType<typeof usePanes>
  let root: Root
  let host: HTMLDivElement
  const active = () =>
    controller.paneLayout.panes.find(
      (p) => p.id === controller.paneLayout.activePaneId
    )!
  function Harness() {
    controller = usePanes()
    const pane = active()
    return (
      <Pane
        key={pane.id}
        pane={pane}
        isActive
        canClose
        chatBag={{ setEditingFile: data.openFile } as unknown as PaneChatBag}
        onActivate={() => controller.setActivePane(pane.id)}
        onClose={() => controller.closePane(pane.id)}
        onSelectTab={(id) => controller.setActiveTab(pane.id, id)}
        onCloseTab={(id) => controller.closeTab(pane.id, id)}
        onAddTab={(kind) => controller.addTab(pane.id, kind)}
      />
    )
  }
  async function run(action: () => void) {
    await act(async () => action())
    await act(async () => vi.dynamicImportSettled())
  }
  const click = (selector: string) =>
    run(() => host.querySelector<HTMLButtonElement>(selector)!.click())
  const review = () => host.querySelector<HTMLElement>("[data-review]")!.dataset
  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    data.setActiveThread.mockImplementation((id: string) => {
      data.activeThreadId = id
    })
    data.activeThreadId = "a"
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
    await run(() => root.render(<Harness />))
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })
  it("reviews the active chat's staged file without losing a draft, including after a split", async () => {
    const first = active()
    await run(() => controller.openThreadOnPane("b", "B", first.id, "into"))
    await run(() => controller.setActiveTab(first.id, first.activeTabId))
    await run(() => controller.addTab(first.id, "git"))
    const editor = host.querySelector("textarea")!
    editor.value = "Work in progress"
    await click("[data-staged]")
    expect(review()).toMatchObject({ thread: "a", mode: "dialog" })
    expect(JSON.parse(review().review!)).toEqual({
      cwd: "C:\\worktree-a",
      path: "staged.ts",
      source: "staged",
    })
    await click("[data-close]")
    expect(host.querySelector("textarea")?.value).toBe("Work in progress")
    await click("[data-new]")
    expect(data.openFile).toHaveBeenCalledWith("C:\\worktree-a\\src\\new.ts")
    await run(() =>
      controller.moveTabToPane(
        first.id,
        active().activeTabId,
        first.id,
        "right"
      )
    )
    expect(active().primaryThreadId).toBe("a")
    expect(controller.paneLayout.panes[0]?.primaryThreadId).toBe("b")
    expect(host.querySelector("[data-git]")?.getAttribute("data-git")).toBe(
      "C:\\worktree-a"
    )
  })
  it("navigates from Git folders to Files, Changes, then the existing Git tab in the same pane", async () => {
    await run(() => controller.addTab(active().id, "git"))
    const gitId = active().activeTabId
    await click("[data-folder]")
    await click("[data-files]")
    expect(review()).toMatchObject({ thread: "a", mode: "expandable" })
    expect(JSON.parse(review().review!)).toEqual({
      cwd: "C:\\worktree-a",
      path: "mixed.ts",
      source: "unstaged",
    })
    const diffId = active().activeTabId
    await click("[data-open-git]")
    expect(active().activeTabId).toBe(gitId)
    await run(() => controller.setActiveTab(active().id, diffId))
    expect(host.querySelector("[data-review]")).toBeNull()
    await click("[data-close]")
    expect(active().tabs.find((t) => t.id === active().activeTabId)?.kind).toBe(
      "chat"
    )
  })
})
