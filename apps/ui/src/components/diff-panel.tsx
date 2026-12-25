import "./diff-panel.css"
import "@/preview/live-changes.css"
import { affectUI } from "@/lib/ui-preview"
import { LiveReview, useReviewState } from "@/preview/live-review"
import { FileGlyph } from "@/preview/patch-ui"
import { DiffFileHunks, hunkKey } from "./diff-file-hunks"
import {
  ChangedFilesFilter,
  CleanDiffSidebar,
  DiffSidebarEmpty,
} from "./diff-panel-sidebar"
import type { GitPanelTab } from "./git-panel/git-panel-utils"
import { copyText } from "@/lib/clipboard"
import {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  type CSSProperties,
} from "react"
import { cn } from "@/lib/utils"
import { PanelTabs } from "@/components/ui/panel-tabs"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import {
  Maximize2Icon,
  WrapTextIcon,
  RefreshCwIcon,
  PlusIcon,
  MinusIcon,
  Columns2Icon,
  Rows2Icon,
  PanelLeftIcon,
  FilePenLineIcon,
  FileCheck2Icon,
  FileDiffIcon,
  GitBranchIcon,
  SearchIcon,
  CopyIcon,
  ClipboardCopyIcon,
  CheckIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  FileCode2Icon,
} from "lucide-react"
import {
  gitApplyHunk,
  gitDiff,
  gitDiffStaged,
  gitStage,
  gitUnstage,
} from "@/services/backend/gitApi"
import { useChatStore } from "@/lib/chat-store"
import { useEditorStore } from "@/lib/editor-store"
import { getFileIconUrl } from "@/lib/file-icons"
import { useSettingsStore } from "@/lib/settings-store"
import { useVisibilityInterval } from "@/hooks/use-visibility-interval"
import { useDiffFileListResize } from "@/hooks/use-diff-file-list-resize"
import {
  isPathInWorkspace,
  normalizeWorkspaceGitKey,
  useWorkspaceGit,
} from "@/lib/workspace-git-store"
import { createLogger } from "@/lib/logger"
import { parseGitDiff, type DiffFile, type DiffHunk } from "@/lib/git-diff"
import { HttpError } from "@/lib/errors/types"
import { toast } from "@/lib/toast"
import { dispatchEditorRevealFile } from "@/lib/editor-reveal-event"
import { resolveWorkspaceFilePath } from "@/lib/editor-path"
import { editorDiffKey, type EditorDiffTarget } from "@/lib/editor-diff"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"

// M11: route catches through the shared logger.
const log = createLogger("diff-panel")

interface DiffPanelProps {
  open: boolean
  onClose: () => void
  cwd?: string
  /** When set, auto-refresh keys off THIS thread's stream end (per-pane);
   *  falls back to the globally active thread when omitted. */
  threadId?: string | null
  /** A fixed comparison document; never fall back to a different file. */
  fileTarget?: EditorDiffTarget
  /** Start on a workspace selection while keeping the file list and both change sets available. */
  initialDiff?: EditorDiffTarget
  /** The workspace can expand a review or open a single change from Git. */
  reviewMode?: "expandable" | "dialog"
  onOpenFile?: (path: string) => void
  onOpenGit?: (tab: GitPanelTab) => void
  /** The editor sidebar lists files and opens their comparisons in editor tabs. */
  onSelectDiff?: (target: EditorDiffTarget, preview: boolean) => void
  selectedDiff?: EditorDiffTarget | null
}

type DiffViewMode = "unified" | "split"

// ------------------------------------------------------------------
// Tiny presentational helpers — keep them out of the main render so the
// JSX reads top-to-bottom as layout, not as inline style soup.
// ------------------------------------------------------------------

function StatPill({
  kind,
  value,
  size = "sm",
}: {
  kind: "add" | "del"
  value: number
  size?: "xs" | "sm"
}) {
  if (value <= 0) return null
  return (
    <span
      className={cn(
        "diff-stat inline-flex items-center font-medium tabular-nums",
        size === "xs" ? "text-[10px]" : "text-[11px]",
        kind === "add" ? "text-success" : "text-destructive"
      )}
    >
      {kind === "add" ? "+" : "−"}
      {value}
    </span>
  )
}

function StatusBadge({ kind }: { kind: "new" | "del" | "mod" }) {
  const map = {
    new: {
      label: "N",
      title: "New file",
      cls: "text-success",
    },
    del: {
      label: "D",
      title: "Deleted",
      cls: "text-destructive",
    },
    mod: {
      label: "M",
      title: "Modified",
      cls: "text-warning",
    },
  } as const
  const v = map[kind]
  return (
    <span
      title={v.title}
      className={cn(
        "inline-flex size-4 items-center justify-center text-[10px] font-medium",
        v.cls
      )}
    >
      {v.label}
    </span>
  )
}

function ToolbarButton({
  onClick,
  disabled,
  title,
  children,
  active,
  className,
}: {
  onClick?: () => void
  disabled?: boolean
  title: string
  children: React.ReactNode
  active?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={cn("diff-toolbar-button", active && "is-active", className)}
    >
      {children}
    </button>
  )
}

/** A fixed editor comparison has no change-set tabs to label its content. */
function DiffBody({
  source,
  ...props
}: React.ComponentProps<"div"> & { source?: "staged" | "unstaged" }) {
  return source ? (
    <TabsContent value={source} tabIndex={-1} {...props} />
  ) : (
    <div {...props} />
  )
}

export function DiffPanel({
  open,
  onClose,
  cwd,
  threadId,
  fileTarget,
  initialDiff,
  reviewMode,
  onOpenFile,
  onOpenGit,
  onSelectDiff,
  selectedDiff,
}: DiffPanelProps) {
  const listOnly = Boolean(onSelectDiff)
  const {
    status,
    isRepo,
    error: statusError,
    refresh: refreshStatus,
  } = useWorkspaceGit(cwd, {
    enabled: open && !!onOpenGit,
  })
  const untracked = status?.untracked.length ?? 0
  const [expanded, setExpanded] = useState(false)
  const diffWordWrap = useSettingsStore((state) => state.diffWordWrap)
  const diffStyle = useSettingsStore((state) => state.diffStyle)
  const updateSettings = useSettingsStore((state) => state.update)
  const [files, setFiles] = useState<DiffFile[]>([])
  const [stagedFiles, setStagedFiles] = useState<DiffFile[]>([])
  const [loading, setLoading] = useState(listOnly && open && !!cwd)
  /** Server capped the diff payload; the view is showing a prefix. */
  const [unstagedTruncated, setUnstagedTruncated] = useState(false)
  const [stagedTruncated, setStagedTruncated] = useState(false)
  const initialSelection = initialDiff?.cwd === cwd ? initialDiff : undefined
  const [selectedFile, setSelectedFile] = useState<string | null>(
    initialSelection?.path ?? null
  )
  const [viewMode, setViewMode] = useState<DiffViewMode | null>(null)
  const [stagedSelected, setShowStaged] = useState(
    initialSelection?.source === "staged"
  )
  const showStaged = fileTarget
    ? fileTarget.source === "staged"
    : stagedSelected
  const diffTruncated = showStaged ? stagedTruncated : unstagedTruncated
  useEffect(() => {
    if (listOnly && selectedDiff && selectedDiff.cwd === cwd) {
      setShowStaged(selectedDiff.source === "staged")
    }
  }, [listOnly, selectedDiff, cwd])
  const [collapsedHunks, setCollapsedHunks] = useState<Set<string>>(new Set())
  const [fileListOpen, setFileListOpen] = useState(!affectUI)
  const fileListToggleRef = useRef<HTMLButtonElement>(null)
  const [filter, setFilter] = useState("")
  const [copied, setCopied] = useState<DiffFile | null>(null)
  const review = useReviewState(showStaged)
  const { reconcile, reset } = review
  const scrollRef = useRef<HTMLDivElement>(null)
  const [pendingAction, setPendingAction] = useState(false)
  const [hunkConflict, setHunkConflict] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const inFlightRef = useRef<{ repeat: boolean } | null>(null)
  const lastDiffTextRef = useRef("")
  const openDiffFile = useCallback(
    (file: DiffFile | null | undefined) => {
      if (!cwd || !file || file.isDeleted) return
      const path = resolveWorkspaceFilePath(cwd, file.name)
      if (onOpenFile) {
        setExpanded(false)
        if (reviewMode === "dialog") onClose()
        return onOpenFile(path)
      }
      if (fileTarget) {
        void useEditorStore.getState().openFile(path)
        return
      }
      dispatchEditorRevealFile(path, {
        defer: true,
      })
    },
    [cwd, fileTarget, onOpenFile, onClose, reviewMode]
  )
  const lastStagedTextRef = useRef("")
  const targetSource = fileTarget?.source

  const refresh = useCallback(
    async function refreshDiff(silent = false): Promise<void> {
      if (!cwd) return
      if (inFlightRef.current) {
        // A mutation may finish during a poll. Read again once the older
        // request has settled so it can't overwrite the updated comparison.
        if (!silent) {
          inFlightRef.current.repeat = true
          setLoading(true)
        }
        return
      }
      const request = { repeat: false }
      inFlightRef.current = request
      if (!silent) setLoading(true)
      try {
        const [unstaged, staged] = await Promise.all([
          targetSource === "staged" ? null : gitDiff(cwd),
          targetSource === "unstaged" ? null : gitDiffStaged(cwd),
        ])
        if (inFlightRef.current !== request || request.repeat) return
        setLoadError(null)
        const text = (unstaged?.diff_text as string) || ""
        const stagedText = (staged?.diff_text as string) || ""
        // The server bounds the payload (see DISPLAY_DIFF_MAX_BYTES). Say so
        // rather than rendering a prefix that looks like the complete diff.
        setUnstagedTruncated(unstaged?.truncated === true)
        setStagedTruncated(staged?.truncated === true)
        if (text !== lastDiffTextRef.current) {
          lastDiffTextRef.current = text
          const parsed = parseGitDiff(text)
          setFiles(parsed)
          reconcile(parsed, false)
        }
        if (stagedText !== lastStagedTextRef.current) {
          lastStagedTextRef.current = stagedText
          const parsed = parseGitDiff(stagedText)
          setStagedFiles(parsed)
          reconcile(parsed, true)
        }
      } catch (error) {
        if (inFlightRef.current !== request || request.repeat) return
        setLoadError(
          error instanceof Error ? error.message : "Could not load changes."
        )
      } finally {
        if (inFlightRef.current === request) {
          inFlightRef.current = null
          if (request.repeat) void refreshDiff()
          else setLoading(false)
        }
      }
    },
    [cwd, reconcile, targetSource]
  )

  useEffect(() => {
    inFlightRef.current = null
    setFiles([])
    setStagedFiles([])
    setStagedTruncated(false)
    setUnstagedTruncated(false)
    setCollapsedHunks(new Set())
    reset()
    setLoadError(null)
    if (open && cwd) {
      lastDiffTextRef.current = ""
      lastStagedTextRef.current = ""
      refresh()
    }
    return () => {
      inFlightRef.current = null
    }
  }, [open, cwd, refresh, reset])

  const isStreaming = useChatStore((s) => {
    const tid = threadId ?? s.activeThreadId
    return tid ? (s.streamingByThread[tid]?.isStreaming ?? false) : false
  })
  const prevStreamingRef = useRef(false)
  useEffect(() => {
    if (open && cwd && prevStreamingRef.current && !isStreaming) refresh()
    prevStreamingRef.current = isStreaming
  }, [isStreaming, open, cwd, refresh])

  useEffect(() => {
    if (!open || !cwd) return
    const workspaceKey = normalizeWorkspaceGitKey(cwd)
    let pending: ReturnType<typeof setTimeout> | null = null
    let headChanged = false
    const onFileChanged = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          source?: string
          kind?: string
          cwd?: string
          projectPath?: string
          path?: string
        }>
      ).detail
      if (workspaceKey) {
        const eventPath = detail?.cwd || detail?.projectPath || detail?.path
        if (eventPath && !isPathInWorkspace(workspaceKey, eventPath)) return
      }
      if (pending) clearTimeout(pending)
      // One mutation can affect a Git dialog, a pane and an editor tab.
      // Refresh each open comparison in this checkout, including the sender.
      if (detail?.source === "diff-review") {
        pending = null
        headChanged = false
        void refresh()
        return
      }
      headChanged ||=
        event.type === "betterc0de:git-commit" ||
        detail?.kind === "pull" ||
        detail?.kind === "checkout"
      pending = setTimeout(() => {
        void refresh(!headChanged)
        headChanged = false
        pending = null
      }, 300)
    }
    // The editor can stage and commit from other surfaces without writing
    // a file. Coalesce those notifications with the file watcher above.
    const events = ["betterc0de:file-changed"]
    if (listOnly) events.push("betterc0de:git-mutated", "betterc0de:git-commit")
    for (const name of events) window.addEventListener(name, onFileChanged)
    return () => {
      for (const name of events) window.removeEventListener(name, onFileChanged)
      if (pending) clearTimeout(pending)
    }
  }, [open, cwd, refresh, listOnly])

  // Visibility-aware refresh: 5s poll while the window is visible + the
  // diff panel is open. Pauses automatically when the user switches away.
  useVisibilityInterval(
    () => {
      refresh(true)
    },
    5000,
    { enabled: open && !!cwd }
  )

  const notifyChange = useCallback(
    (path: string) => {
      window.dispatchEvent(
        new CustomEvent("betterc0de:file-changed", {
          detail: { cwd, path, source: "diff-review" },
        })
      )
    },
    [cwd]
  )

  // Collapsed changes are remembered by their number in the file, and staging
  // one renumbers the rest: a change nobody has seen must not end up hidden.
  const expandHunks = useCallback((filePath: string) => {
    setCollapsedHunks((prev) => {
      const next = [...prev].filter(
        (key) =>
          !key.startsWith(`staged:${filePath}:`) &&
          !key.startsWith(`unstaged:${filePath}:`)
      )
      return next.length === prev.size ? prev : new Set(next)
    })
  }, [])

  const handleFileAction = useCallback(
    async (filePath: string) => {
      if (!cwd) return
      setPendingAction(true)
      setHunkConflict(null)
      try {
        await (showStaged ? gitUnstage : gitStage)(cwd, [filePath])
        expandHunks(filePath)
        notifyChange(filePath)
      } catch (error) {
        const message = showStaged
          ? "Failed to unstage file"
          : "Failed to stage file"
        log.warn(message, filePath, error)
        toast.error(message, {
          description:
            error instanceof Error ? error.message : "Please try again.",
          id: `git-file-action:${filePath}`,
        })
      } finally {
        setPendingAction(false)
      }
    },
    [cwd, expandHunks, notifyChange, showStaged]
  )

  const handleHunkAction = useCallback(
    async (
      filePath: string,
      hunk: DiffHunk,
      _hunkIndex: number,
      action: "accept" | "reject" | "unstage"
    ) => {
      if (!cwd || !hunk.patch) return
      setPendingAction(true)
      setHunkConflict(null)
      try {
        await gitApplyHunk({
          cwd,
          path: filePath,
          source: showStaged ? "staged" : "unstaged",
          action,
          patch: hunk.patch,
        })
        expandHunks(filePath)
        notifyChange(filePath)
      } catch (error) {
        if (error instanceof HttpError && error.status === 409) {
          const message =
            "This hunk changed since it was loaded. The diff was refreshed; review the latest version before trying again."
          setHunkConflict(message)
          toast.warning("Hunk review needs attention", {
            description: message,
            id: `git-hunk-conflict:${filePath}`,
          })
          await refresh()
        } else {
          log.warn("Failed to apply hunk action:", action, filePath, error)
          toast.error("Hunk action failed", {
            description:
              error instanceof Error ? error.message : "Please try again.",
            id: `git-hunk-action:${filePath}`,
          })
        }
      } finally {
        setPendingAction(false)
      }
    },
    [cwd, expandHunks, notifyChange, refresh, showStaged]
  )

  const toggleHunk = useCallback((fileHunkKey: string) => {
    setCollapsedHunks((prev) => {
      const next = new Set(prev)
      if (next.has(fileHunkKey)) next.delete(fileHunkKey)
      else next.add(fileHunkKey)
      return next
    })
  }, [])

  const displayFiles = showStaged ? stagedFiles : files
  // The backend returns a prefix cut at a newline. Only the final file
  // can be partial, and its last hunk may be incomplete.
  const partialFile = diffTruncated ? displayFiles.at(-1) : undefined
  const actionsDisabled = (file: DiffFile) =>
    loading || !!loadError || pendingAction || file === partialFile
  const filteredFiles = useMemo(() => {
    if (!filter.trim()) return displayFiles
    const q = filter.trim().toLowerCase()
    return displayFiles.filter((f) => f.name.toLowerCase().includes(q))
  }, [displayFiles, filter])

  const activeFile = fileTarget
    ? displayFiles.find((file) => file.name === fileTarget.path)
    : (selectedFile && displayFiles.find((f) => f.name === selectedFile)) ||
      filteredFiles[0] ||
      displayFiles[0]
  // The notice is about one file on one side of one checkout.
  useEffect(() => setHunkConflict(null), [cwd, showStaged, activeFile?.name])
  const totalAdd = displayFiles.reduce((s, f) => s + f.additions, 0)
  const totalDel = displayFiles.reduce((s, f) => s + f.deletions, 0)

  const activeFileName = activeFile?.name.split("/").pop() || activeFile?.name
  const activeFileDir = activeFile?.name.includes("/")
    ? activeFile.name.slice(0, activeFile.name.lastIndexOf("/") + 1)
    : ""
  const effectiveViewMode =
    diffStyle === "stacked"
      ? "unified"
      : (viewMode ??
        (fileTarget || (affectUI && expanded) ? "split" : "unified"))
  const fileListVisible =
    !fileTarget && (listOnly || (fileListOpen && displayFiles.length > 0))
  const fileListResize = useDiffFileListResize(
    open && fileListVisible && !listOnly
  )

  function hunkToggle(file: DiffFile) {
    if (!file.hunks.length) return null
    const keys = file.hunks.map((_, i) =>
      hunkKey(file, i, showStaged ? "staged" : "unstaged")
    )
    const allCollapsed = keys.every((key) => collapsedHunks.has(key))
    return (
      <ToolbarButton
        title={allCollapsed ? "Expand all hunks" : "Collapse all hunks"}
        onClick={() =>
          setCollapsedHunks((prev) => {
            const next = new Set(prev)
            for (const key of keys) {
              if (allCollapsed) next.delete(key)
              else next.add(key)
            }
            return next
          })
        }
      >
        {allCollapsed ? (
          <ChevronsUpDownIcon className="size-3.5" />
        ) : (
          <ChevronsDownUpIcon className="size-3.5" />
        )}
      </ToolbarButton>
    )
  }

  function renderHunks(file: DiffFile) {
    return (
      <DiffFileHunks
        activeFile={file}
        source={showStaged ? "staged" : "unstaged"}
        collapsedHunks={collapsedHunks}
        toggleHunk={toggleHunk}
        handleHunkAction={handleHunkAction}
        disabled={actionsDisabled(file)}
        effectiveViewMode={effectiveViewMode}
        diffWordWrap={diffWordWrap}
      />
    )
  }

  async function copyDiff(file: DiffFile) {
    if (await copyText(file.rawText)) {
      setCopied(file)
      setTimeout(() => setCopied((prev) => (prev === file ? null : prev)), 1500)
    }
  }

  const fileListToggle = (
    <button
      ref={fileListToggleRef}
      type="button"
      className="diff-toolbar-button diff-file-list-toggle"
      aria-label={fileListVisible ? "Hide file list" : "Show file list"}
      title={fileListVisible ? "Hide file list" : "Show file list"}
      aria-expanded={fileListVisible}
      onClick={() => {
        setFileListOpen((value) => !value)
        requestAnimationFrame(() =>
          fileListToggleRef.current?.focus({ preventScroll: true })
        )
      }}
    >
      <PanelLeftIcon className="size-3.5" aria-hidden="true" />
    </button>
  )

  if (!open) return null

  const source = showStaged ? "staged" : "unstaged"
  const noRepo = listOnly && isRepo === false && !!onOpenGit
  const hasChanges = displayFiles.length > 0
  // Status and the two bounded diffs refresh independently. Never infer a
  // clean tree from an empty or truncated comparison.
  const cleanTree =
    listOnly &&
    status?.is_clean &&
    !statusError &&
    !loadError &&
    !loading &&
    !unstagedTruncated &&
    !stagedTruncated &&
    !files.length &&
    !stagedFiles.length &&
    !untracked &&
    !!cwd &&
    !!onOpenGit
  const openChanges = onOpenGit && (() => onOpenGit("changes"))
  const reviewPanel = (
    <section
      className={cn(
        "diff-panel",
        listOnly && "diff-panel-files",
        fileTarget && "diff-panel-document"
      )}
      aria-label="File changes"
      aria-busy={loading}
    >
      <div className="diff-toolbar diff-review-toolbar">
        {fileTarget ? (
          <div className="diff-comparison-label">
            <FileDiffIcon className="size-3.5" aria-hidden="true" />
            <span>{showStaged ? "HEAD → Index" : "Index → Working tree"}</span>
          </div>
        ) : (
          <PanelTabs
            className="diff-tabs"
            label="Change set"
            items={[
              {
                value: "unstaged",
                label: "Unstaged",
                icon: FilePenLineIcon,
                count: files.length,
              },
              {
                value: "staged",
                label: "Staged",
                icon: FileCheck2Icon,
                count: stagedFiles.length,
              },
            ]}
          />
        )}
        {!affectUI && !listOnly && !fileTarget && (
          <div
            className="diff-total"
            aria-label={`${totalAdd} added, ${totalDel} removed lines`}
          >
            <StatPill kind="add" value={totalAdd} />
            <StatPill kind="del" value={totalDel} />
          </div>
        )}
        <div className="diff-view-controls">
          {affectUI &&
            !listOnly &&
            !fileTarget &&
            displayFiles.length > 0 &&
            fileListToggle}
          {!listOnly && (
            <>
              <div
                className="diff-layout-control"
                role="group"
                aria-label="Diff layout"
              >
                <ToolbarButton
                  title="Unified view"
                  active={effectiveViewMode === "unified"}
                  onClick={() => setViewMode("unified")}
                >
                  <Rows2Icon className="size-3.5" />
                  <span>Unified</span>
                </ToolbarButton>
                <ToolbarButton
                  title="Split view"
                  active={effectiveViewMode === "split"}
                  onClick={() => {
                    setViewMode("split")
                    if (diffStyle === "stacked")
                      void updateSettings({ diff_style: "auto" })
                  }}
                >
                  <Columns2Icon className="size-3.5" />
                  <span>Split</span>
                </ToolbarButton>
              </div>
              <ToolbarButton
                className="diff-wrap-control"
                title={
                  diffWordWrap
                    ? "Disable diff wrapping"
                    : "Enable diff wrapping"
                }
                active={diffWordWrap}
                onClick={() => {
                  void updateSettings({ diff_word_wrap: !diffWordWrap })
                }}
              >
                {affectUI ? (
                  <WrapTextIcon className="size-3.5" />
                ) : (
                  <span>Wrap</span>
                )}
              </ToolbarButton>
            </>
          )}
          <div className="diff-review-actions">
            <ToolbarButton
              title="Refresh changes"
              disabled={loading}
              onClick={() => {
                void refresh()
                if (listOnly && onOpenGit) void refreshStatus()
              }}
            >
              <RefreshCwIcon
                className={cn(
                  "size-3.5",
                  listOnly && loading && "motion-safe:animate-spin"
                )}
              />
            </ToolbarButton>
            {reviewMode === "expandable" && !expanded && (
              <ToolbarButton
                title="Expand review"
                onClick={() => setExpanded(true)}
              >
                <Maximize2Icon className="size-3.5" />
              </ToolbarButton>
            )}
          </div>
        </div>
      </div>
      {loadError && !noRepo && (
        <Alert variant="destructive" className="m-3 w-auto">
          <AlertTitle>Could not load changes</AlertTitle>
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      )}
      {listOnly && diffTruncated && (
        <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
          Change list truncated. The last file may be incomplete and its Git
          actions are disabled.
        </p>
      )}
      <DiffBody
        source={fileTarget ? undefined : source}
        ref={fileListResize.bodyRef}
        className="diff-panel-body"
        data-resizing={fileListResize.isResizing}
        style={
          {
            "--diff-file-list-width": `${fileListResize.width}px`,
          } as CSSProperties
        }
      >
        {fileListVisible && (
          <aside className="diff-file-list" aria-label="Changed files">
            {listOnly && !cleanTree && status?.branch && (
              <div className="diff-sidebar-branch">
                <GitBranchIcon
                  className="size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <strong className="truncate" title={status.branch}>
                  {status.branch}
                </strong>
                <span className="ml-auto shrink-0">
                  {showStaged ? "HEAD → Index" : "Index → Working tree"}
                </span>
              </div>
            )}
            {(!listOnly || hasChanges || loading) && (
              <div className="diff-file-list-header">
                {!affectUI && !listOnly && fileListToggle}
                {listOnly ? (
                  <ChangedFilesFilter value={filter} onChange={setFilter} />
                ) : (
                  <div className="diff-filter">
                    <SearchIcon className="size-3.5" aria-hidden="true" />
                    <input
                      aria-label="Filter changed files"
                      value={filter}
                      onChange={(event) => setFilter(event.target.value)}
                      placeholder="Find a file..."
                    />
                  </div>
                )}
              </div>
            )}
            <ul>
              {filteredFiles.map((file) => {
                const selected = listOnly
                  ? Boolean(
                      cwd &&
                      selectedDiff &&
                      editorDiffKey(selectedDiff) ===
                        editorDiffKey({
                          cwd,
                          path: file.name,
                          source: showStaged ? "staged" : "unstaged",
                        })
                    )
                  : activeFile?.name === file.name
                const name = file.name.split("/").pop() || file.name
                const dir = file.name.includes("/")
                  ? file.name.slice(0, file.name.lastIndexOf("/"))
                  : ""
                return (
                  <li
                    key={file.name}
                    className="diff-file-row"
                    data-active={selected}
                  >
                    <button
                      type="button"
                      className="diff-file-select"
                      aria-current={selected ? "true" : undefined}
                      title={file.name}
                      onClick={() => {
                        if (onSelectDiff && cwd)
                          onSelectDiff(
                            {
                              cwd,
                              path: file.name,
                              source: showStaged ? "staged" : "unstaged",
                            },
                            true
                          )
                        else {
                          setSelectedFile(file.name)
                          if (affectUI) {
                            review.setExpanded([file.name])
                            if (scrollRef.current)
                              scrollRef.current.scrollTop = 0
                          }
                        }
                      }}
                      onDoubleClick={() => {
                        if (onSelectDiff && cwd)
                          onSelectDiff(
                            {
                              cwd,
                              path: file.name,
                              source: showStaged ? "staged" : "unstaged",
                            },
                            false
                          )
                        else openDiffFile(file)
                      }}
                    >
                      {affectUI ? (
                        <FileGlyph name={file.name} />
                      ) : (
                        <img
                          src={getFileIconUrl(name)}
                          alt=""
                          className="size-4 shrink-0"
                        />
                      )}
                      <span className="diff-file-label">
                        <span>{name}</span>
                        {dir && <small>{dir}</small>}
                      </span>
                      <span className="diff-file-stats">
                        <StatPill kind="add" value={file.additions} size="xs" />
                        <StatPill kind="del" value={file.deletions} size="xs" />
                      </span>
                      <StatusBadge
                        kind={
                          file.isNew ? "new" : file.isDeleted ? "del" : "mod"
                        }
                      />
                    </button>
                    <button
                      type="button"
                      className="diff-file-stage"
                      disabled={actionsDisabled(file)}
                      aria-label={`${showStaged ? "Unstage" : "Stage"} ${file.name}`}
                      title={showStaged ? "Unstage file" : "Stage file"}
                      onClick={() => void handleFileAction(file.name)}
                    >
                      {showStaged ? (
                        <MinusIcon className="size-3.5" />
                      ) : (
                        <PlusIcon className="size-3.5" />
                      )}
                    </button>
                  </li>
                )
              })}
              {cleanTree ? (
                <CleanDiffSidebar
                  cwd={cwd}
                  status={status}
                  onOpenGit={onOpenGit}
                />
              ) : noRepo ? (
                <li className="diff-sidebar-empty">
                  <h3>No Git repository</h3>
                  <Button
                    size="xs"
                    variant="outline"
                    type="button"
                    onClick={openChanges}
                  >
                    <GitBranchIcon className="size-3.5" />
                    Open Git
                  </Button>
                </li>
              ) : listOnly &&
                !hasChanges &&
                !loading &&
                !loadError &&
                !diffTruncated ? (
                <DiffSidebarEmpty
                  staged={showStaged}
                  otherCount={showStaged ? files.length : stagedFiles.length}
                  untracked={untracked}
                  onSwitch={() => setShowStaged(!showStaged)}
                  onOpenGit={openChanges}
                />
              ) : (
                !filteredFiles.length && (
                  <li className="diff-no-matches" role="status">
                    {loading
                      ? "Loading changes…"
                      : loadError
                        ? "Changes are unavailable."
                        : filter.trim()
                          ? "No files match your search."
                          : showStaged
                            ? "Nothing staged yet."
                            : "No unstaged changes."}
                  </li>
                )
              )}
            </ul>
            {(!listOnly || hasChanges) && (
              <div className="diff-file-count">
                <span>
                  {filter.trim() ? `${filteredFiles.length} of ` : ""}
                  {displayFiles.length} file{displayFiles.length !== 1 && "s"}{" "}
                  changed
                </span>
                {listOnly && (
                  <>
                    <StatPill kind="add" value={totalAdd} />
                    <StatPill kind="del" value={totalDel} />
                  </>
                )}
              </div>
            )}
          </aside>
        )}
        {fileListVisible && !listOnly && (
          <div
            className="diff-file-list-resizer"
            {...fileListResize.handleProps}
          />
        )}
        {!listOnly && (
          <div className="diff-main">
            {activeFile && !affectUI && (
              <div className="diff-file-header">
                {!fileListVisible && !fileTarget && fileListToggle}
                <img
                  src={getFileIconUrl(activeFileName ?? "")}
                  alt=""
                  className="size-4 shrink-0"
                />
                <div className="diff-active-path" title={activeFile.name}>
                  <span>{activeFileName}</span>
                  {activeFileDir && <small>{activeFileDir.slice(0, -1)}</small>}
                </div>
                <div className="diff-header-stats">
                  <StatPill kind="add" value={activeFile.additions} />
                  <StatPill kind="del" value={activeFile.deletions} />
                </div>
                <span className="diff-hunk-count">
                  {activeFile.hunks.length} change
                  {activeFile.hunks.length !== 1 && "s"}
                </span>
                <div className="diff-header-actions">
                  {hunkToggle(activeFile)}
                  <ToolbarButton
                    title={
                      activeFile.isDeleted
                        ? "Deleted files cannot be opened"
                        : "Open file in editor"
                    }
                    disabled={activeFile.isDeleted}
                    onClick={() => openDiffFile(activeFile)}
                  >
                    <FileCode2Icon className="size-3.5" />
                  </ToolbarButton>
                  <ToolbarButton
                    title="Copy diff to clipboard"
                    onClick={() => void copyDiff(activeFile)}
                  >
                    {copied === activeFile ? (
                      <CheckIcon className="size-3.5 text-success" />
                    ) : (
                      <CopyIcon className="size-3.5" />
                    )}
                  </ToolbarButton>
                </div>
              </div>
            )}
            <div
              ref={scrollRef}
              className={cn(
                "diff-scroll",
                affectUI && "review-surface live-review"
              )}
              tabIndex={0}
              aria-label="Code diff"
            >
              {hunkConflict && (
                <Alert variant="destructive" className="m-3 w-auto">
                  <AlertTitle>Diff changed</AlertTitle>
                  <AlertDescription>{hunkConflict}</AlertDescription>
                </Alert>
              )}
              {diffTruncated && (
                <Alert className="m-3 w-auto">
                  <AlertTitle>Diff truncated</AlertTitle>
                  <AlertDescription>
                    This change set is too large to display in full. The last
                    file may be incomplete and its Git actions are disabled.
                    Review the complete diff in the terminal.
                  </AlertDescription>
                </Alert>
              )}
              {!activeFile && loading && (
                <div className="diff-empty" role="status">
                  <RefreshCwIcon className="size-5" />
                  <p>Loading changes...</p>
                </div>
              )}
              {!activeFile && !loading && !loadError && (
                <div className="diff-empty">
                  <div className="diff-empty-icon">
                    {showStaged ? (
                      <FileDiffIcon className="size-6" />
                    ) : (
                      <CheckIcon className="size-6" />
                    )}
                  </div>
                  <h3>
                    {fileTarget
                      ? diffTruncated
                        ? "File not in the displayed diff"
                        : "No changes in this comparison"
                      : showStaged
                        ? "Nothing staged yet"
                        : untracked
                          ? "New files in Git"
                          : "No unstaged changes"}
                  </h3>
                  <p>
                    {fileTarget
                      ? `${fileTarget.path} has no displayed ${showStaged ? "staged" : "unstaged"} changes.`
                      : showStaged
                        ? "Stage changes to prepare your next commit."
                        : untracked
                          ? `${untracked} untracked file${untracked === 1 ? "" : "s"}. Stage ${untracked === 1 ? "it" : "them"} in Git to review the diff.`
                          : "Edits to tracked files will appear here."}
                  </p>
                  {!fileTarget && !showStaged && !!untracked && onOpenGit && (
                    <Button variant="outline" size="sm" onClick={openChanges}>
                      View in Git
                    </Button>
                  )}
                  {!fileTarget && !showStaged && stagedFiles.length > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setShowStaged(true)}
                    >
                      View staged changes
                    </Button>
                  )}
                  {!fileTarget && showStaged && files.length > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setShowStaged(false)}
                    >
                      View unstaged changes
                    </Button>
                  )}
                </div>
              )}
              {activeFile &&
                (affectUI ? (
                  <LiveReview
                    review={review}
                    files={fileTarget ? [activeFile] : displayFiles}
                    selected={activeFile.name}
                    branch={status?.branch}
                    openFile={openDiffFile}
                    truncated={diffTruncated}
                    actions={(file) => (
                      <>
                        {hunkToggle(file)}
                        <ToolbarButton
                          title="Copy diff to clipboard"
                          onClick={() => void copyDiff(file)}
                        >
                          {copied === file ? (
                            <CheckIcon className="size-3.5 text-success" />
                          ) : (
                            <ClipboardCopyIcon className="size-3.5" />
                          )}
                        </ToolbarButton>
                        <ToolbarButton
                          title={showStaged ? "Unstage file" : "Stage file"}
                          disabled={actionsDisabled(file)}
                          onClick={() => void handleFileAction(file.name)}
                        >
                          {showStaged ? (
                            <MinusIcon className="size-3.5" />
                          ) : (
                            <PlusIcon className="size-3.5" />
                          )}
                        </ToolbarButton>
                      </>
                    )}
                  >
                    {renderHunks}
                  </LiveReview>
                ) : (
                  renderHunks(activeFile)
                ))}
            </div>
          </div>
        )}
      </DiffBody>
    </section>
  )

  const panel = fileTarget ? (
    reviewPanel
  ) : (
    <Tabs
      asChild
      className="gap-0"
      value={source}
      onValueChange={(value) => setShowStaged(value === "staged")}
    >
      {reviewPanel}
    </Tabs>
  )

  if (!expanded && reviewMode !== "dialog") return panel
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) {
          if (reviewMode === "dialog") onClose()
          else setExpanded(false)
        }
      }}
    >
      <DialogContent
        data-live-review-dialog={affectUI || undefined}
        className="flex h-[92vh] w-[96vw] max-w-none flex-col gap-0 overflow-hidden rounded-xl border bg-background p-0 text-foreground sm:max-w-none"
      >
        <DialogTitle className="h-14 shrink-0 truncate border-b px-5 pt-4 pr-16 text-sm">
          Review changes{fileTarget ? ` · ${fileTarget.path}` : ""}
        </DialogTitle>
        <div className="min-h-0 flex-1">{panel}</div>
      </DialogContent>
    </Dialog>
  )
}
