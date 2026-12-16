import { useId, useState } from "react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CheckIcon,
  FilePenLineIcon,
  Loader2Icon,
  SparklesIcon,
} from "lucide-react"

/**
 * Commit message field with Generate / Stash / Commit actions, the
 * generation progress line and the commit error.
 */
export function CommitBox({
  compact = false,
  stagedCount,
  totalChanges,
  commitMsg,
  commitError,
  isCommitting,
  isGeneratingCommit,
  wrapActions,
  onCommitMsgChange,
  onCommitErrorChange,
  onCommit,
  onGenerateCommitMessage,
  onStash,
  onStashPop,
}: {
  compact?: boolean
  stagedCount: number
  totalChanges: number
  commitMsg: string
  commitError: string | null
  isCommitting: boolean
  isGeneratingCommit: boolean
  /** Let the action bar wrap (editor and agent panels are narrow). */
  wrapActions: boolean
  onCommitMsgChange: (message: string) => void
  onCommitErrorChange: (error: string | null) => void
  onCommit: () => void
  onGenerateCommitMessage: () => void
  onStash: () => void
  /** The clean editor has no file groups to hold this action. */
  onStashPop?: () => void
}) {
  const [draftOpen, setDraftOpen] = useState(false)
  const draftId = useId()
  const errorId = useId()
  const canFold =
    compact &&
    totalChanges === 0 &&
    !isCommitting &&
    !isGeneratingCommit &&
    !commitError
  const canCommit =
    !!commitMsg.trim() &&
    !isCommitting &&
    !isGeneratingCommit &&
    totalChanges > 0
  const action =
    !compact || !totalChanges
      ? "Commit"
      : stagedCount
        ? "Commit staged"
        : "Commit all"
  const generateTitle =
    totalChanges === 0
      ? "No changes to summarize"
      : stagedCount > 0
        ? "Generate a commit message for the staged changes"
        : "Generate a commit message from the working tree changes"
  return (
    <>
      {canFold && (
        <div className="git-clean-actions">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-expanded={draftOpen}
            aria-controls={draftId}
            onClick={() => setDraftOpen(!draftOpen)}
          >
            <FilePenLineIcon className="size-3.5" />
            {commitMsg.trim() ? "Edit draft" : "Draft message"}
          </Button>
          {onStashPop && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={onStashPop}
            >
              <ArchiveRestoreIcon className="size-3.5" />
              Pop stash
            </Button>
          )}
        </div>
      )}
      {!compact && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-1 text-[10px] text-muted-foreground">
          <span className="text-[11px] font-medium text-foreground">
            Commit
          </span>
          <span className="tabular-nums">
            {stagedCount > 0
              ? `${stagedCount} staged`
              : `${totalChanges} changed`}
          </span>
        </div>
      )}
      {/* Composer card: textarea + action bar share one surface so the
          whole thing reads as a single form field (chat-composer pattern)
          instead of a box with a loose row of buttons underneath. No
          border — the muted fill alone separates it from the panel. */}
      <div
        id={draftId}
        className={cn(
          "git-commit-card flex flex-col overflow-hidden rounded-lg bg-muted/40 transition-[box-shadow,background-color] focus-within:bg-muted/60 focus-within:ring-2 focus-within:ring-ring/25",
          commitError && "ring-2 ring-destructive/40",
          canFold && !draftOpen && "hidden"
        )}
      >
        <textarea
          aria-label="Commit message"
          aria-invalid={Boolean(commitError) || undefined}
          aria-describedby={commitError ? errorId : undefined}
          readOnly={isGeneratingCommit || isCommitting}
          aria-busy={isGeneratingCommit}
          value={commitMsg}
          onChange={(e) => {
            onCommitMsgChange(e.target.value)
            if (commitError) onCommitErrorChange(null)
          }}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              (e.ctrlKey || e.metaKey) &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault()
              if (canCommit) onCommit()
            }
          }}
          placeholder={
            compact
              ? "Commit message"
              : "Summary of the changes\n\n- What changed and why"
          }
          rows={Math.min(
            12,
            Math.max(compact ? 2 : 4, commitMsg.split("\n").length + 1)
          )}
          className="max-h-80 min-h-24 w-full resize-y bg-transparent px-3 py-2.5 text-xs leading-relaxed outline-none placeholder:text-muted-foreground/60"
        />
        <div
          className={cn(
            "git-commit-actions flex items-center gap-1 px-1.5 pb-1.5",
            wrapActions && "flex-wrap"
          )}
        >
          <Button
            variant="outline"
            size={compact ? "icon-xs" : "xs"}
            className="gap-1.5"
            disabled={isGeneratingCommit || isCommitting || totalChanges === 0}
            onClick={onGenerateCommitMessage}
            title={generateTitle}
            aria-busy={isGeneratingCommit || undefined}
            aria-label={
              compact
                ? isGeneratingCommit
                  ? "Generating commit message"
                  : "Generate commit message"
                : undefined
            }
          >
            {isGeneratingCommit ? (
              <Loader2Icon className="size-3.5 animate-spin motion-reduce:animate-none" />
            ) : (
              <SparklesIcon className="size-3.5" />
            )}
            {!compact && (isGeneratingCommit ? "Generating…" : "Generate")}
          </Button>
          <Button
            variant="outline"
            size="icon-xs"
            className={compact ? undefined : "ml-auto"}
            disabled={compact && (totalChanges === 0 || isCommitting)}
            onClick={onStash}
            title="Stash uncommitted changes"
            aria-label="Stash uncommitted changes"
          >
            <ArchiveIcon className="size-3.5" />
          </Button>
          <Button
            size="xs"
            className={cn("gap-1.5 px-3", compact && "ml-auto")}
            disabled={!canCommit}
            onClick={onCommit}
            title={`${action} (Ctrl+Enter)`}
          >
            {isCommitting ? (
              <Loader2Icon className="size-3.5 animate-spin motion-reduce:animate-none" />
            ) : (
              <CheckIcon className="size-3.5" />
            )}
            {action}
          </Button>
        </div>
      </div>
      {isGeneratingCommit && (
        <p role="status" className="mt-1.5 text-[11px] text-muted-foreground">
          Reading changes and writing a commit summary…
        </p>
      )}
      {commitError && (
        <p
          id={errorId}
          role="alert"
          className="mt-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2 py-1 text-[11px] break-words text-destructive"
        >
          {commitError}
        </p>
      )}
    </>
  )
}
