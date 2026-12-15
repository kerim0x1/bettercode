import type { GitStatus } from "@betterc0de/schema"
import { Button } from "@/components/ui/button"
import { PanelTabs } from "@/components/ui/panel-tabs"
import {
  ChevronDownIcon,
  CircleCheckIcon,
  FileDiffIcon,
  GitBranchIcon,
  HistoryIcon,
  RefreshCwIcon,
} from "lucide-react"
import { GitCopyButton } from "./git-copy-button"

interface GitTotals {
  status: GitStatus
  totalChanges: number
  totalAdditions: number
  totalDeletions: number
  truncated?: boolean
}

function WorkingTreeLines({
  status,
  totalAdditions,
  totalDeletions,
  truncated,
}: Omit<GitTotals, "totalChanges">) {
  if (!totalAdditions && !totalDeletions && !truncated) return null
  const mixed = status.staged.length > 0 || status.untracked.length > 0
  return (
    <span className="git-working-lines inline-flex items-center gap-1">
      {truncated ? "Unstaged excerpt" : mixed ? "Unstaged" : null}
      {totalAdditions > 0 && (
        <span className="text-success">+{totalAdditions.toLocaleString()}</span>
      )}
      {totalDeletions > 0 && (
        <span className="text-destructive">
          −{totalDeletions.toLocaleString()}
        </span>
      )}
    </span>
  )
}

/** Branch name, clean/changed state and the +/− totals of the working tree. */
export function RepositorySummary({
  branch,
  onManageBranches,
  status,
  totalChanges,
  totalAdditions,
  totalDeletions,
  truncated,
}: GitTotals & { branch: string; onManageBranches?: () => void }) {
  const upstream = branch === status.branch ? status.upstream : null
  return (
    <div className="git-repository-summary">
      <span className="git-branch-mark" aria-hidden="true">
        <GitBranchIcon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          {onManageBranches ? (
            <button
              type="button"
              onClick={onManageBranches}
              className="git-switch-branch"
              title={branch || "Manage branches"}
              aria-label={
                branch
                  ? `Manage branches, current branch ${branch}`
                  : "Manage branches"
              }
            >
              <strong className="truncate">{branch || "No branch"}</strong>
              <ChevronDownIcon className="size-3 shrink-0" aria-hidden="true" />
            </button>
          ) : (
            <strong className="truncate" title={branch || undefined}>
              {branch || "No branch"}
            </strong>
          )}
          {branch && (
            <GitCopyButton
              key={branch}
              value={branch}
              label="Copy branch name"
            />
          )}
        </div>
        <div
          className="git-branch-caption truncate"
          title={upstream ?? undefined}
        >
          {upstream
            ? `Tracking ${upstream}`
            : branch
              ? "Current branch"
              : "Working tree"}
        </div>
      </div>
      {status.is_clean ? (
        <span className="git-clean">
          <CircleCheckIcon className="size-3.5" aria-hidden="true" />
          Clean
        </span>
      ) : (
        <span className="git-working-count">
          <span>
            {totalChanges} change{totalChanges !== 1 ? "s" : ""}
          </span>
          <WorkingTreeLines
            status={status}
            totalAdditions={totalAdditions}
            totalDeletions={totalDeletions}
            truncated={truncated}
          />
        </span>
      )}
    </div>
  )
}

/** Keep the refresh action outside the tab list's arrow-key navigation. */
export function GitViewTabs({
  totalChanges,
  onRefresh,
}: {
  totalChanges: number
  onRefresh?: () => void
}) {
  return (
    <div className="git-view-toolbar">
      <PanelTabs
        label="Git view"
        items={[
          {
            value: "changes",
            label: "Changes",
            icon: FileDiffIcon,
            count: totalChanges,
          },
          { value: "log", label: "Log", icon: HistoryIcon },
          { value: "branches", label: "Branches", icon: GitBranchIcon },
        ]}
      />
      {onRefresh && (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="ml-auto text-muted-foreground"
          aria-label="Refresh git status"
          title="Refresh git status"
          onClick={() => onRefresh()}
        >
          <RefreshCwIcon className="size-3.5" />
        </Button>
      )}
    </div>
  )
}

/** The editor sidebar's header: branch switcher button, refresh and totals. */
export function EditorGitHeader({
  status,
  totalChanges,
  totalAdditions,
  totalDeletions,
  truncated,
  onManageBranches,
  onRefresh,
}: GitTotals & {
  onManageBranches: () => void
  onRefresh: () => void
}) {
  return (
    <div className="px-3 pb-2">
      <div className="flex h-8 items-center gap-2">
        <button
          type="button"
          onClick={() => onManageBranches()}
          title="Manage branches"
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left text-xs font-medium hover:text-foreground"
        >
          <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{status.branch || "No branch"}</span>
          <ChevronDownIcon className="size-3 text-muted-foreground" />
        </button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Refresh git status"
          onClick={() => onRefresh()}
        >
          <RefreshCwIcon className="size-3.5" />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground tabular-nums">
        <span>
          {status.is_clean
            ? "Working tree clean"
            : `${totalChanges} changed files`}
        </span>
        <WorkingTreeLines
          status={status}
          totalAdditions={totalAdditions}
          totalDeletions={totalDeletions}
          truncated={truncated}
        />
      </div>
    </div>
  )
}
