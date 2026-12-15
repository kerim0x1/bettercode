import {
  EditorOpenEditorsList,
  EditorRecentFilesList,
} from "./editor-file-lists"
import { lazy, Suspense, useState } from "react"
import {
  FolderOpenIcon,
  HashIcon,
  ListTreeIcon,
  SearchIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { ErrorBoundary } from "@/components/error-boundary"
import { GitPanel } from "@/components/git-panel"
import type { GitPanelTab } from "@/components/git-panel/git-panel-utils"
import { EditorCodeMapView } from "@/components/sidebar/editor-code-map-view"
import { EditorSearchSidebarView } from "./editor-search-view"
import { EditorReferencesView } from "@/components/sidebar/editor-references-view"
import { ProjectFileTree } from "@/components/file-tree/project-file-tree"
import { useEditorStore } from "@/lib/editor-store"
import {
  buildCodeOutline,
  selectCurrentOutlinePath,
  type CodeOutlineItem,
} from "@/lib/code-outline"
import { openSourceTarget } from "@/lib/source-opener"
import { cn } from "@/lib/utils"
import {
  usePreferencesStore,
  type EditorSidebarView,
} from "@/lib/preferences-store"
import { getFileIconUrl } from "@/lib/file-icons"
import { setDiffViewOpen } from "@/lib/diff-view"

const DiffPanel = lazy(() =>
  import("@/components/diff-panel").then((module) => ({
    default: module.DiffPanel,
  }))
)

/** Keep the selected Git tab when switching between views in this checkout. */
export function EditorModeSidebarContent({
  projectPath,
  view,
}: {
  projectPath: string
  view: EditorSidebarView
}) {
  const appMode = usePreferencesStore((state) => state.appMode)
  const [gitTab, setGitTab] = useState<GitPanelTab>("changes")
  const activeDiff = useEditorStore(
    (state) =>
      state.tabs.find((tab) => tab.id === state.activeTabId)?.diff ?? null
  )
  if (view === "diff") {
    return (
      <div className="h-full overflow-hidden">
        <ErrorBoundary key={projectPath} label="Diff">
          <Suspense
            fallback={
              <p role="status" className="p-3 text-xs text-muted-foreground">
                Loading changes…
              </p>
            }
          >
            <DiffPanel
              open
              cwd={projectPath}
              onClose={() => setDiffViewOpen(false)}
              onOpenGit={
                appMode === "editor"
                  ? (tab) => {
                      setGitTab(tab)
                      usePreferencesStore
                        .getState()
                        .set("editorSidebarView", "source-control")
                    }
                  : undefined
              }
              selectedDiff={activeDiff}
              onSelectDiff={
                appMode === "editor"
                  ? (target, preview) =>
                      useEditorStore.getState().openDiff(target, { preview })
                  : undefined
              }
            />
          </Suspense>
        </ErrorBoundary>
      </div>
    )
  }
  if (view === "source-control") {
    return (
      <div className="h-full overflow-y-auto">
        <ErrorBoundary label="Git">
          <GitPanel
            cwd={projectPath}
            appMode="editor"
            diffTabs={appMode === "editor"}
            editorTab={
              appMode === "editor"
                ? { value: gitTab, onChange: setGitTab }
                : undefined
            }
          />
        </ErrorBoundary>
      </div>
    )
  }
  if (view !== "files" && view !== "agents") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {view === "outline" && <EditorOutlineSidebarView />}
        {view === "search" && (
          <EditorSearchSidebarView projectPath={projectPath} />
        )}
        {view === "map" && (
          <EditorCodeMapView key={projectPath} projectPath={projectPath} />
        )}
        {view === "references" && (
          <EditorReferencesView projectPath={projectPath} />
        )}
      </div>
    )
  }
  return (
    <div className="editor-explorer flex h-full min-h-0 flex-col">
      <EditorOpenEditorsList projectPath={projectPath} />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-sidebar-border/60 pb-1 [scrollbar-width:thin]">
        <ProjectFileTree
          completeRootListing
          sectionTitle="Explorer"
          projectPath={projectPath}
          defaultOpen
          openStorageKey="betterc0de-editor-section:workspace"
          onFileSelect={(relPath, options) => {
            void openSourceTarget(
              { kind: "file", filePath: relPath },
              {
                workspacePath: projectPath,
                preview: options?.preview === true,
              }
            )
          }}
        />
      </div>
      <EditorRecentFilesList projectPath={projectPath} />
    </div>
  )
}

function EditorOutlineSidebarView() {
  const tabs = useEditorStore((s) => s.tabs)
  const activeTabId = useEditorStore((s) => s.activeTabId)
  const setActiveTab = useEditorStore((s) => s.setActiveTab)
  const [query, setQuery] = useState("")
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null
  const outline = activeTab
    ? buildCodeOutline({
        content: activeTab.content,
        language: activeTab.language ?? "plaintext",
        fileName: activeTab.fileName,
      })
    : []
  const currentOutlineIds = new Set(
    activeTab
      ? selectCurrentOutlinePath(outline, activeTab.cursorLine).map(
          (entry) => entry.id
        )
      : []
  )
  const term = query.trim().toLowerCase()
  const filtered = term
    ? outline.filter(
        (entry) =>
          entry.name.toLowerCase().includes(term) ||
          entry.kind.toLowerCase().includes(term) ||
          entry.detail?.toLowerCase().includes(term)
      )
    : outline

  const jumpToSymbol = (entry: CodeOutlineItem) => {
    if (!activeTab) return
    setActiveTab(activeTab.id)
    window.dispatchEvent(
      new CustomEvent("betterc0de:editor-goto-line", {
        detail: {
          filePath: activeTab.filePath,
          line: entry.line,
          column: entry.column,
        },
      })
    )
  }

  if (!activeTab) {
    return (
      <div className="flex flex-col items-center gap-2 px-4 pt-9 text-center text-xs text-muted-foreground">
        <ListTreeIcon className="size-5" />
        <p>Open a file to see its symbols.</p>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0 border-b border-sidebar-border/60 p-2">
        <div className="flex items-center gap-2 px-1 py-1 text-xs">
          <img
            alt=""
            className="size-4"
            src={getFileIconUrl(activeTab.fileName)}
          />
          <p className="flex-1 truncate font-medium">{activeTab.fileName}</p>
          <p className="truncate text-[11px] text-muted-foreground">
            {activeTab.language}
          </p>
        </div>
        <label className="mt-1 flex h-8 items-center gap-2 rounded-md border border-sidebar-border bg-background/50 px-2 focus-within:ring-1 focus-within:ring-ring">
          <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            aria-label="Filter symbols"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter symbols"
            className="min-w-0 flex-1 bg-transparent text-xs text-sidebar-foreground outline-none placeholder:text-muted-foreground"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {filtered.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <HashIcon className="size-5 text-muted-foreground" />
            <p className="mt-2 text-xs text-muted-foreground">
              {outline.length === 0
                ? "No outline symbols found for this file."
                : "No matching symbols."}
            </p>
          </div>
        ) : (
          <div className="space-y-0.5">
            {filtered.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => jumpToSymbol(entry)}
                className={cn(
                  "group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-sidebar-accent/55 focus-visible:bg-sidebar-accent focus-visible:outline-none",
                  currentOutlineIds.has(entry.id) &&
                    "bg-primary/10 ring-1 ring-primary/20"
                )}
                style={{ paddingLeft: `${8 + entry.depth * 10}px` }}
              >
                <OutlineKindIcon kind={entry.kind} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-sidebar-foreground">
                    {entry.name}
                  </span>
                  {entry.detail && (
                    <span className="block truncate font-mono text-[10px] text-muted-foreground">
                      {entry.detail}
                    </span>
                  )}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {entry.line}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function EditorModeSidebarEmptyState({
  onOpenFolder,
  onSearchProjects,
}: {
  onOpenFolder: () => void
  onSearchProjects: () => void
}) {
  return (
    <div className="flex h-full flex-col items-center gap-2 overflow-y-auto px-4 pt-9 text-center">
      <FolderOpenIcon className="mb-1 size-6 shrink-0 text-muted-foreground" />
      <h2 className="text-[13px] font-medium">No folder open</h2>
      <p className="mb-2 max-w-56 text-xs leading-5 text-muted-foreground">
        Select a project to browse files and review changes.
      </p>
      <Button
        type="button"
        size="sm"
        className="w-full max-w-56 text-xs"
        onClick={onOpenFolder}
      >
        <FolderOpenIcon />
        Open folder
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="w-full max-w-56 text-xs"
        onClick={onSearchProjects}
      >
        <SearchIcon />
        Search projects
      </Button>
    </div>
  )
}

function OutlineKindIcon({ kind }: { kind: CodeOutlineItem["kind"] }) {
  return (
    <span
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded border font-mono text-[9px] font-semibold",
        outlineKindClass(kind)
      )}
      aria-hidden
    >
      {outlineKindLabel(kind)}
    </span>
  )
}

function outlineKindLabel(kind: CodeOutlineItem["kind"]): string {
  switch (kind) {
    case "class":
      return "C"
    case "component":
      return "R"
    case "function":
      return "F"
    case "method":
      return "M"
    case "interface":
      return "I"
    case "type":
      return "T"
    case "enum":
      return "E"
    case "module":
      return "P"
    case "section":
      return "#"
    case "selector":
      return "."
    case "key":
      return "K"
  }
}

function outlineKindClass(kind: CodeOutlineItem["kind"]): string {
  switch (kind) {
    case "class":
    case "component":
      return "border-ring/25 bg-ring/10 text-foreground"
    case "function":
    case "method":
      return "border-success/25 bg-success/10 text-success"
    case "interface":
    case "type":
    case "enum":
      return "border-warning/25 bg-warning/10 text-warning"
    case "section":
    case "selector":
    case "key":
    case "module":
      return "border-sidebar-border/70 bg-sidebar-accent/35 text-muted-foreground"
  }
}
