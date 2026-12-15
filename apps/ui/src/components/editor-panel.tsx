import "@/preview/live-changes.css"
import "./editor/editor-chrome.css"
import { FileGlyph } from "@/preview/patch-ui"
import { runEditorSave } from "@/lib/editor-save"
import { copyText } from "@/lib/clipboard"
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { createPortal } from "react-dom"
import { useChatStore, getThreadStream } from "@/lib/chat-store"
import { readFile } from "@/services/backend/workspaceApi"
import { HttpError } from "@/lib/errors/types"
import { createLogger } from "@/lib/logger"
import { relativeEditorPath, resolveWorkspaceFilePath } from "@/lib/editor-path"
import {
  buildEditorBreadcrumbSegments,
  shouldShowEditorBreadcrumbs,
} from "@/lib/editor-breadcrumbs"
import { confirmCloseDirtyEditorTabs } from "@/lib/editor-close-confirmation"
import { dispatchEditorRevealFile } from "@/lib/editor-reveal-event"
import {
  EDITOR_FILE_ACTIVATE_EVENT,
  EDITOR_PREVIEW_TOGGLE_EVENT,
} from "@/lib/preview-events"
import { previewTabLabel } from "./browser-preview/url"
import { cn } from "@/lib/utils"
import { affectUI } from "@/lib/ui-preview"
import {
  PositionedContextMenu,
  type ContextMenuPosition,
} from "@/preview/affect/context-menu"
import { editorDiffLabel } from "@/lib/editor-diff"
import { usePreferencesStore } from "@/lib/preferences-store"

// M11: route catches through the shared logger so failures land in the error
// log store (visible in DevPanel), not just the browser console.
const log = createLogger("editor-panel")
import {
  useEditorStore,
  type EditorSelectionContext,
  type EditorTab,
} from "@/lib/editor-store"
import { useVisibilityInterval } from "@/hooks/use-visibility-interval"
import type {
  InlineEditRequest,
  InlineEditProvider,
} from "@/components/monaco-editor-wrapper"

// [PERF] Monaco (~4 MB) and BrowserPreview (~2 KLOC + iframe sandbox) are deferred
// until a tab is actually open. Type-only imports above stay eager (erased at build).
const loadMonacoEditorWrapper = () =>
  import("@/components/monaco-editor-wrapper").then((m) => ({
    default: m.MonacoEditorWrapper,
  }))
const MonacoEditorWrapper = lazy(loadMonacoEditorWrapper)
const BrowserPreviewPanel = lazy(() =>
  import("@/components/browser-preview-panel").then((m) => ({
    default: m.BrowserPreviewPanel,
  }))
)
const FilePreview = lazy(() =>
  import("@/components/editor/file-preview").then((m) => ({
    default: m.FilePreview,
  }))
)
const DiffPanel = lazy(() =>
  import("@/components/diff-panel").then((module) => ({
    default: module.DiffPanel,
  }))
)
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CopyIcon,
  CopyXIcon,
  FileCheckIcon,
  FolderOpenIcon,
  XIcon,
  type LucideIcon,
  GlobeIcon,
  PinIcon,
  PinOffIcon,
  PanelsTopLeftIcon,
  SaveIcon,
  SlidersHorizontalIcon,
  WrapTextIcon,
  SquareXIcon,
  SplitSquareHorizontalIcon,
  TriangleAlertIcon,
} from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
import { CodebaseOverview } from "@/components/editor/codebase-overview"
import {
  buildCodeOutline,
  selectCurrentOutlinePath,
  type CodeOutlineItem,
} from "@/lib/code-outline"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  countEditorDiagnostics,
  selectAllEditorDiagnostics,
  useEditorDiagnosticsStore,
} from "@/lib/editor-diagnostics-store"

const SPLIT_PRIMARY_DEFAULT_PERCENT = 50
const SPLIT_PRIMARY_MIN_PERCENT = 25
const SPLIT_PRIMARY_MAX_PERCENT = 75
const SPLIT_PRIMARY_KEYBOARD_STEP = 5

function clampSplitPrimaryPercent(value: number): number {
  return Math.min(
    SPLIT_PRIMARY_MAX_PERCENT,
    Math.max(SPLIT_PRIMARY_MIN_PERCENT, value)
  )
}

export function EditorPanel({
  projectPath,
  onInlineEdit,
  inlineEditProviders,
  inlineEditSelectedModelId,
  inlineEditSelectedProviderId,
  onInlineEditModelChange,
}: {
  projectPath?: string | null
  onInlineEdit?: (request: InlineEditRequest) => void | Promise<void>
  inlineEditProviders?: InlineEditProvider[]
  inlineEditSelectedModelId?: string
  inlineEditSelectedProviderId?: string
  onInlineEditModelChange?: (modelId: string, providerId: string) => void
}) {
  const tabs = useEditorStore((s) => s.tabs)
  const activeTabId = useEditorStore((s) => s.activeTabId)
  const setActiveTab = useEditorStore((s) => s.setActiveTab)
  const closeTab = useEditorStore((s) => s.closeTab)
  const closeOtherTabs = useEditorStore((s) => s.closeOtherTabs)
  const closeTabsToRight = useEditorStore((s) => s.closeTabsToRight)
  const closeSavedTabs = useEditorStore((s) => s.closeSavedTabs)
  const closeAllTabs = useEditorStore((s) => s.closeAllTabs)
  const togglePinTab = useEditorStore((s) => s.togglePinTab)
  const updateContent = useEditorStore((s) => s.updateContent)
  const updateCursor = useEditorStore((s) => s.updateCursor)
  const saveTab = useEditorStore((s) => s.saveTab)
  const navigationBackCount = useEditorStore(
    (s) => s.navigationBackStack.length
  )
  const navigationForwardCount = useEditorStore(
    (s) => s.navigationForwardStack.length
  )
  const goBack = useEditorStore((s) => s.goBack)
  const goForward = useEditorStore((s) => s.goForward)

  const activeTab = tabs.find((t) => t.id === activeTabId) || null

  // Monaco remains code-split, but editor mode warms the chunk after its
  // initial paint so the first file click does not pay the full download and
  // parse cost. The short delay keeps startup interaction responsive.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadMonacoEditorWrapper()
    }, 350)
    return () => window.clearTimeout(timer)
  }, [])
  const activeOutline = useMemo(
    () =>
      activeTab !== null &&
      !activeTab.diff &&
      (activeTab.fileKind ?? "text") === "text"
        ? buildCodeOutline({
            content: activeTab.content,
            language: activeTab.language,
            fileName: activeTab.fileName,
          })
        : [],
    [activeTab]
  )
  const activeOutlinePath = useMemo(
    () =>
      activeTab
        ? selectCurrentOutlinePath(activeOutline, activeTab.cursorLine)
        : [],
    [activeOutline, activeTab]
  )
  const isStreaming = useChatStore(
    (s) => getThreadStream(s, s.activeThreadId).isStreaming
  )
  const prevStreamingRef = useRef(false)
  // Path that returned 404 mid-stream — suppresses further polls of that path
  // until the active tab's path changes.
  const path404Ref = useRef<string | null>(null)

  const [viewMode, setViewMode] = useState<"editor" | "preview" | "overview">(
    "editor"
  )
  const showOverview =
    Boolean(projectPath) &&
    viewMode !== "preview" &&
    (viewMode === "overview" || !activeTab)
  const showFile = viewMode !== "preview" && !showOverview
  const openPreview = useCallback(() => setViewMode("preview"), [])
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewUrl, setPreviewUrl] = useState("")
  useEffect(() => {
    // The store dispatches even on re-opening the already selected document.
    const activateFile = () => setViewMode("editor")
    window.addEventListener(EDITOR_FILE_ACTIVATE_EVENT, activateFile)
    return () =>
      window.removeEventListener(EDITOR_FILE_ACTIVATE_EVENT, activateFile)
  }, [])
  useEffect(() => {
    if (viewMode === "preview") setPreviewOpen(true)
  }, [viewMode])
  const previousFileTab = useRef(activeTabId)
  useEffect(() => {
    if (activeTabId !== previousFileTab.current)
      setViewMode((mode) => (mode === "overview" ? mode : "editor"))
    previousFileTab.current = activeTabId
  }, [activeTabId])
  const [tabMenu, setTabMenu] = useState<
    (ContextMenuPosition & { tabId: string }) | null
  >(null)
  const [splitTabId, setSplitTabId] = useState<string | null>(null)
  const [splitPrimaryPercent, setSplitPrimaryPercent] = useState(
    SPLIT_PRIMARY_DEFAULT_PERCENT
  )
  const [isSplitResizing, setIsSplitResizing] = useState(false)
  const splitContainerRef = useRef<HTMLDivElement | null>(null)
  const splitResizeCleanupRef = useRef<(() => void) | null>(null)
  const contextTab = tabMenu
    ? (tabs.find((tab) => tab.id === tabMenu.tabId) ?? null)
    : null
  const splitTab = splitTabId
    ? (tabs.find((tab) => tab.id === splitTabId) ?? null)
    : null
  const contextTabIndex = contextTab
    ? tabs.findIndex((tab) => tab.id === contextTab.id)
    : -1
  const contextTabsRightCount =
    contextTabIndex === -1
      ? 0
      : tabs.slice(contextTabIndex + 1).filter((tab) => !tab.isPinned).length
  const contextOtherTabsCount = contextTab
    ? tabs.filter((tab) => tab.id !== contextTab.id && !tab.isPinned).length
    : 0
  const contextSavedTabsCount = tabs.filter(
    (tab) => !tab.isDirty && !tab.isPinned
  ).length
  const contextClosableTabsCount = tabs.filter((tab) => !tab.isPinned).length

  useEffect(() => {
    const togglePreview = () =>
      setViewMode((current) => (current === "preview" ? "editor" : "preview"))
    window.addEventListener("betterc0de:editor-open-preview", openPreview)
    window.addEventListener(EDITOR_PREVIEW_TOGGLE_EVENT, togglePreview)
    return () => {
      window.removeEventListener("betterc0de:editor-open-preview", openPreview)
      window.removeEventListener(EDITOR_PREVIEW_TOGGLE_EVENT, togglePreview)
    }
  }, [openPreview])

  const openTabToSide = useCallback(
    (tabId: string | null | undefined = activeTabId) => {
      const targetId = tabId ?? activeTabId
      if (!targetId || !tabs.some((tab) => tab.id === targetId)) return
      setSplitTabId(targetId)
      setViewMode("editor")
    },
    [activeTabId, tabs]
  )

  const closeSplitEditor = useCallback(() => {
    setSplitTabId(null)
  }, [])

  const setClampedSplitPrimaryPercent = useCallback((value: number) => {
    setSplitPrimaryPercent(clampSplitPrimaryPercent(value))
  }, [])

  const resizeSplitFromClientX = useCallback(
    (clientX: number) => {
      const rect = splitContainerRef.current?.getBoundingClientRect()
      if (!rect || rect.width <= 0) return
      setClampedSplitPrimaryPercent(((clientX - rect.left) / rect.width) * 100)
    },
    [setClampedSplitPrimaryPercent]
  )

  const stopSplitResize = useCallback(() => {
    splitResizeCleanupRef.current?.()
    splitResizeCleanupRef.current = null
    setIsSplitResizing(false)
  }, [])

  const startSplitResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!splitTab) return
      event.preventDefault()
      event.stopPropagation()
      resizeSplitFromClientX(event.clientX)
      stopSplitResize()
      setIsSplitResizing(true)

      const handlePointerMove = (moveEvent: PointerEvent) => {
        moveEvent.preventDefault()
        resizeSplitFromClientX(moveEvent.clientX)
      }
      const cleanup = () => {
        window.removeEventListener("pointermove", handlePointerMove)
        window.removeEventListener("pointerup", handlePointerUp)
        window.removeEventListener("pointercancel", handlePointerUp)
      }
      const handlePointerUp = () => {
        cleanup()
        splitResizeCleanupRef.current = null
        setIsSplitResizing(false)
      }

      window.addEventListener("pointermove", handlePointerMove)
      window.addEventListener("pointerup", handlePointerUp)
      window.addEventListener("pointercancel", handlePointerUp)
      splitResizeCleanupRef.current = cleanup
    },
    [resizeSplitFromClientX, splitTab, stopSplitResize]
  )

  const handleSplitResizeKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (!splitTab) return
      if (event.key === "ArrowLeft") {
        event.preventDefault()
        setClampedSplitPrimaryPercent(
          splitPrimaryPercent - SPLIT_PRIMARY_KEYBOARD_STEP
        )
      } else if (event.key === "ArrowRight") {
        event.preventDefault()
        setClampedSplitPrimaryPercent(
          splitPrimaryPercent + SPLIT_PRIMARY_KEYBOARD_STEP
        )
      } else if (event.key === "Home") {
        event.preventDefault()
        setClampedSplitPrimaryPercent(SPLIT_PRIMARY_MIN_PERCENT)
      } else if (event.key === "End") {
        event.preventDefault()
        setClampedSplitPrimaryPercent(SPLIT_PRIMARY_MAX_PERCENT)
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault()
        setClampedSplitPrimaryPercent(SPLIT_PRIMARY_DEFAULT_PERCENT)
      }
    },
    [setClampedSplitPrimaryPercent, splitPrimaryPercent, splitTab]
  )

  useEffect(() => () => stopSplitResize(), [stopSplitResize])

  useEffect(() => {
    const handleSplitRight = (event: Event) => {
      const detail = (event as CustomEvent<{ tabId?: string }>).detail
      openTabToSide(detail?.tabId)
    }
    const handleCloseSplit = () => closeSplitEditor()
    window.addEventListener("betterc0de:editor-split-right", handleSplitRight)
    window.addEventListener("betterc0de:editor-close-split", handleCloseSplit)
    return () => {
      window.removeEventListener(
        "betterc0de:editor-split-right",
        handleSplitRight
      )
      window.removeEventListener(
        "betterc0de:editor-close-split",
        handleCloseSplit
      )
    }
  }, [closeSplitEditor, openTabToSide])

  useEffect(() => {
    if (!splitTabId) return
    if (tabs.some((tab) => tab.id === splitTabId)) return
    const fallback = tabs.find((tab) => tab.id !== activeTabId) ?? null
    setSplitTabId(fallback?.id ?? null)
  }, [activeTabId, splitTabId, tabs])

  // Auto-refresh active tab when streaming ends (AI finished editing)
  useEffect(() => {
    if (
      prevStreamingRef.current &&
      !isStreaming &&
      activeTab !== null &&
      !activeTab.diff &&
      (activeTab.fileKind ?? "text") === "text" &&
      !activeTab.isDirty
    ) {
      readFile(activeTab.filePath)
        .then((res) => {
          if (res.content !== activeTab.content) {
            useEditorStore.getState().reloadFromAi(activeTab.filePath)
          }
        })
        .catch((err) => {
          if (err instanceof HttpError && err.status === 404) return
          log.warn("Failed to check file for AI reload:", activeTab.filePath)
        })
    }
    prevStreamingRef.current = isStreaming
  }, [activeTab, isStreaming])

  // Poll during streaming to catch live file changes. Pauses automatically
  // when the window is hidden (visibility API) and on dirty/not-streaming
  // states. The 404 ref stops further reads of a deleted path until the
  // user switches tabs (active path mismatch resets it).
  useVisibilityInterval(
    () => {
      if (
        !activeTab ||
        activeTab.diff ||
        (activeTab.fileKind ?? "text") !== "text" ||
        activeTab.isDirty
      )
        return
      if (path404Ref.current === activeTab.filePath) return
      if (path404Ref.current !== null) path404Ref.current = null
      readFile(activeTab.filePath)
        .then((res) => {
          if (res.content !== activeTab.content) {
            useEditorStore.getState().reloadFromAi(activeTab.filePath)
          }
        })
        .catch((err) => {
          if (err instanceof HttpError && err.status === 404) {
            path404Ref.current = activeTab.filePath
            return
          }
          log.warn("Failed to poll file during streaming:", activeTab.filePath)
        })
    },
    2000,
    {
      enabled:
        isStreaming &&
        activeTab !== null &&
        !activeTab.diff &&
        (activeTab.fileKind ?? "text") === "text" &&
        !activeTab.isDirty,
    }
  )

  // Instant reload when a tool writes to the currently open file.
  useEffect(() => {
    const onFileChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string }>).detail
      const changedPath = detail?.path
      if (
        !activeTab ||
        activeTab.diff ||
        (activeTab.fileKind ?? "text") !== "text" ||
        activeTab.isDirty ||
        !changedPath
      )
        return
      const normChanged = changedPath.replace(/\\/g, "/")
      const normActive = activeTab.filePath.replace(/\\/g, "/")
      if (normChanged === normActive) {
        useEditorStore.getState().reloadFromAi(activeTab.filePath)
      }
    }
    window.addEventListener(
      "betterc0de:file-changed",
      onFileChanged as EventListener
    )
    return () =>
      window.removeEventListener(
        "betterc0de:file-changed",
        onFileChanged as EventListener
      )
  }, [activeTab])

  const handleSave = useCallback(() => {
    if (activeTabId) void runEditorSave(() => saveTab(activeTabId))
  }, [activeTabId, saveTab])

  const handleChange = useCallback(
    (value: string) => {
      if (activeTabId) updateContent(activeTabId, value)
    },
    [activeTabId, updateContent]
  )

  const handleCursorChange = useCallback(
    (line: number, column: number, selection?: EditorSelectionContext) => {
      if (activeTabId) updateCursor(activeTabId, line, column, selection)
    },
    [activeTabId, updateCursor]
  )

  const handleCloseTab = useCallback(
    (e: React.MouseEvent, tabId: string) => {
      e.stopPropagation()
      const tab = tabs.find((item) => item.id === tabId)
      if (!tab) return
      if (!confirmCloseDirtyEditorTabs([tab], "closing this editor")) return
      closeTab(tabId)
    },
    [closeTab, tabs]
  )

  const handleTabContextMenu = useCallback(
    (event: TabContextEvent, tabId: string) => {
      event.preventDefault()
      event.stopPropagation()
      setActiveTab(tabId)
      const target = event.currentTarget
      const rect = target.getBoundingClientRect()
      setTabMenu({
        x: "clientX" in event ? event.clientX : rect.left,
        y: "clientY" in event ? event.clientY : rect.bottom,
        keyboard: "key" in event,
        target,
        tabId,
      })
    },
    [setActiveTab]
  )

  const handleTabContentChange = useCallback(
    (tabId: string, value: string) => {
      updateContent(tabId, value)
    },
    [updateContent]
  )

  const handleTabCursorChange = useCallback(
    (
      tabId: string,
      line: number,
      column: number,
      selection?: EditorSelectionContext
    ) => {
      updateCursor(tabId, line, column, selection)
    },
    [updateCursor]
  )

  const closeTabWithDirtyConfirmation = useCallback(
    (tabId: string) => {
      const tab = tabs.find((item) => item.id === tabId)
      if (!tab) return
      if (!confirmCloseDirtyEditorTabs([tab], "closing this editor")) return
      closeTab(tabId)
    },
    [closeTab, tabs]
  )

  const closeOtherTabsWithDirtyConfirmation = useCallback(
    (tabId: string) => {
      const target = tabs.find((tab) => tab.id === tabId)
      if (!target) return
      const closingTabs = tabs.filter(
        (tab) => tab.id !== tabId && !tab.isPinned
      )
      if (!confirmCloseDirtyEditorTabs(closingTabs, "closing other editors"))
        return
      closeOtherTabs(tabId)
    },
    [closeOtherTabs, tabs]
  )

  const closeTabsToRightWithDirtyConfirmation = useCallback(
    (tabId: string) => {
      const index = tabs.findIndex((tab) => tab.id === tabId)
      if (index === -1) return
      const closingTabs = tabs.slice(index + 1).filter((tab) => !tab.isPinned)
      if (
        !confirmCloseDirtyEditorTabs(
          closingTabs,
          "closing editors to the right"
        )
      )
        return
      closeTabsToRight(tabId)
    },
    [closeTabsToRight, tabs]
  )

  const closeAllTabsWithDirtyConfirmation = useCallback(() => {
    const closingTabs = tabs.filter((tab) => !tab.isPinned)
    if (!confirmCloseDirtyEditorTabs(closingTabs, "closing all editors")) return
    closeAllTabs()
  }, [closeAllTabs, tabs])

  const copyTabPath = useCallback(
    async (tab: EditorTab, kind: "absolute" | "relative") => {
      const path =
        kind === "relative"
          ? relativeEditorPath(projectPath, tab.filePath)
          : tab.filePath
      await copyText(path).catch((err) => {
        log.warn("Failed to copy editor tab path:", err)
      })
    },
    [projectPath]
  )

  const revealTabInExplorer = useCallback((tab: EditorTab) => {
    usePreferencesStore.getState().setMultiple({
      sidebarOpen: true,
      editorSidebarView: "files",
    })
    dispatchEditorRevealFile(tab.filePath, { defer: true })
  }, [])

  return (
    <div className="editor-documents flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="editor-strip">
        {(navigationBackCount > 0 ||
          navigationForwardCount > 0 ||
          !!activeTab) && (
          <div className="editor-navigation flex shrink-0 items-center gap-0.5 border-r border-border px-1">
            <TooltipProvider>
              <EditorAction
                icon={ArrowLeftIcon}
                label="Go back"
                disabled={!navigationBackCount}
                onClick={() => void goBack()}
              />
              <EditorAction
                icon={ArrowRightIcon}
                label="Go forward"
                disabled={!navigationForwardCount}
                onClick={() => void goForward()}
              />
            </TooltipProvider>
          </div>
        )}
        <EditorTabList
          label="Open files and browser"
          selectedId={showFile ? activeTabId : viewMode}
          home={
            projectPath && (
              <button
                type="button"
                className="editor-document-tab editor-home-tab"
                role="tab"
                aria-label="Repo Map"
                title="Repo Map"
                aria-selected={showOverview}
                tabIndex={showOverview ? 0 : -1}
                onClick={() => setViewMode("overview")}
              >
                <PanelsTopLeftIcon className="size-3.5" aria-hidden />
                <span>Repo Map</span>
              </button>
            )
          }
        >
          {tabs.map((tab) => (
            <TabItem
              key={tab.id}
              tab={tab}
              isActive={showFile && tab.id === activeTabId}
              onClick={() => {
                setActiveTab(tab.id)
                setViewMode("editor")
              }}
              onContextMenu={(event) => handleTabContextMenu(event, tab.id)}
              onTogglePin={(e) => {
                e.stopPropagation()
                togglePinTab(tab.id)
              }}
              onClose={(e) => handleCloseTab(e, tab.id)}
            />
          ))}
          {previewOpen && (
            <div
              role="tab"
              aria-label="Browser preview"
              aria-selected={viewMode === "preview"}
              tabIndex={viewMode === "preview" ? 0 : -1}
              onClick={() => setViewMode("preview")}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault()
                  setViewMode("preview")
                }
              }}
              className="editor-document-tab"
            >
              <GlobeIcon className="size-3.5 shrink-0" />
              <span className="max-w-48 truncate">
                {previewTabLabel(previewUrl)}
              </span>
              <button
                type="button"
                aria-label="Close browser tab"
                tabIndex={viewMode === "preview" ? 0 : -1}
                className="ml-1 grid size-5 place-items-center rounded hover:bg-background/60"
                onClick={(event) => {
                  event.stopPropagation()
                  setPreviewOpen(false)
                  if (viewMode === "preview") setViewMode("editor")
                }}
              >
                <XIcon className="size-3" />
              </button>
            </div>
          )}
        </EditorTabList>
        <div className="editor-tools flex shrink-0 items-center gap-0.5 px-1">
          {tabs.length > 0 && (
            <OpenDocumentsMenu
              tabs={tabs}
              projectPath={projectPath}
              currentId={showFile ? activeTabId : null}
              onSelect={setActiveTab}
            />
          )}
          <TooltipProvider>
            {showFile && activeTab?.isDirty && (
              <EditorAction
                icon={SaveIcon}
                label="Save file"
                onClick={handleSave}
              />
            )}
            {activeTab && (
              <EditorAction
                icon={SplitSquareHorizontalIcon}
                label={splitTab ? "Close split editor" : "Split editor right"}
                pressed={!!splitTab}
                onClick={() =>
                  splitTab ? closeSplitEditor() : openTabToSide(activeTabId)
                }
              />
            )}
            <EditorAction
              icon={GlobeIcon}
              label="Open browser preview"
              onClick={openPreview}
            />
          </TooltipProvider>
        </div>
      </div>

      {showFile && activeTab && (
        <EditorBreadcrumbs
          projectPath={projectPath}
          activeTab={activeTab}
          outlinePath={activeOutlinePath}
        />
      )}

      {previewOpen && (
        <div
          className={cn(
            "min-h-0 flex-1 flex-col",
            viewMode === "preview" ? "flex" : "hidden"
          )}
        >
          <Suspense fallback={<div className="min-h-0 flex-1 bg-muted/20" />}>
            <BrowserPreviewPanel
              key={projectPath}
              projectPath={projectPath}
              onUrlChange={setPreviewUrl}
              className="min-h-0 flex-1"
              onClose={() => {
                setPreviewOpen(false)
                setViewMode("editor")
              }}
            />
          </Suspense>
        </div>
      )}

      {projectPath && (
        <EditorHome
          key={projectPath}
          projectPath={projectPath}
          visible={showOverview}
          onOpenBrowser={openPreview}
        />
      )}
      {/* Keep Monaco and the split group mounted behind the map and preview. */}
      <div className={cn("min-h-0 min-w-0 flex-1", !showFile && "hidden")}>
        {activeTab ? (
          splitTab ? (
            <div
              ref={splitContainerRef}
              className={cn(
                "flex h-full min-h-0",
                isSplitResizing && "cursor-col-resize select-none"
              )}
            >
              <div
                className="flex min-w-0 flex-col"
                style={{
                  flexBasis: `${splitPrimaryPercent}%`,
                  flexGrow: 0,
                  flexShrink: 0,
                }}
              >
                <EditorPaneContent
                  tab={activeTab}
                  projectPath={projectPath}
                  onChange={(value) =>
                    handleTabContentChange(activeTab.id, value)
                  }
                  onSave={() => void runEditorSave(() => saveTab(activeTab.id))}
                  onCursorChange={(line, column, selection) =>
                    handleTabCursorChange(activeTab.id, line, column, selection)
                  }
                  onInlineEdit={onInlineEdit}
                  inlineEditProviders={inlineEditProviders}
                  inlineEditSelectedModelId={inlineEditSelectedModelId}
                  inlineEditSelectedProviderId={inlineEditSelectedProviderId}
                  onInlineEditModelChange={onInlineEditModelChange}
                />
              </div>
              <SplitEditorResizeHandle
                value={splitPrimaryPercent}
                onPointerDown={startSplitResize}
                onKeyDown={handleSplitResizeKeyDown}
                onReset={() =>
                  setClampedSplitPrimaryPercent(SPLIT_PRIMARY_DEFAULT_PERCENT)
                }
              />
              <div className="flex min-w-0 flex-1 flex-col">
                <SplitEditorGroupHeader
                  tabs={tabs}
                  selectedTabId={splitTab.id}
                  projectPath={projectPath}
                  onSelectTab={setSplitTabId}
                  onClose={closeSplitEditor}
                />
                <EditorPaneContent
                  tab={splitTab}
                  projectPath={projectPath}
                  onChange={(value) =>
                    handleTabContentChange(splitTab.id, value)
                  }
                  onSave={() => void runEditorSave(() => saveTab(splitTab.id))}
                  onCursorChange={(line, column, selection) =>
                    handleTabCursorChange(splitTab.id, line, column, selection)
                  }
                  onInlineEdit={onInlineEdit}
                  inlineEditProviders={inlineEditProviders}
                  inlineEditSelectedModelId={inlineEditSelectedModelId}
                  inlineEditSelectedProviderId={inlineEditSelectedProviderId}
                  onInlineEditModelChange={onInlineEditModelChange}
                />
              </div>
            </div>
          ) : (
            <EditorPaneContent
              tab={activeTab}
              projectPath={projectPath}
              onChange={handleChange}
              onSave={handleSave}
              onCursorChange={handleCursorChange}
              onInlineEdit={onInlineEdit}
              inlineEditProviders={inlineEditProviders}
              inlineEditSelectedModelId={inlineEditSelectedModelId}
              inlineEditSelectedProviderId={inlineEditSelectedProviderId}
              onInlineEditModelChange={onInlineEditModelChange}
            />
          )
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            Select a file to edit
          </div>
        )}
      </div>

      {/* Status Bar */}
      {showFile && activeTab && (
        <EditorStatusBar
          activeTab={activeTab}
          projectPath={projectPath}
          onDismissAiDiff={() =>
            useEditorStore.getState().clearAiDiff(activeTab.id)
          }
        />
      )}
      {contextTab && tabMenu && (
        <EditorTabContextMenu
          position={tabMenu}
          actions={[
            ...(contextTab.isPreview
              ? [
                  {
                    id: "keep-preview",
                    label: "Keep Preview Open",
                    icon: <FileCheckIcon />,
                    hint: contextTab.fileName,
                    run: () =>
                      contextTab.diff
                        ? useEditorStore.getState().openDiff(contextTab.diff)
                        : void useEditorStore
                            .getState()
                            .openFile(contextTab.filePath, {
                              preview: false,
                              reloadExisting: false,
                              preserveNavigation: true,
                            }),
                  },
                ]
              : []),
            {
              id: "pin",
              label: contextTab.isPinned ? "Unpin Editor" : "Pin Editor",
              icon: contextTab.isPinned ? <PinOffIcon /> : <PinIcon />,
              hint: contextTab.fileName,
              run: () => togglePinTab(contextTab.id),
            },
            {
              id: "reveal",
              label: "Reveal in Explorer",
              icon: <FolderOpenIcon />,
              hint: relativeEditorPath(projectPath, contextTab.filePath),
              run: () => revealTabInExplorer(contextTab),
            },
            {
              id: "copy-relative",
              label: "Copy Relative Path",
              icon: <CopyIcon />,
              run: () => void copyTabPath(contextTab, "relative"),
            },
            {
              id: "copy-absolute",
              label: "Copy Path",
              icon: <CopyIcon />,
              run: () => void copyTabPath(contextTab, "absolute"),
            },
            {
              id: "open-to-side",
              label: "Open to Side",
              icon: <SplitSquareHorizontalIcon />,
              hint: contextTab.fileName,
              run: () => openTabToSide(contextTab.id),
            },
            {
              id: "close",
              label: "Close",
              icon: <XIcon />,
              run: () => closeTabWithDirtyConfirmation(contextTab.id),
            },
            {
              id: "close-others",
              label: "Close Others",
              icon: <CopyXIcon />,
              detail: `${contextOtherTabsCount} editor${contextOtherTabsCount === 1 ? "" : "s"}`,
              disabled: contextOtherTabsCount === 0,
              run: () => closeOtherTabsWithDirtyConfirmation(contextTab.id),
            },
            {
              id: "close-right",
              label: "Close to the Right",
              icon: <ArrowRightIcon />,
              detail: `${contextTabsRightCount} right`,
              disabled: contextTabsRightCount === 0,
              run: () => closeTabsToRightWithDirtyConfirmation(contextTab.id),
            },
            {
              id: "close-saved",
              label: "Close Saved Editors",
              icon: <FileCheckIcon />,
              detail: `${contextSavedTabsCount} saved`,
              disabled: contextSavedTabsCount === 0,
              run: closeSavedTabs,
            },
            {
              id: "close-all",
              label: "Close All Editors",
              icon: <SquareXIcon />,
              detail: `${contextClosableTabsCount} editor${contextClosableTabsCount === 1 ? "" : "s"}`,
              disabled: contextClosableTabsCount === 0,
              run: closeAllTabsWithDirtyConfirmation,
            },
          ]}
          onClose={() => setTabMenu(null)}
        />
      )}
    </div>
  )
}

function EditorPaneContent({
  tab,
  projectPath,
  onChange,
  onSave,
  onCursorChange,
  onInlineEdit,
  inlineEditProviders,
  inlineEditSelectedModelId,
  inlineEditSelectedProviderId,
  onInlineEditModelChange,
}: {
  tab: EditorTab
  projectPath?: string | null
  onChange: (value: string) => void
  onSave: () => void
  onCursorChange?: (
    line: number,
    column: number,
    selection?: EditorSelectionContext
  ) => void
  onInlineEdit?: (request: InlineEditRequest) => void | Promise<void>
  inlineEditProviders?: InlineEditProvider[]
  inlineEditSelectedModelId?: string
  inlineEditSelectedProviderId?: string
  onInlineEditModelChange?: (modelId: string, providerId: string) => void
}) {
  if (tab.diff) {
    return (
      <div
        className="h-full min-h-0 min-w-0 flex-1 overflow-hidden"
        data-editor-diff={tab.diff.source}
      >
        <Suspense
          fallback={
            <p role="status" className="p-4 text-xs text-muted-foreground">
              Loading comparison…
            </p>
          }
        >
          <DiffPanel
            key={`${tab.id}:${tab.diff.source}`}
            open
            cwd={tab.diff.cwd}
            fileTarget={tab.diff}
            onClose={() => useEditorStore.getState().closeTab(tab.id)}
          />
        </Suspense>
      </div>
    )
  }
  if (tab.isLoading) {
    return (
      <div className="flex min-w-0 flex-1 items-center justify-center text-sm text-muted-foreground">
        Loading...
      </div>
    )
  }

  if ((tab.fileKind ?? "text") !== "text") {
    return (
      <div className="h-full min-h-0 min-w-0 flex-1 overflow-hidden">
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              Loading preview…
            </div>
          }
        >
          <FilePreview tab={tab} />
        </Suspense>
      </div>
    )
  }

  return (
    <div className="h-full min-h-0 min-w-0 flex-1 overflow-hidden">
      <Suspense
        fallback={
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            Loading editor...
          </div>
        }
      >
        <MonacoEditorWrapper
          workbench
          filePath={tab.filePath}
          projectPath={projectPath}
          language={tab.language}
          value={tab.content}
          onChange={onChange}
          onSave={onSave}
          onCursorChange={onCursorChange}
          onInlineEdit={onInlineEdit}
          aiBaselineContent={tab.aiBaselineContent}
          inlineEditProviders={inlineEditProviders}
          inlineEditSelectedModelId={inlineEditSelectedModelId}
          inlineEditSelectedProviderId={inlineEditSelectedProviderId}
          onInlineEditModelChange={onInlineEditModelChange}
        />
      </Suspense>
    </div>
  )
}

// Avoid a workspace scan for restored documents until the map is opened.
// Retain the search, filters and scroll position for this project's lifetime.
const EditorHome = memo(function EditorHome({
  visible,
  projectPath,
  onOpenBrowser,
}: {
  visible: boolean
  projectPath: string
  onOpenBrowser: () => void
}) {
  const [visited, setVisited] = useState(visible)
  useEffect(() => {
    if (visible) setVisited(true)
  }, [visible])
  if (!visible && !visited) return null
  return (
    <div hidden={!visible} className="min-h-0 min-w-0 flex-1">
      <CodebaseOverview
        projectPath={projectPath}
        onOpenBrowser={onOpenBrowser}
        onOpenFile={(relativePath) =>
          useEditorStore
            .getState()
            .openFile(resolveWorkspaceFilePath(projectPath, relativePath))
        }
        onReviewFile={(target) => useEditorStore.getState().openDiff(target)}
      />
    </div>
  )
})

function EditorAction({
  icon: Icon,
  label,
  onClick,
  disabled,
  pressed,
}: {
  icon: LucideIcon
  label: string
  onClick: () => void
  disabled?: boolean
  pressed?: boolean
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={pressed ? "secondary" : "ghost"}
          size="icon-xs"
          disabled={disabled}
          aria-pressed={pressed}
          onClick={onClick}
          aria-label={label}
        >
          <Icon className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function OpenDocumentsMenu({
  tabs,
  currentId,
  projectPath,
  onSelect,
}: {
  tabs: readonly EditorTab[]
  currentId: string | null
  projectPath?: string | null
  onSelect: (id: string) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Show open editors"
          title="Show open editors"
        >
          <ChevronDownIcon className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Open editors · {tabs.length}</DropdownMenuLabel>
        {tabs.map((tab) => (
          <DropdownMenuItem
            key={tab.id}
            textValue={tab.fileName}
            title={tab.filePath}
            onSelect={() => onSelect(tab.id)}
          >
            <FileGlyph name={tab.filePath} size={16} />
            <span className="min-w-0 flex-1">
              <span className="block truncate">
                {tab.fileName}
                {tab.diff && ` · ${editorDiffLabel(tab.diff)}`}
              </span>
              <span className="block truncate text-[11px] font-normal text-muted-foreground">
                {relativeEditorPath(projectPath, tab.filePath)}
              </span>
            </span>
            {tab.isPinned && <PinIcon aria-label="Pinned" />}
            {tab.isDirty && (
              <span className="editor-unsaved" aria-label="Unsaved changes" />
            )}
            {tab.id === currentId && <CheckIcon aria-label="Active editor" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function EditorTabList({
  label,
  selectedId,
  home,
  children,
}: {
  label: string
  selectedId: string | null
  home?: React.ReactNode
  children: React.ReactNode
}) {
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const strip = scroller.current
    if (!strip) return
    const revealSelection = () => {
      const current = strip.querySelector<HTMLElement>('[aria-selected="true"]')
      current?.scrollIntoView({ block: "nearest", inline: "nearest" })
    }
    revealSelection()
    const observer = new ResizeObserver(revealSelection)
    observer.observe(strip)
    return () => observer.disconnect()
  }, [selectedId])

  const switchTab = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')
    )
    const current = items.indexOf(event.target as HTMLElement)
    if (current === -1) return
    event.preventDefault()
    const step = event.key === "ArrowLeft" ? -1 : 1
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : (current + step + items.length) % items.length
    items[next]?.focus()
    items[next]?.click()
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={switchTab}
      className="flex min-w-0 flex-1"
    >
      {home}
      <div ref={scroller} className="editor-tab-scroll">
        {children}
      </div>
    </div>
  )
}

function SplitEditorGroupHeader({
  tabs,
  selectedTabId,
  projectPath,
  onSelectTab,
  onClose,
}: {
  tabs: readonly EditorTab[]
  selectedTabId: string
  projectPath?: string | null
  onSelectTab: (tabId: string) => void
  onClose: () => void
}) {
  return (
    <div className="editor-strip editor-split-strip">
      <EditorTabList label="Split editor files" selectedId={selectedTabId}>
        {tabs.map((tab) => {
          const isSelected = tab.id === selectedTabId
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => onSelectTab(tab.id)}
              title={
                tab.diff
                  ? `${tab.filePath} (${editorDiffLabel(tab.diff)})`
                  : tab.filePath
              }
              tabIndex={isSelected ? 0 : -1}
              className="editor-document-tab"
            >
              <FileGlyph name={tab.filePath} size={15} />
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-left",
                  tab.isPreview && "italic"
                )}
              >
                {tab.fileName}
              </span>
              {tab.diff && (
                <span className="shrink-0 text-[10px] text-muted-foreground">
                  {editorDiffLabel(tab.diff)}
                </span>
              )}
              {tab.isDirty && (
                <span className="editor-unsaved" aria-label="Unsaved changes" />
              )}
            </button>
          )
        })}
      </EditorTabList>
      <span
        className="editor-split-path max-w-[30%] self-center truncate px-2 text-[11px] text-muted-foreground"
        title={
          tabs.find((tab) => tab.id === selectedTabId)?.filePath ?? undefined
        }
      >
        {relativeEditorPath(
          projectPath,
          tabs.find((tab) => tab.id === selectedTabId)?.filePath ?? ""
        )}
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={onClose}
        className="mx-1 shrink-0 self-center"
        aria-label="Close split editor"
      >
        <XIcon className="size-3" />
      </Button>
    </div>
  )
}

function SplitEditorResizeHandle({
  value,
  onPointerDown,
  onKeyDown,
  onReset,
}: {
  value: number
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void
  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void
  onReset: () => void
}) {
  const roundedValue = Math.round(value)
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize split editor"
      aria-valuemin={SPLIT_PRIMARY_MIN_PERCENT}
      aria-valuemax={SPLIT_PRIMARY_MAX_PERCENT}
      aria-valuenow={roundedValue}
      aria-valuetext={`Left editor ${roundedValue} percent`}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={onReset}
      title="Drag to resize split editor. Double-click to reset."
      className="group relative z-10 flex w-2 shrink-0 cursor-col-resize items-stretch justify-center outline-none focus-visible:bg-primary/10"
    >
      <span className="pointer-events-none block h-full w-px bg-border/70 transition-colors group-hover:bg-primary/70 group-focus-visible:bg-primary" />
      <span className="pointer-events-none absolute top-1/2 h-10 w-1 -translate-y-1/2 rounded-full bg-transparent transition-colors group-hover:bg-primary/35 group-focus-visible:bg-primary/50" />
    </div>
  )
}

function EditorBreadcrumbs({
  projectPath,
  activeTab,
  outlinePath,
}: {
  projectPath?: string | null
  activeTab: EditorTab
  outlinePath: readonly CodeOutlineItem[]
}) {
  const segments = buildEditorBreadcrumbSegments(
    projectPath,
    activeTab.filePath
  )
  const pathRef = useRef<HTMLDivElement>(null)
  const symbolId = outlinePath.at(-1)?.id
  useEffect(() => {
    const path = pathRef.current
    if (path) path.scrollLeft = path.scrollWidth
  }, [activeTab.filePath, symbolId])

  if (!shouldShowEditorBreadcrumbs(segments.length, outlinePath.length)) {
    return null
  }
  const fileSegment = segments[segments.length - 1]
  const folders = segments.slice(0, -1)
  const revealSegmentInExplorer = (
    segment: ReturnType<typeof buildEditorBreadcrumbSegments>[number]
  ) => {
    if (!segment.revealable) return
    usePreferencesStore.getState().setMultiple({
      sidebarOpen: true,
      editorSidebarView: "files",
    })
    dispatchEditorRevealFile(segment.absolutePath, { defer: true })
  }
  const jumpToOutlineItem = (item: CodeOutlineItem) => {
    window.dispatchEvent(
      new CustomEvent("betterc0de:editor-goto-line", {
        detail: {
          filePath: activeTab.filePath,
          line: item.line,
          column: item.column,
        },
      })
    )
  }

  return (
    <div
      className="editor-breadcrumbs flex h-8 shrink-0 items-center gap-1 border-b border-border bg-background px-2.5 text-[11.5px] text-muted-foreground"
      role="navigation"
      ref={pathRef}
      aria-label="Editor breadcrumbs"
      title={activeTab.filePath}
    >
      {folders.map((segment, index) => (
        <div
          key={`${segment.relativePath}-${index}`}
          className="flex shrink-0 items-center gap-0.5"
        >
          <FileGlyph name={segment.absolutePath} folder expanded size={14} />
          {segment.revealable ? (
            <button
              type="button"
              onClick={() => revealSegmentInExplorer(segment)}
              className="max-w-[112px] truncate rounded px-1 py-px text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none"
              title={`Reveal ${segment.relativePath} in Explorer`}
            >
              {segment.label}
            </button>
          ) : (
            <span className="max-w-[112px] truncate">{segment.label}</span>
          )}
          <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground/45" />
        </div>
      ))}
      <FileGlyph name={activeTab.filePath} size={15} />
      {fileSegment?.revealable ? (
        <button
          type="button"
          onClick={() => revealSegmentInExplorer(fileSegment)}
          className="min-w-0 truncate rounded px-1 py-px font-medium text-foreground transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
          title={`Reveal ${fileSegment.relativePath} in Explorer`}
        >
          {fileSegment.label}
        </button>
      ) : (
        <span className="min-w-0 truncate font-medium text-foreground">
          {fileSegment?.label ?? activeTab.fileName}
        </span>
      )}
      {activeTab.isDirty && (
        <span className="editor-unsaved" aria-label="Unsaved changes" />
      )}
      {outlinePath.length > 0 && (
        <>
          <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground/45" />
          <div className="flex min-w-0 items-center gap-1 overflow-hidden">
            {outlinePath.map((item, index) => (
              <div key={item.id} className="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => jumpToOutlineItem(item)}
                  className="min-w-0 truncate rounded px-1 py-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none"
                  title={`${item.kind} ${item.name} (${item.line}:${item.column})`}
                >
                  {item.name}
                </button>
                {index < outlinePath.length - 1 && (
                  <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground/35" />
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function EditorStatusBar({
  activeTab,
  projectPath,
  onDismissAiDiff,
}: {
  activeTab: EditorTab
  projectPath?: string | null
  onDismissAiDiff: () => void
}) {
  const stats = useMemo(
    () => getEditorStats(activeTab.content),
    [activeTab.content]
  )
  const relativePath = relativeEditorPath(projectPath, activeTab.filePath)
  const editorWordWrap = usePreferencesStore((state) => state.editorWordWrap)
  const setPreference = usePreferencesStore((state) => state.set)
  const diagnosticsByFile = useEditorDiagnosticsStore(
    (state) => state.diagnosticsByFile
  )
  const diagnosticCounts = useMemo(
    () => countEditorDiagnostics(selectAllEditorDiagnostics(diagnosticsByFile)),
    [diagnosticsByFile]
  )
  const diagnosticTotal =
    diagnosticCounts.error +
    diagnosticCounts.warning +
    diagnosticCounts.info +
    diagnosticCounts.hint
  const revealActiveFileInExplorer = useCallback(() => {
    usePreferencesStore.getState().setMultiple({
      sidebarOpen: true,
      editorSidebarView: "files",
    })
    dispatchEditorRevealFile(activeTab.filePath, { defer: true })
  }, [activeTab.filePath])

  if (activeTab.diff || (activeTab.fileKind ?? "text") !== "text") {
    return (
      <div
        data-diff-status={activeTab.diff ? true : undefined}
        className="editor-status"
      >
        <button
          type="button"
          onClick={revealActiveFileInExplorer}
          className="min-w-0 truncate rounded px-1 py-px text-left font-mono transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none"
          title={`Reveal ${activeTab.filePath} in Explorer`}
          aria-label={`Reveal ${relativePath} in Explorer`}
        >
          {relativePath}
        </button>
        <div className="flex-1" />
        <span className="shrink-0 capitalize">
          {activeTab.diff
            ? `${editorDiffLabel(activeTab.diff)} · Read-only comparison`
            : `${activeTab.fileKind ?? "file"} preview`}
        </span>
      </div>
    )
  }

  return (
    <div className="editor-status">
      <button
        type="button"
        onClick={revealActiveFileInExplorer}
        className="editor-status-path min-w-0 truncate rounded px-1 py-px text-left transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none"
        title={`Reveal ${activeTab.filePath} in Explorer`}
        aria-label={`Reveal ${relativePath} in Explorer`}
      >
        {relativePath}
      </button>
      <div className="flex-1" />
      {activeTab.aiBaselineContent !== null && (
        <button
          type="button"
          onClick={onDismissAiDiff}
          data-ai-diff-dismiss
          className="editor-ai-modified flex shrink-0 items-center gap-1 rounded px-1 py-0.5 font-medium transition-colors hover:bg-muted"
          title="Dismiss AI diff highlighting"
        >
          AI modified
          <XIcon className="size-3" aria-hidden />
        </button>
      )}
      {activeTab.isDirty && (
        <span className="editor-status-modified flex shrink-0 items-center gap-1.5">
          <span className="editor-unsaved" />
          Modified
        </span>
      )}
      {diagnosticTotal > 0 && (
        <span
          className="flex shrink-0 items-center gap-1.5 px-1.5 py-0.5"
          aria-label={`Diagnostics: ${diagnosticCounts.error} errors, ${diagnosticCounts.warning} warnings`}
        >
          {diagnosticCounts.error > 0 && (
            <span className="flex items-center gap-0.5 text-destructive">
              <CircleAlertIcon className="size-3" aria-hidden />
              {diagnosticCounts.error}
            </span>
          )}
          {diagnosticCounts.warning > 0 && (
            <span className="flex items-center gap-0.5 text-warning">
              <TriangleAlertIcon className="size-3" aria-hidden />
              {diagnosticCounts.warning}
            </span>
          )}
          {diagnosticCounts.error === 0 && diagnosticCounts.warning === 0 && (
            <span className="flex items-center gap-0.5">
              <CircleAlertIcon className="size-3" aria-hidden />
              {diagnosticCounts.info + diagnosticCounts.hint}
            </span>
          )}
        </span>
      )}
      <span className="shrink-0">
        Ln {activeTab.cursorLine}, Col {activeTab.cursorColumn}
      </span>
      {activeTab.selectionCharCount > 0 && (
        <span className="editor-selection shrink-0">
          {formatSelectionStats(
            activeTab.selectionLineCount,
            activeTab.selectionCharCount
          )}
        </span>
      )}
      <span className="editor-file-stats shrink-0">
        {stats.lines} {stats.lines === 1 ? "line" : "lines"} · {stats.size}
      </span>
      <span className="editor-encoding shrink-0">UTF-8</span>
      <span className="editor-language flex shrink-0 items-center gap-1.5">
        <FileGlyph name={activeTab.filePath} size={14} />
        {activeTab.language}
      </span>
      <button
        type="button"
        onClick={() => setPreference("editorWordWrap", !editorWordWrap)}
        className="editor-wrap grid size-6 shrink-0 place-items-center rounded hover:bg-muted aria-pressed:bg-muted aria-pressed:text-foreground"
        aria-label="Toggle word wrap"
        aria-pressed={editorWordWrap}
        title={editorWordWrap ? "Disable word wrap" : "Enable word wrap"}
      >
        <WrapTextIcon className="size-3.5" />
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Editor display options"
            title="Editor display options"
          >
            <SlidersHorizontalIcon className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" className="w-48">
          <DropdownMenuLabel>Editor display</DropdownMenuLabel>
          {displayOptions.map(([setting, label]) => (
            <DisplayOption key={setting} setting={setting} label={label} />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

const displayOptions = [
  ["editorWordWrap", "Word wrap"],
  ["editorMinimap", "Minimap"],
  ["editorStickyScroll", "Sticky scroll"],
  ["editorRenderWhitespace", "Render whitespace"],
  ["editorInlayHints", "Inlay hints"],
  ["editorLineNumbers", "Line numbers"],
] as const

function DisplayOption({
  setting,
  label,
}: {
  setting: (typeof displayOptions)[number][0]
  label: string
}) {
  const checked = usePreferencesStore((state) => state[setting])
  return (
    <DropdownMenuCheckboxItem
      checked={checked}
      onCheckedChange={(value) =>
        usePreferencesStore.getState().set(setting, value)
      }
      onSelect={(event) => event.preventDefault()}
    >
      {label}
    </DropdownMenuCheckboxItem>
  )
}

function formatSelectionStats(lineCount: number, charCount: number): string {
  const lines = lineCount > 1 ? `${lineCount} lines, ` : ""
  return `Sel ${lines}${charCount} ${charCount === 1 ? "char" : "chars"}`
}

function getEditorStats(content: string): { lines: number; size: string } {
  const lines = content.length === 0 ? 1 : content.split(/\r\n|\r|\n/g).length
  const bytes = new TextEncoder().encode(content).byteLength
  return { lines, size: formatBytes(bytes) }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${formatCompactNumber(kb)} KB`
  return `${formatCompactNumber(kb / 1024)} MB`
}

function formatCompactNumber(value: number): string {
  return value >= 10 ? value.toFixed(0) : value.toFixed(1)
}

type TabContextEvent =
  | React.MouseEvent<HTMLDivElement>
  | React.KeyboardEvent<HTMLDivElement>

function TabItem({
  tab,
  isActive,
  onClick,
  onContextMenu,
  onTogglePin,
  onClose,
}: {
  tab: EditorTab
  isActive: boolean
  onClick: () => void
  onContextMenu: (e: TabContextEvent) => void
  onTogglePin: (e: React.MouseEvent<HTMLButtonElement>) => void
  onClose: (e: React.MouseEvent) => void
}) {
  return (
    <div
      role="tab"
      aria-selected={isActive}
      tabIndex={isActive ? 0 : -1}
      onClick={onClick}
      onDoubleClick={() => {
        if (tab.diff) useEditorStore.getState().openDiff(tab.diff)
        else
          void useEditorStore
            .getState()
            .openFile(tab.filePath, { reloadExisting: false })
      }}
      onContextMenu={onContextMenu}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          onContextMenu(e)
          return
        }
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          onClick()
        }
      }}
      onAuxClick={(e) => {
        // Middle click closes — standard VS Code UX.
        if (e.button === 1) {
          e.preventDefault()
          onClose(e as unknown as React.MouseEvent)
        }
      }}
      title={
        tab.diff
          ? `${tab.filePath} (${editorDiffLabel(tab.diff)})`
          : tab.filePath
      }
      className="editor-document-tab"
    >
      {tab.isPinned && (
        <button
          type="button"
          onClick={onTogglePin}
          tabIndex={isActive ? 0 : -1}
          aria-label="Unpin editor"
          aria-pressed={true}
          title="Unpin editor"
          className="flex size-3.5 shrink-0 items-center justify-center rounded-sm text-primary hover:bg-muted-foreground/20"
        >
          <PinIcon className="size-2.5" aria-hidden />
        </button>
      )}
      <FileGlyph name={tab.filePath} size={16} />
      <span
        className={cn("min-w-0 flex-1 truncate", tab.isPreview && "italic")}
      >
        {tab.fileName}
      </span>
      {tab.diff && (
        <span className="shrink-0 text-[10px] text-muted-foreground">
          {editorDiffLabel(tab.diff)}
        </span>
      )}
      {/* Close / dirty — dirty tabs show a dot in the close slot by default,
          hover swaps to X so the user always has a one-click close. */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          onClose(e)
        }}
        tabIndex={isActive ? 0 : -1}
        aria-label={tab.isDirty ? "Close (unsaved changes)" : "Close"}
        className="editor-tab-close"
        data-dirty={tab.isDirty || undefined}
      >
        {tab.isDirty && <span className="editor-unsaved" aria-hidden />}
        <XIcon className="size-3.5" aria-hidden />
      </button>
    </div>
  )
}

interface EditorTabContextAction {
  id: string
  label: string
  icon: React.ReactNode
  hint?: string
  detail?: string
  disabled?: boolean
  run: () => void
}

interface EditorMenuProps {
  position: ContextMenuPosition
  actions: readonly EditorTabContextAction[]
  onClose: () => void
}

function EditorTabContextMenu(props: EditorMenuProps) {
  if (!affectUI) return <ClassicEditorTabContextMenu {...props} />
  return (
    <PositionedContextMenu
      position={props.position}
      aria-label="Editor tab actions"
      width={264}
      onClose={props.onClose}
      items={props.actions.map(({ id, hint, run, ...item }) => ({
        ...item,
        description: hint,
        divider: id === "close",
        onSelect: run,
      }))}
    />
  )
}

function ClassicEditorTabContextMenu({
  position,
  actions,
  onClose,
}: EditorMenuProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onClose])

  const width = 260
  const height = Math.min(360, actions.length * 34 + 12)
  const left =
    typeof window === "undefined"
      ? position.x
      : Math.max(8, Math.min(position.x, window.innerWidth - width - 8))
  const top =
    typeof window === "undefined"
      ? position.y
      : Math.max(8, Math.min(position.y, window.innerHeight - height - 8))

  return createPortal(
    <div
      className="fixed inset-0 z-50"
      onMouseDown={onClose}
      onContextMenu={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div
        role="menu"
        aria-label="Editor tab actions"
        className="absolute w-[260px] rounded-md border border-border/60 bg-popover p-1 text-xs text-popover-foreground shadow-xl shadow-black/25"
        style={{ left, top }}
        onMouseDown={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.preventDefault()}
      >
        {actions.map((action) => (
          <button
            key={action.id}
            type="button"
            role="menuitem"
            disabled={action.disabled}
            onClick={() => {
              if (action.disabled) return
              action.run()
              onClose()
            }}
            className={cn(
              "flex h-8 w-full items-center justify-between gap-3 rounded px-2 text-left transition-colors",
              action.disabled
                ? "cursor-default text-muted-foreground/40"
                : "text-popover-foreground hover:bg-muted"
            )}
          >
            <span className="min-w-0 truncate">{action.label}</span>
            {(action.hint || action.detail) && (
              <span className="max-w-[110px] shrink-0 truncate text-[10px] text-muted-foreground">
                {action.hint || action.detail}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>,
    document.body
  )
}
