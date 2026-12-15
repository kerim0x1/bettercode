import { useState, useEffect, useCallback, type ReactNode } from "react"
import type { GitStatus } from "@betterc0de/schema"
import { cn } from "@/lib/utils"
import { useEditorStore } from "@/lib/editor-store"
import { resolveWorkspaceFilePath } from "@/lib/editor-path"
import {
  ArrowRightIcon,
  ChevronRight,
  GitPullRequest,
  SearchIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { ChangedFilesFilter } from "./diff-panel-sidebar"
import { BranchesSection } from "./git-panel/branches-section"
import { ChangesSection } from "./git-panel/changes-section"
import { CommitBox } from "./git-panel/commit-box"
import {
  filterChangedFiles,
  summarizeGitChanges,
  type GitFileSource,
  type GitLogEntry,
  type GitPanelTab,
} from "./git-panel/git-panel-utils"
import {
  GitConfirmDialog,
  GitLoadError,
  GitLoadingState,
  GitNotRepositoryState,
} from "./git-panel/git-panel-states"
import { HistorySection } from "./git-panel/history-section"
import {
  RemoteErrorAlert,
  RemoteSyncSection,
} from "./git-panel/remote-sync-section"
import {
  EditorGitHeader,
  GitViewTabs,
  RepositorySummary,
} from "./git-panel/repository-header"
import { useGitActions } from "./git-panel/use-git-actions"
import { useGitRepoState } from "./git-panel/use-git-repo-state"
import { PullRequestSection } from "./git-panel/pull-request-section"
import "./diff-panel.css"
import "./git-panel.css"
import "@/preview/live-changes.css"

function RemoteTools({
  compact,
  status,
  children,
}: {
  compact: boolean
  status: GitStatus
  children: ReactNode
}) {
  if (!compact) return children
  return (
    <details className="git-remote-tools">
      <summary>
        <ChevronRight className="size-3.5" />
        <GitPullRequest className="size-3.5" />
        <span className="truncate">Remote &amp; pull requests</span>
        <span title={status.upstream || undefined}>
          {status.upstream
            ? `↓ ${status.behind ?? 0}  ↑ ${status.ahead ?? 0}`
            : "Local"}
        </span>
      </summary>
      {children}
    </details>
  )
}

function GitChangesFilter({
  isAgent,
  isEditorSidebar,
  value,
  onChange,
  visibleCount,
  totalChanges,
}: {
  isAgent: boolean
  isEditorSidebar: boolean
  value: string
  onChange: (value: string) => void
  visibleCount: number
  totalChanges: number
}) {
  if (isAgent) {
    return (
      <div className="diff-file-list-header">
        <div className="diff-filter">
          <SearchIcon className="size-3.5" aria-hidden="true" />
          <input
            aria-label="Filter changed files"
            placeholder="Find a file..."
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        </div>
      </div>
    )
  }
  return (
    <div className="px-3 pb-3">
      {isEditorSidebar ? (
        <ChangedFilesFilter value={value} onChange={onChange} />
      ) : (
        <input
          aria-label="Filter changed files"
          placeholder="Filter changed files"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="h-9 w-full rounded-lg border border-border/50 bg-background/50 px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
        />
      )}
      {value && (
        <p role="status" className="mt-2 text-[11px] text-muted-foreground">
          {visibleCount} of {totalChanges} files
        </p>
      )}
    </div>
  )
}

function RecentCommits({
  logEntries,
  onViewLog,
}: {
  logEntries: GitLogEntry[] | null | undefined
  onViewLog: () => void
}) {
  return (
    <section aria-label="Recent commits" className="git-recent">
      <div className="flex items-center justify-between gap-1">
        <h3 className="font-medium">Recent commits</h3>
        <Button type="button" variant="ghost" size="xs" onClick={onViewLog}>
          View log <ArrowRightIcon className="size-3" />
        </Button>
      </div>
      <HistorySection
        logEntries={logEntries ? logEntries.slice(0, 3) : logEntries}
      />
    </section>
  )
}

/**
 * Source control for one folder. Data comes from `useGitRepoState` (status,
 * diff stats, branches, log), actions from `useGitActions`; the sections in
 * `./git-panel/` render them. This component owns only the view state: the
 * active tab, the file filter and which file groups are expanded.
 */
export function GitPanel({
  cwd,
  appMode,
  diffTabs = appMode === "editor",
  onOpenChange,
}: {
  cwd: string
  appMode: "agent" | "editor" | "design"
  diffTabs?: boolean
  onOpenChange?: (path: string, source: GitFileSource) => void
}) {
  const isAgent = appMode === "agent"
  const isEditorSidebar = appMode === "editor" && diffTabs
  const topTabs = isAgent || isEditorSidebar
  const {
    isRepo,
    status,
    statusError,
    diffStats,
    diffStatsTruncated,
    branches,
    currentBranch,
    setCurrentBranch,
    logEntries,
    refresh,
    refreshBranches,
    refreshLog,
    syncActiveThreadBranch,
    applyFetchedStatus,
  } = useGitRepoState(cwd)
  const {
    commitMsg,
    setCommitMsg,
    commitError,
    setCommitError,
    remoteError,
    setRemoteError,
    isCommitting,
    isGeneratingCommit,
    isPushing,
    isPulling,
    isFetching,
    lastFetchedAt,
    confirmAction,
    setConfirmAction,
    branchActions,
    handleCommit,
    handleGenerateCommitMessage,
    handleFetch,
    handlePush,
    handlePull,
    handleDiscard,
    handleStageFile,
    handleUnstageFile,
    handleStageAll,
    handleUnstageAll,
    handleStash,
    handleStashPop,
    handleInit,
  } = useGitActions({
    cwd,
    status,
    refresh,
    refreshBranches,
    syncActiveThreadBranch,
    setCurrentBranch,
    applyFetchedStatus,
  })
  const [fileFilter, setFileFilter] = useState("")
  const [stagedOpen, setStagedOpen] = useState(true)
  const [changesOpen, setChangesOpen] = useState(true)
  const [untrackedOpen, setUntrackedOpen] = useState(true)

  const [activeTab, setActiveTab] = useState<GitPanelTab>("changes")
  const showRecent =
    isEditorSidebar && activeTab === "changes" && status?.is_clean

  useEffect(() => {
    if (activeTab === "branches" && isRepo) refreshBranches()
    if ((activeTab === "log" || showRecent) && isRepo && !isPulling)
      refreshLog()
  }, [activeTab, isRepo, refreshBranches, refreshLog, showRecent, isPulling])

  const openFile = useCallback(
    (filePath: string, source: GitFileSource = "unstaged") => {
      if (onOpenChange) return onOpenChange(filePath, source)
      if (appMode === "editor") {
        if (diffTabs && source)
          useEditorStore.getState().openDiff({ cwd, path: filePath, source })
        else
          void useEditorStore
            .getState()
            .openFile(resolveWorkspaceFilePath(cwd, filePath))
      }
    },
    [cwd, appMode, diffTabs, onOpenChange]
  )

  if (!status && statusError) {
    return <GitLoadError error={statusError} retry={() => void refresh()} />
  }

  if (isRepo === false) {
    return <GitNotRepositoryState isAgent={isAgent} onInitialize={handleInit} />
  }

  if (isRepo === null || !status) {
    return <GitLoadingState isAgent={isAgent} />
  }

  const { paths, totalAdditions, totalDeletions } = summarizeGitChanges(
    status,
    diffStats
  )
  const totalChanges = paths.size

  const filterEnabled = appMode === "editor" || isAgent
  const visibleFiles = (files: string[]) =>
    filterChangedFiles(files, fileFilter, filterEnabled)
  const visibleCount = visibleFiles([...paths]).length
  function refreshView() {
    void refresh()
    if (activeTab === "branches") void refreshBranches()
    if (activeTab === "log" || showRecent) void refreshLog()
  }
  const repositorySummary = (
    <RepositorySummary
      branch={activeTab === "branches" ? currentBranch : status.branch}
      onManageBranches={
        isEditorSidebar && activeTab !== "branches"
          ? () => setActiveTab("branches")
          : undefined
      }
      status={status}
      totalChanges={totalChanges}
      totalAdditions={totalAdditions}
      totalDeletions={totalDeletions}
      truncated={diffStatsTruncated}
    />
  )
  const tabs = (
    <GitViewTabs
      totalChanges={totalChanges}
      onRefresh={
        appMode === "editor" && !isEditorSidebar ? undefined : refreshView
      }
    />
  )
  return (
    <Tabs
      value={activeTab}
      onValueChange={(tab) => setActiveTab(tab as GitPanelTab)}
      className={cn(
        "live-git min-w-0 flex-col gap-0 text-[12px]",
        appMode === "editor" && "editor-git-panel",
        isEditorSidebar && "editor-source-control",
        isAgent && "diff-panel git-panel-agent"
      )}
    >
      {topTabs && (
        <>
          {tabs}
          {repositorySummary}
        </>
      )}
      {appMode === "editor" && !isEditorSidebar && (
        <EditorGitHeader
          status={status}
          totalChanges={totalChanges}
          totalAdditions={totalAdditions}
          totalDeletions={totalDeletions}
          truncated={diffStatsTruncated}
          onManageBranches={() => setActiveTab("branches")}
          onRefresh={refreshView}
        />
      )}
      <div
        className={cn(
          "git-commit-form px-3 pt-2.5 pb-2.5",
          (appMode === "editor" || isAgent) &&
            activeTab !== "changes" &&
            "hidden"
        )}
      >
        <CommitBox
          compact={isEditorSidebar}
          stagedCount={status.staged.length}
          totalChanges={totalChanges}
          commitMsg={commitMsg}
          commitError={commitError}
          isCommitting={isCommitting}
          isGeneratingCommit={isGeneratingCommit}
          wrapActions={appMode === "editor" || isAgent}
          onCommitMsgChange={setCommitMsg}
          onCommitErrorChange={setCommitError}
          onCommit={handleCommit}
          onGenerateCommitMessage={handleGenerateCommitMessage}
          onStash={handleStash}
        />
        <RemoteTools compact={isEditorSidebar} status={status}>
          <RemoteSyncSection
            status={status}
            isPushing={isPushing}
            isPulling={isPulling}
            isCommitting={isCommitting}
            isFetching={isFetching}
            lastFetchedAt={lastFetchedAt}
            onFetch={handleFetch}
            onPush={handlePush}
            onPull={handlePull}
          />
          <PullRequestSection
            cwd={cwd}
            status={status}
            totalChanges={totalChanges}
            commitMessage={commitMsg}
            busy={isCommitting || isPushing || isPulling}
            onCommitted={() => {
              setCommitMsg("")
              void refresh()
            }}
          />
        </RemoteTools>
        {remoteError && (
          <RemoteErrorAlert
            error={remoteError}
            onDismiss={() => setRemoteError(null)}
          />
        )}
      </div>

      {appMode !== "editor" && !isAgent && repositorySummary}

      {!topTabs && tabs}

      {filterEnabled && activeTab === "changes" && totalChanges > 0 && (
        <GitChangesFilter
          isAgent={isAgent}
          isEditorSidebar={isEditorSidebar}
          value={fileFilter}
          onChange={setFileFilter}
          visibleCount={visibleCount}
          totalChanges={totalChanges}
        />
      )}
      <TabsContent value="changes" className="git-tab-content">
        {showRecent ? (
          <RecentCommits
            logEntries={logEntries}
            onViewLog={() => setActiveTab("log")}
          />
        ) : (
          <ChangesSection
            staged={visibleFiles(status.staged)}
            modified={visibleFiles(status.modified)}
            untracked={visibleFiles(status.untracked)}
            stagedTotal={status.staged.length}
            quickStage={isEditorSidebar}
            canStage={
              !isEditorSidebar ||
              status.modified.length > 0 ||
              status.untracked.length > 0
            }
            totalChanges={totalChanges}
            visibleCount={visibleCount}
            diffStats={diffStats}
            editorMode={appMode === "editor"}
            showFilterEmptyState={
              (appMode === "editor" || isAgent) && Boolean(fileFilter)
            }
            stagedOpen={stagedOpen}
            onStagedOpenChange={setStagedOpen}
            changesOpen={changesOpen}
            onChangesOpenChange={setChangesOpen}
            untrackedOpen={untrackedOpen}
            onUntrackedOpenChange={setUntrackedOpen}
            onOpenFile={openFile}
            onStageAll={handleStageAll}
            onUnstageAll={handleUnstageAll}
            onStashPop={handleStashPop}
            onStageFile={handleStageFile}
            onUnstageFile={handleUnstageFile}
            onDiscard={handleDiscard}
          />
        )}
      </TabsContent>
      <TabsContent value="log" className="git-tab-content">
        <HistorySection logEntries={logEntries} />
      </TabsContent>
      <TabsContent value="branches" className="git-tab-content">
        <BranchesSection
          key={cwd}
          branches={branches}
          currentBranch={currentBranch}
          {...branchActions}
        />
      </TabsContent>

      {isAgent && activeTab === "changes" && (
        <div className="diff-file-count">
          {fileFilter.trim() ? `${visibleCount} of ` : ""}
          {totalChanges} file{totalChanges !== 1 && "s"} changed
        </div>
      )}

      {/* Confirm dialog */}
      <GitConfirmDialog
        confirmAction={confirmAction}
        onClose={() => setConfirmAction(null)}
      />
    </Tabs>
  )
}
