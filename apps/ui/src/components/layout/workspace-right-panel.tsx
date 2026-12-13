import { FolderOpenIcon, GlobeIcon } from "lucide-react"
import React, { lazy, Suspense, useEffect, useRef, useState } from "react"
import { ErrorBoundary } from "@/components/error-boundary"
import { PlanListBody } from "@/components/layout/panes/plan-list-body"
import { WorkspaceOverviewCard } from "@/components/layout/workspace-overview-card"
import { WorkspaceStatusBar } from "@/components/layout/workspace-status-bar"
import { Button } from "@/components/ui/button"
import { useChatStore } from "@/lib/chat-store"
import type { EditorDiffTarget } from "@/lib/editor-diff"
import { resolveWorkspaceFilePath } from "@/lib/editor-path"
import type { SetPlanModalContent } from "@/lib/plan-modal"
import { usePreferencesStore, type WorkspaceTab } from "@/lib/preferences-store"
import {
  resolveNewThreadContext,
  resolveThreadRuntimePath,
} from "@/lib/thread-context"
import { toast } from "@/lib/toast"
import { affectUI } from "@/lib/ui-preview"
import { cn } from "@/lib/utils"
import { WorkspaceHeader, WorkspacePlaceholder } from "@/preview/live-workspace"
import type { WorkspaceFileActions } from "@/preview/live-workspace-changes"
import {
  hasNativeFolderPicker,
  openWorkspace,
  pickFolder,
} from "@/services/backend/runtime"

const BrowserWorkspace = lazy(() =>
  import("@/components/browser-preview/browser-workspace").then((module) => ({
    default: module.BrowserWorkspace,
  }))
)
const BrowserTabStrip = lazy(() =>
  import("@/components/browser-preview/browser-tab-strip").then((module) => ({
    default: module.BrowserTabStrip,
  }))
)
const DiffPanel = lazy(() =>
  import("@/components/diff-panel").then((module) => ({
    default: module.DiffPanel,
  }))
)
const WorkspaceGit = lazy(() => import("./workspace-git"))
const GitPanel = lazy(() =>
  import("@/components/git-panel").then((module) => ({
    default: module.GitPanel,
  }))
)
const ProjectFileTree = lazy(() =>
  import("@/components/file-tree/project-file-tree").then((module) => ({
    default: module.ProjectFileTree,
  }))
)

/** How long a hidden right-panel browser keeps its guest process. */
const HIDDEN_BROWSER_RELEASE_MS = 5 * 60_000

type ActiveThread = {
  id: string
  projectName?: string | null
  projectPath?: string | null
  worktreePath?: string | null
}

const TerminalPanel = lazy(() =>
  import("@/components/terminal-panel").then((module) => ({
    default: module.TerminalPanel,
  }))
)
const LiveWorkspaceOverview = lazy(
  () => import("@/preview/live-workspace-overview")
)
const LiveWorkspacePlan = lazy(() => import("@/preview/live-workspace-plan"))
const LiveWorkspaceRepoMap = lazy(
  () => import("@/preview/live-workspace-repo-map")
)
const LiveWorkspaceFiles = lazy(() => import("@/preview/live-workspace-files"))
const SystemBrowserDialog = lazy(() =>
  import("@/components/dialogs/system-browser-dialog").then((module) => ({
    default: module.SystemBrowserDialog,
  }))
)

function EmptyWorkspace({
  threadId,
  onBrowser,
}: {
  threadId: string | null
  onBrowser: () => void
}) {
  const [picking, setPicking] = useState(false)
  const [dialog, setDialog] = useState(false)
  const attach = async (path?: string) => {
    if (picking) return
    setPicking(true)
    try {
      const folder = path ? await openWorkspace(path) : await pickFolder()
      if (!folder) return
      setDialog(false)
      const { projectName, projectPath } = resolveNewThreadContext({
        selectedPath: folder,
      })
      const store = useChatStore.getState()
      if (threadId) {
        store.updateThreadContext(threadId, { projectPath, projectName })
      } else {
        store.createThread("New Chat", projectName, projectPath)
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not attach the folder."
      )
    } finally {
      setPicking(false)
    }
  }
  return (
    <div
      data-empty-workspace=""
      className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center opacity-60"
    >
      {affectUI ? (
        <span data-art="folder" aria-hidden="true" />
      ) : (
        <FolderOpenIcon
          className="size-8 text-muted-foreground/50"
          strokeWidth={1.25}
        />
      )}
      <div className="space-y-1">
        <p className="text-sm font-medium text-muted-foreground">
          {affectUI ? "Connect a folder" : "No folder / repo open"}
        </p>
        <p className="text-xs text-muted-foreground/70">
          {affectUI
            ? "Browse files, review Git changes and work in a terminal."
            : "Attach a folder to enable Files, Git and Diff. The browser works without one."}
        </p>
      </div>
      <div className="flex w-full max-w-[200px] flex-col gap-1.5">
        <Button
          size="xs"
          className="w-full gap-1.5"
          variant="outline"
          disabled={picking}
          onClick={() =>
            hasNativeFolderPicker() ? void attach() : setDialog(true)
          }
        >
          <FolderOpenIcon className="size-3.5" strokeWidth={1.5} />
          {picking ? "Choosing…" : "Attach folder"}
        </Button>
        {dialog && (
          <Suspense fallback={<LoadingView label="folders" />}>
            <SystemBrowserDialog
              open={dialog}
              onOpenChange={setDialog}
              onPathPicked={(path) => void attach(path)}
            />
          </Suspense>
        )}
        <Button
          size="xs"
          variant="ghost"
          className="w-full gap-1.5"
          onClick={onBrowser}
        >
          <GlobeIcon className="size-3.5" strokeWidth={1.5} />
          Open browser
        </Button>
      </div>
    </div>
  )
}

function WorkspaceBrowser({
  showBrowser,
  projectPath,
  threadId,
  onClose,
}: {
  showBrowser: boolean
  projectPath: string | null
  threadId: string | null
  onClose: () => void
}) {
  const [browserOpened, setBrowserOpened] = useState(false)
  useEffect(() => {
    if (showBrowser) setBrowserOpened(true)
  }, [showBrowser])
  // Keep the guest pages alive when another workspace view is selected, so a
  // quick look at Files or Git does not reload them. A guest is a whole
  // renderer process, so pages left hidden for a while are released; the
  // tabs keep their addresses.
  useEffect(() => {
    if (showBrowser || !browserOpened) return
    const timer = setTimeout(
      () => setBrowserOpened(false),
      HIDDEN_BROWSER_RELEASE_MS
    )
    return () => clearTimeout(timer)
  }, [showBrowser, browserOpened])
  const browserMounted = showBrowser || browserOpened

  if (!browserMounted) return null
  return (
    <div
      className={cn("h-full min-h-0", !showBrowser && "hidden")}
      aria-hidden={!showBrowser}
      inert={!showBrowser}
    >
      <ErrorBoundary label="Browser preview">
        <Suspense
          fallback={
            <div
              className="size-full bg-muted/20"
              aria-label="Loading browser preview"
            />
          }
        >
          <BrowserWorkspace
            projectPath={projectPath}
            threadId={threadId}
            active={showBrowser}
            onClose={onClose}
          />
        </Suspense>
      </ErrorBoundary>
    </div>
  )
}

const sourceLabels = {
  files: "Files",
  "repo-map": "Repo Map",
  git: "Git",
  diff: "Changes",
}

/** The file tree and map use relative paths. Git and Changes pass absolute paths. */
function WorkspaceSourceView({
  tab,
  projectPath,
  threadId,
  openFile,
  setEditingFile,
  review,
  select,
  initialDiff,
}: WorkspaceFileActions & {
  tab: keyof typeof sourceLabels
  threadId: string | null
  setEditingFile: (path: string) => void
  select: (tab: WorkspaceTab) => void
  initialDiff: EditorDiffTarget | undefined
}) {
  const label = sourceLabels[tab]
  const actions = { projectPath, openFile, review }
  return (
    <ErrorBoundary label={label}>
      <Suspense fallback={<LoadingView label={label} />}>
        {tab === "repo-map" && (
          <LiveWorkspaceRepoMap threadId={threadId} {...actions} />
        )}
        {tab === "files" &&
          (affectUI ? (
            <LiveWorkspaceFiles {...actions} openGit={() => select("git")} />
          ) : (
            <div className="h-full overflow-y-auto p-2">
              <ProjectFileTree
                projectPath={projectPath}
                defaultOpen
                onFileSelect={openFile}
              />
            </div>
          ))}
        {tab === "git" &&
          (affectUI ? (
            <WorkspaceGit
              cwd={projectPath}
              threadId={threadId}
              openFile={setEditingFile}
              openFiles={() => select("files")}
            />
          ) : (
            <GitPanel cwd={projectPath} appMode="agent" />
          ))}
        {tab === "diff" && (
          <DiffPanel
            open
            onClose={() => select("overview")}
            cwd={projectPath}
            threadId={threadId}
            initialDiff={initialDiff}
            onOpenGit={affectUI ? () => select("git") : undefined}
            reviewMode={affectUI ? "expandable" : undefined}
            onOpenFile={affectUI ? setEditingFile : undefined}
          />
        )}
      </Suspense>
    </ErrorBoundary>
  )
}

/** Workspace actions follow the focused pane, including its worktree. */
export const WorkspaceRightPanel = React.memo(function WorkspaceRightPanel({
  rightSidebarOpen,
  setRightSidebarOpen,
  rightSidebarWidth,
  onResizeStart,
  isResizingRight,
  workspaceTab,
  setWorkspaceTab,
  activeThread,
  setPlanModalContent,
  setEditingFile,
}: {
  rightSidebarOpen: boolean
  setRightSidebarOpen: (open: boolean) => void
  rightSidebarWidth: number
  onResizeStart: (e: React.MouseEvent) => void
  isResizingRight: boolean
  workspaceTab: WorkspaceTab
  setWorkspaceTab: (tab: WorkspaceTab) => void
  activeThread: ActiveThread | null
  setPlanModalContent: SetPlanModalContent
  setEditingFile: (path: string) => void
}) {
  const threadId = activeThread?.id ?? null
  const projectPath = resolveThreadRuntimePath(activeThread)
  const tab =
    !affectUI &&
    (workspaceTab === "agents" ||
      workspaceTab === "activity" ||
      workspaceTab === "repo-map")
      ? "overview"
      : workspaceTab
  const [initialDiff, setInitialDiff] = useState<EditorDiffTarget>()
  useEffect(() => {
    // Keep a pending selection until the controlled workspace tab has changed.
    setInitialDiff((selection) =>
      tab === "diff" && selection?.cwd === projectPath ? selection : undefined
    )
  }, [tab, projectPath])
  const openFile = (path: string) => {
    if (projectPath) setEditingFile(resolveWorkspaceFilePath(projectPath, path))
  }
  const review = (target: EditorDiffTarget) => {
    setInitialDiff(target)
    setWorkspaceTab("diff")
  }
  const [dock, setDock] = useState(false)
  const inlineTerminal = usePreferencesStore((state) => state.terminalOpen)
  const fullTerminal = tab === "terminal"
  const previousView = useRef<WorkspaceTab>("overview")
  useEffect(() => {
    if (!fullTerminal) previousView.current = tab
  }, [tab, fullTerminal])
  const select = (next: WorkspaceTab) => {
    if (next === "terminal") {
      setDock(false)
      if (inlineTerminal)
        usePreferencesStore.getState().set("terminalOpen", false)
    }
    setWorkspaceTab(next)
  }
  const showTerminal =
    rightSidebarOpen && !inlineTerminal && (fullTerminal || dock)
  const browserView = tab === "browser"
  const showBrowser = browserView && rightSidebarOpen
  const summary =
    affectUI && (tab === "overview" || tab === "agents" || tab === "activity")
  const chatOnly = tab === "agents" || tab === "activity"
  const folderRequired = !(
    browserView ||
    tab === "plan" ||
    chatOnly ||
    (summary && threadId)
  )

  return (
    <aside
      data-workspace-panel=""
      data-live-workspace={affectUI ? "" : undefined}
      style={{
        width: rightSidebarOpen ? rightSidebarWidth : 0,
        marginLeft: rightSidebarOpen ? 0 : -8,
        opacity: rightSidebarOpen ? 1 : 0,
        transform: rightSidebarOpen ? "translateX(0px)" : "translateX(8px)",
      }}
      className={cn(
        "relative flex min-w-0 shrink-0 flex-col overflow-hidden rounded-xl border bg-sidebar shadow-[0_18px_50px_-32px_rgba(0,0,0,0.9)]",
        isResizingRight
          ? "transition-none"
          : rightSidebarOpen
            ? "transition-[width,margin-left,opacity,transform] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            : "transition-[width,margin-left,opacity,transform] duration-150 ease-in motion-reduce:transition-none",
        rightSidebarOpen
          ? "border-border/40"
          : "pointer-events-none border-transparent"
      )}
      aria-hidden={!rightSidebarOpen}
      inert={!rightSidebarOpen}
    >
      {/* Resize handle */}
      <div
        onMouseDown={onResizeStart}
        className={cn(
          "absolute top-0 bottom-0 left-0 z-10 w-1 cursor-ew-resize transition-colors",
          isResizingRight ? "bg-primary" : "hover:bg-primary/50"
        )}
      />

      <WorkspaceHeader
        open={rightSidebarOpen}
        tab={tab}
        select={select}
        close={() => setRightSidebarOpen(false)}
        cwd={projectPath}
        threadId={threadId}
        browserTabs={
          browserView && (
            <Suspense fallback={null}>
              <BrowserTabStrip />
            </Suspense>
          )
        }
        docked={dock}
        toggleTerminal={
          inlineTerminal
            ? undefined
            : () => {
                if (projectPath) setDock(!dock)
                else select("terminal")
              }
        }
      />

      <div
        className={cn(
          "min-h-0 overflow-hidden",
          fullTerminal && projectPath && !inlineTerminal ? "hidden" : "flex-1"
        )}
      >
        {!projectPath && folderRequired && (
          <EmptyWorkspace
            threadId={threadId}
            onBrowser={() => select("browser")}
          />
        )}
        {chatOnly && !threadId && (
          <WorkspacePlaceholder tab={tab}>
            Choose a chat to see{" "}
            {tab === "agents" ? "its agents" : "its activity"}.
          </WorkspacePlaceholder>
        )}
        {rightSidebarOpen && summary && threadId && (
          <ErrorBoundary label="Workspace overview">
            <Suspense fallback={<LoadingView label="workspace" />}>
              <LiveWorkspaceOverview
                key={threadId}
                tab={tab}
                projectPath={projectPath}
                threadId={threadId}
                setWorkspaceTab={select}
                review={review}
                openFile={openFile}
                emptyFolder={
                  <EmptyWorkspace
                    threadId={threadId}
                    onBrowser={() => select("browser")}
                  />
                }
              />
            </Suspense>
          </ErrorBoundary>
        )}
        {!affectUI && tab === "overview" && projectPath && (
          <ErrorBoundary label="Overview">
            <div className="h-full overflow-y-auto">
              <WorkspaceOverviewCard
                projectPath={projectPath}
                threadId={threadId}
                isWorktree={!!activeThread?.worktreePath}
                active={rightSidebarOpen}
                setWorkspaceTab={select}
              />
            </div>
          </ErrorBoundary>
        )}
        {rightSidebarOpen && tab === "plan" && (
          <div className="h-full" data-workspace-plans="">
            {affectUI ? (
              <ErrorBoundary label="Plans">
                <Suspense fallback={<LoadingView label="plans" />}>
                  <LiveWorkspacePlan
                    key={threadId}
                    threadId={threadId}
                    setPlanModalContent={setPlanModalContent}
                  />
                </Suspense>
              </ErrorBoundary>
            ) : (
              <PlanListBody
                threadId={threadId}
                setPlanModalContent={setPlanModalContent}
              />
            )}
          </div>
        )}
        {rightSidebarOpen &&
          projectPath &&
          (tab === "repo-map" ||
            tab === "files" ||
            tab === "git" ||
            tab === "diff") && (
            <WorkspaceSourceView
              key={projectPath + ":" + tab}
              tab={tab}
              projectPath={projectPath}
              threadId={threadId}
              openFile={openFile}
              setEditingFile={setEditingFile}
              review={review}
              select={select}
              initialDiff={initialDiff}
            />
          )}
        {projectPath && fullTerminal && inlineTerminal && (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-xs text-muted-foreground">
            The terminal is open below the chat.
            <Button
              size="sm"
              variant="outline"
              onClick={() => select("terminal")}
            >
              Move terminal here
            </Button>
          </div>
        )}
        <WorkspaceBrowser
          projectPath={projectPath}
          threadId={threadId}
          showBrowser={showBrowser}
          onClose={() => setWorkspaceTab("overview")}
        />
      </div>

      {showTerminal && projectPath && (
        <div
          className={
            fullTerminal
              ? "min-h-0 flex-1"
              : "h-[30%] min-h-24 shrink-0 border-t"
          }
          data-workspace-terminal={fullTerminal ? "full" : "dock"}
        >
          <ErrorBoundary label="Terminal">
            <Suspense fallback={<LoadingView label="terminal" />}>
              <TerminalPanel
                cwd={projectPath}
                threadId={threadId}
                open
                mode="agent"
                variant="fill"
                workspace={affectUI}
                onExpand={
                  affectUI && !fullTerminal
                    ? () => select("terminal")
                    : undefined
                }
                onClose={() => {
                  setDock(false)
                  if (fullTerminal) select(previousView.current)
                }}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      )}
      {/* Status bar — the panel follows the focused chat, so the workspace it
          is bound to (+ a live git summary) lives down here where the space
          was going unused, instead of competing with the tabs up top. */}
      {activeThread?.projectName && projectPath && (
        <WorkspaceStatusBar
          projectName={activeThread.projectName}
          projectPath={projectPath}
          isWorktree={!!activeThread.worktreePath}
          active={rightSidebarOpen}
        />
      )}
    </aside>
  )
})

function LoadingView({ label }: { label: string }) {
  return (
    <p role="status" className="p-4 text-xs text-muted-foreground">
      Loading {label}…
    </p>
  )
}
