import { useEffect, useRef } from "react"
import type { GitStatus } from "@betterc0de/schema"
import {
  ArrowRightIcon,
  ArrowUpIcon,
  ArrowDownIcon,
  CircleCheckIcon,
  FileDiffIcon,
  FolderPlusIcon,
  GitBranchIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { RecentCommits, RECENT_COMMIT_LIMIT } from "./git-panel/history-section"
import { RepositorySummary } from "./git-panel/repository-header"
import { useGitHistory } from "./git-panel/use-git-repo-state"
import type { GitPanelTab } from "./git-panel/git-panel-utils"
import "./git-panel.css"

/** Git and Diff use the same path filter in the editor sidebar. */
export function ChangedFilesFilter({
  value,
  onChange,
}: {
  value: string
  onChange: (value: string) => void
}) {
  const field = useRef<HTMLInputElement>(null)
  function clear() {
    onChange("")
    field.current?.focus()
  }
  return (
    <div className="diff-filter editor-change-filter">
      <SearchIcon className="size-3.5 shrink-0" aria-hidden="true" />
      <input
        ref={field}
        aria-label="Filter changed files"
        placeholder="Filter by name or path"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !value || event.nativeEvent.isComposing)
            return
          event.stopPropagation()
          clear()
        }}
      />
      {value && (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="Clear file filter"
          title="Clear file filter (Esc)"
          onClick={clear}
        >
          <XIcon className="size-3.5" />
        </Button>
      )}
    </div>
  )
}

/** Only mount history when Git confirms that both sets and the tree are clean. */
export function CleanDiffSidebar({
  cwd,
  status,
  onOpenGit,
}: {
  cwd: string
  status: GitStatus
  onOpenGit: (tab: GitPanelTab) => void
}) {
  const { logEntries, refreshLog } = useGitHistory(
    cwd,
    status.branch,
    RECENT_COMMIT_LIMIT
  )
  useEffect(() => {
    void refreshLog()
  }, [refreshLog])

  return (
    <li className="live-git editor-git-panel editor-source-control diff-clean">
      <RepositorySummary
        branch={status.branch}
        status={status}
        onManageBranches={() => onOpenGit("branches")}
        totalChanges={0}
        totalAdditions={0}
        totalDeletions={0}
      />
      <div className="git-clean-actions">
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => onOpenGit("changes")}
        >
          <GitBranchIcon className="size-3.5" />
          Open Git
        </Button>
        {status.upstream && (
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
            <ArrowDownIcon className="size-3" aria-hidden />
            {status.behind} behind
            <ArrowUpIcon className="ml-1 size-3" aria-hidden />
            {status.ahead} ahead
          </span>
        )}
      </div>
      <RecentCommits
        logEntries={logEntries}
        onViewLog={() => onOpenGit("log")}
      />
    </li>
  )
}

/** A clean tracked diff can still have changes in the index or untracked files. */
export function DiffSidebarEmpty({
  staged,
  otherCount,
  untracked,
  onSwitch,
  onOpenGit,
}: {
  staged: boolean
  otherCount: number
  untracked: number
  onSwitch: () => void
  onOpenGit?: () => void
}) {
  const Icon = staged
    ? FileDiffIcon
    : untracked
      ? FolderPlusIcon
      : CircleCheckIcon
  const other = staged ? "unstaged" : "staged"
  const title = staged
    ? "Nothing staged yet"
    : untracked
      ? "New files in Git"
      : "No unstaged changes"
  const description = untracked
    ? `Stage ${untracked === 1 ? "1 untracked file" : `${untracked} untracked files`} in Git to review ${untracked === 1 ? "it" : "them"} here.`
    : staged
      ? "Stage changes to prepare your next commit."
      : otherCount
        ? "Your tracked changes are ready to commit."
        : "Edits to tracked files will appear here."
  return (
    <li className="diff-sidebar-empty">
      <div role="status">
        <h3>
          <Icon className="size-4" aria-hidden />
          {title}
        </h3>
        <p>{description}</p>
      </div>
      <div className="flex flex-wrap gap-1">
        {otherCount > 0 && (
          <Button size="xs" variant="outline" type="button" onClick={onSwitch}>
            View {other} changes
            <ArrowRightIcon className="size-3.5" />
          </Button>
        )}
        {onOpenGit && (
          <Button
            size="xs"
            variant={otherCount ? "ghost" : "outline"}
            type="button"
            onClick={onOpenGit}
          >
            <GitBranchIcon className="size-3.5" />
            Open Git
          </Button>
        )}
      </div>
    </li>
  )
}
