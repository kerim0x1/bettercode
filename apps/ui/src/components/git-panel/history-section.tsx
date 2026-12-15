import { GitCommitVerticalIcon } from "lucide-react"
import { GitCopyButton } from "./git-copy-button"
import type { GitLogEntry } from "./git-panel-utils"

/** The "log" tab: the latest commits of the checked-out branch. */
export function HistorySection({
  logEntries,
}: {
  logEntries: GitLogEntry[] | null | undefined
}) {
  if (logEntries === undefined) {
    return (
      <p className="git-list-empty" role="status">
        Loading commits…
      </p>
    )
  }
  if (logEntries === null) {
    return (
      <p className="git-list-empty" role="alert">
        Could not load commits. Refresh to try again.
      </p>
    )
  }
  if (!logEntries.length) {
    return <p className="git-list-empty">No commits</p>
  }
  return (
    <ol className="git-history-list" aria-label="Commit history">
      {logEntries.map((entry) => (
        <li key={entry.hash} className="git-log-entry">
          <GitCommitVerticalIcon className="size-4" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p title={entry.message}>{entry.message}</p>
            <div className="git-log-meta">
              <GitCopyButton
                label={`Copy commit hash ${entry.hash.slice(0, 7)}`}
                value={entry.hash}
                showHash
              />
              <span className="truncate" title={entry.author}>
                {entry.author}
              </span>
              {entry.date && (
                <time dateTime={entry.date} className="shrink-0">
                  {new Date(entry.date).toLocaleDateString()}
                </time>
              )}
            </div>
          </div>
        </li>
      ))}
    </ol>
  )
}
