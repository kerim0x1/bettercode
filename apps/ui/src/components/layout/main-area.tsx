import { lazy, Suspense, useEffect, useState, type CSSProperties } from "react"
import { FolderOpenIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { useDemo } from "@/preview/demo"
import { affectUI } from "@/lib/ui-preview"
import { useChatStore, type ThreadMeta } from "@/lib/chat-store"
import { useThreadMessageCount } from "@/lib/chat/thread-derived"
import { useConsoleLogStore } from "@/lib/console-log-store"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import { clampEditorChatPanelWidth } from "@/lib/editor-layout"
import type { MainAreaProps } from "@/hooks/use-app-shell-bundles"
import { Button } from "@/components/ui/button"
import { ChatColumn } from "@/components/layout/chat-column"
import { PaneGrid } from "@/components/layout/panes/pane-grid"

const EditorModeSplitView = lazy(() =>
  import("@/components/layout/editor-mode-split-view").then((module) => ({
    default: module.EditorModeSplitView,
  }))
)
const ChatWorkbenchPanel = lazy(() =>
  import("@/components/layout/chat-workbench-panel").then((module) => ({
    default: module.ChatWorkbenchPanel,
  }))
)
const MultiAgentSwarmView = lazy(() =>
  import("@/components/layout/multi-agent-swarm-view").then((module) => ({
    default: module.MultiAgentSwarmView,
  }))
)
const ConsolePanel = lazy(() =>
  import("@/components/layout/console-panel").then((module) => ({
    default: module.ConsolePanel,
  }))
)
const AgentTerminal = lazy(() =>
  import("@/components/layout/agent-terminal-diff").then((module) => ({
    default: module.AgentTerminal,
  }))
)
const DesignModeSurface = lazy(() =>
  import("@/components/layout/design-mode-surface").then((module) => ({
    default: module.DesignModeSurface,
  }))
)
const SampleGrid = lazy(() =>
  import("@/preview/sample-grid").then((module) => ({
    default: module.SampleGrid,
  }))
)

/**
 * The `<main>` content area: editor split-view in editor mode, then the
 * chat column(s) — a single {@link ChatColumn} in normal mode, or several
 * editor chats stacked vertically (`splitTabIds` drives which tabs render).
 * Console panel + modals hang off the bottom / sibling slot.
 *
 * Each `ChatColumn` subscribes to its own thread's messages + streaming
 * state via its `threadId` prop, so split columns update independently as
 * their respective threads stream.
 */
export function MainArea(props: MainAreaProps) {
  const {
    wsReady: _wsReady,
    appMode,
    activeThread,
    activeThreadId,
    sidebarOpen,
    setSidebarOpen,
    minimalChat,
    chatPanelWidth,
    setChatPanelWidth,
    // Editor mode
    handleInlineEdit,
    providers,
    selectedModel,
    selectedProviderId,
    setSelectedModel,
    setSelectedProviderId,
    setContextWindow,
    terminalOpen,
    setTerminalOpen,
    diffOpen,
    setDiffOpen,
    // Chat toolbar
    setConfirmAction,
    // Composer tabs
    composerTabs,
    activeComposerTab,
    setActiveComposerTab,
    closeComposerTab,
    addComposerTab,
    maxComposerTabs,
    splitTabIds,
    splitMode,
    maxSplit,
    enterSplitMode,
    exitSplitMode,
    addTabToSplit,
    removeTabFromSplit,
    addSplitColumn,
    reorderTab,
    insertIntoSplit,
    // Panes (agent-mode grid)
    paneLayout,
    closePane,
    setActivePane,
    addTab,
    setActiveTab,
    closeTab,
    moveTabToPane,
    openThreadOnPane,
    setEditingFile,
    // Chat transcript
    swarmActive,
    handleSubmit,
    setPlanModalContent,
    chatMode,
    selectedProvider,
    // Input area
    thinkingMode,
    setThinkingMode,
    specialMode,
    permissionLevel,
    deepgram,
    composerProps,
    // Console panel
    consolePanelOpen,
    consolePanelHeight,
    setConsolePanelHeight,
    setConsolePanelOpen,
    setSystemBrowserOpen,
    setSystemBrowserIntent,
  } = props
  const demo = useDemo((s) => s.enabled) && !activeThreadId

  const activeTabIds: string[] =
    splitMode && splitTabIds && splitTabIds.length > 0
      ? splitTabIds
      : [activeComposerTab]

  const consolePanel = consolePanelOpen ? (
    <ConsolePanelSlot
      consolePanelHeight={consolePanelHeight}
      setConsolePanelHeight={setConsolePanelHeight}
      setConsolePanelOpen={setConsolePanelOpen}
      activeThread={activeThread}
      selectedModel={selectedModel}
    />
  ) : null

  const renderColumn = (tabId: string) => {
    const tab = composerTabs.find((t: { id: string }) => t.id === tabId)
    if (!tab) return null
    const isActive = tabId === activeComposerTab
    return (
      <ChatColumn
        key={tabId}
        tabId={tabId}
        threadId={tab.threadId}
        isActive={isActive}
        onActivate={() => {
          setActiveComposerTab(tabId)
          if (tab.threadId) {
            useChatStore.getState().setActiveThread(tab.threadId)
          }
        }}
        appMode={appMode}
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        minimalChat={minimalChat}
        chatMode={chatMode}
        handleSubmit={handleSubmit}
        setConfirmAction={setConfirmAction}
        setPlanModalContent={setPlanModalContent}
        selectedProvider={selectedProvider}
        selectedModel={selectedModel}
        thinkingMode={thinkingMode}
        specialMode={specialMode}
        permissionLevel={permissionLevel}
        deepgram={deepgram}
        composerProps={composerProps}
        terminalOpen={terminalOpen}
        setTerminalOpen={setTerminalOpen}
        diffOpen={diffOpen}
        setDiffOpen={setDiffOpen}
      />
    )
  }

  // The one chat container editor and design share.
  const renderChatWorkbenchPanel = (frame: {
    className?: string
    style?: CSSProperties
  }) => (
    <Suspense fallback={null}>
      <ChatWorkbenchPanel
        className={frame.className}
        style={frame.style}
        mode={appMode === "design" ? "design" : "editor"}
        minimalChat={minimalChat}
        activeThread={activeThread}
        setConfirmAction={setConfirmAction}
        tabs={{
          composerTabs,
          activeComposerTab,
          setActiveComposerTab,
          closeComposerTab,
          splitTabIds,
          splitMode,
          maxSplit,
          enterSplitMode,
          exitSplitMode,
          addTabToSplit,
          removeTabFromSplit,
          reorderTab,
          addComposerTab,
          addSplitColumn,
          maxComposerTabs,
        }}
        activeTabIds={activeTabIds}
        splitMode={Boolean(splitMode)}
        insertIntoSplit={insertIntoSplit}
        renderColumn={renderColumn}
      >
        {consolePanel}
      </ChatWorkbenchPanel>
    </Suspense>
  )

  // Shared prop set for every pane's ChatColumn — passed as one object through
  // PaneGrid → Pane → ChatColumn (avoids re-drilling ~35 props per layer).
  const chatBag = {
    appMode,
    showInlinePanels: false,
    sidebarOpen,
    setSidebarOpen,
    minimalChat,
    chatMode,
    handleSubmit,
    setConfirmAction,
    setPlanModalContent,
    selectedProvider,
    selectedModel,
    thinkingMode,
    specialMode,
    permissionLevel,
    deepgram,
    composerProps,
    setEditingFile,
    terminalOpen,
    setTerminalOpen,
    diffOpen,
    setDiffOpen,
  }

  const isEditorMode = appMode === "editor"
  const isDesignMode = appMode === "design"
  const editorProjectPath = isEditorMode
    ? resolveThreadRuntimePath(activeThread)
    : null
  const isEditorWithoutWorkspace = isEditorMode && !editorProjectPath
  const editorChatPanelWidth = clampEditorChatPanelWidth(chatPanelWidth)

  if (isDesignMode) {
    return (
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
        <Suspense fallback={null}>
          <DesignModeSurface
            providers={providers}
            activeThreadId={activeThreadId}
            renderChatPanel={renderChatWorkbenchPanel}
          />
        </Suspense>
      </main>
    )
  }

  if (isEditorWithoutWorkspace) {
    // Framed like the workbench below, so the sidebar card keeps its gap.
    return (
      <main className="editor-workbench flex min-w-0 flex-1 overflow-hidden bg-sidebar p-2">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/40 bg-background">
          <EditorWorkspaceEmptyCanvas
            onOpenWorkspace={() => {
              setSystemBrowserIntent("editor-open-folder")
              setSystemBrowserOpen(true)
            }}
          />
        </div>
      </main>
    )
  }

  return (
    <main
      className={cn(
        "flex min-w-0 flex-1 bg-background",
        isEditorMode
          ? "editor-workbench flex-row overflow-hidden bg-sidebar p-2"
          : "flex-col"
      )}
    >
      {isEditorMode && (
        <Suspense fallback={null}>
          <EditorModeSplitView
            projectPath={editorProjectPath ?? ""}
            handleInlineEdit={handleInlineEdit}
            providers={providers}
            selectedModel={selectedModel}
            selectedProviderId={selectedProviderId}
            thinkingMode={thinkingMode}
            setSelectedModel={setSelectedModel}
            setSelectedProviderId={setSelectedProviderId}
            setContextWindow={setContextWindow}
            setThinkingMode={setThinkingMode}
            diffOpen={diffOpen}
            setDiffOpen={setDiffOpen}
            chatPanelWidth={editorChatPanelWidth}
            setChatPanelWidth={setChatPanelWidth}
          />
        </Suspense>
      )}

      {/* ═══════ CHAT UI ═══════ */}
      {isEditorMode && !swarmActive ? (
        renderChatWorkbenchPanel({
          style: {
            width: `min(${editorChatPanelWidth}px, calc(100% - 308px))`,
            minWidth: 280,
          },
        })
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Chat area — swarm grid or agent pane grid */}
          {swarmActive ? (
            <Suspense fallback={null}>
              <MultiAgentSwarmView providers={providers} />
            </Suspense>
          ) : demo ? (
            <Suspense fallback={null}>
              <SampleGrid chatBag={chatBag} />
            </Suspense>
          ) : (
            <PaneGrid
              layout={paneLayout}
              chatBag={chatBag}
              setActivePane={setActivePane}
              closePane={closePane}
              setActiveTab={setActiveTab}
              closeTab={closeTab}
              addTab={addTab}
              moveTabToPane={moveTabToPane}
              openThreadOnPane={openThreadOnPane}
            />
          )}

          {/* The panes' columns leave their inline panels off, so the
              terminal sits once under the whole grid, in the active
              thread's folder. */}
          {appMode === "agent" && !swarmActive && !demo && (
            <AgentTerminalSlot
              threadId={activeThreadId}
              projectPath={resolveThreadRuntimePath(activeThread)}
              open={terminalOpen}
              onClose={() => setTerminalOpen(false)}
            />
          )}

          {consolePanel}
        </div>
      )}
      {/* end chat column */}
    </main>
  )
}

/**
 * Keeps the lazy `agent-terminal-diff` chunk off the cold-start path while the
 * bottom terminal starts closed. Once opened, it stays mounted while hidden so
 * live shell sessions survive toggling it.
 */
function AgentTerminalSlot({
  threadId,
  projectPath,
  open,
  onClose,
}: {
  threadId: string | null
  projectPath: string | null | undefined
  open: boolean
  onClose: () => void
}) {
  const [mounted, setMounted] = useState(open)
  useEffect(() => {
    if (open) setMounted(true)
  }, [open])
  if (!mounted) return null
  return (
    <Suspense fallback={null}>
      <AgentTerminal
        threadId={threadId}
        projectPath={projectPath}
        open={open}
        onClose={onClose}
      />
    </Suspense>
  )
}

/**
 * The console panel with its live inputs. The log stream and the message
 * count are read here, so a flushed log batch or a new message re-renders the
 * panel, not the main area.
 */
function ConsolePanelSlot({
  consolePanelHeight,
  setConsolePanelHeight,
  setConsolePanelOpen,
  activeThread,
  selectedModel,
}: {
  consolePanelHeight: number
  setConsolePanelHeight: (height: number) => void
  setConsolePanelOpen: (open: boolean) => void
  activeThread: ThreadMeta | null
  selectedModel: string
}) {
  const consoleLogs = useConsoleLogStore((s) => s.logs)
  const setConsoleLogs = useConsoleLogStore((s) => s.setLogs)
  const consoleTab = useConsoleLogStore((s) => s.tab)
  const setConsoleTab = useConsoleLogStore((s) => s.setTab)
  const messageCount = useThreadMessageCount(activeThread?.id ?? null)
  return (
    <Suspense fallback={null}>
      <ConsolePanel
        consolePanelHeight={consolePanelHeight}
        setConsolePanelHeight={setConsolePanelHeight}
        consolePanelOpen
        setConsolePanelOpen={setConsolePanelOpen}
        consoleTab={consoleTab}
        setConsoleTab={setConsoleTab}
        consoleLogs={consoleLogs}
        setConsoleLogs={setConsoleLogs}
        activeThread={activeThread}
        selectedModel={selectedModel}
        messageCount={messageCount}
      />
    </Suspense>
  )
}

function EditorWorkspaceEmptyCanvas({
  onOpenWorkspace,
}: {
  onOpenWorkspace: () => void
}) {
  return (
    <div
      data-empty-editor=""
      className="flex min-h-0 flex-1 items-center justify-center bg-background px-6"
    >
      <div className="flex w-full max-w-[420px] flex-col items-center text-center">
        {affectUI ? (
          <span data-art="folder" aria-hidden="true" />
        ) : (
          <div className="mb-4 flex size-10 items-center justify-center rounded-md border border-sidebar-border/70 bg-sidebar-accent/35 text-sidebar-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
            <FolderOpenIcon className="size-4" strokeWidth={1.75} />
          </div>
        )}
        <h2 className="mt-2 text-lg font-semibold tracking-normal text-sidebar-foreground">
          Explore your workspace
        </h2>
        <p className="mt-2 max-w-[360px] text-xs leading-5 text-muted-foreground">
          Open a folder to see its Repo Map, search files and review changes in
          Git.
        </p>
        <div className="mt-5">
          <Button
            type="button"
            size="sm"
            className="h-8 gap-2 rounded-md px-3 text-xs"
            onClick={onOpenWorkspace}
          >
            <FolderOpenIcon className="size-3.5" />
            Open Workspace
          </Button>
        </div>
      </div>
    </div>
  )
}
