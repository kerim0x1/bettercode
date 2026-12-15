import { useCallback, useState, type ReactNode } from "react"
import { ChevronsDownUp, ChevronsUpDown, GitBranch } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { DiffFile } from "@/lib/git-diff"
import { Delta, PatchCard, ReviewMeter, ReviewProgress } from "./patch-ui"

type Review = {
  expanded: Set<string> | null
  reviewed: Map<string, string>
}

function emptyReview(): Review {
  return { expanded: null, reviewed: new Map() }
}

/** Keep progress when expanding the dialog. Reviewing a file never stages it. */
export function useReviewState(staged: boolean) {
  const [unstagedReview, setUnstaged] = useState(emptyReview)
  const [stagedReview, setStaged] = useState(emptyReview)
  const state = staged ? stagedReview : unstagedReview
  const update = staged ? setStaged : setUnstaged
  const isReviewed = (file: DiffFile) =>
    state.reviewed.get(file.name) === file.rawText

  function setExpanded(names: string[]) {
    update((prior) => ({ ...prior, expanded: new Set(names) }))
  }

  function markReviewed(changes: DiffFile[], checked: boolean) {
    update((prior) => {
      const reviewed = new Map(prior.reviewed)
      for (const file of changes) {
        if (checked) reviewed.set(file.name, file.rawText)
        else reviewed.delete(file.name)
      }
      return { ...prior, reviewed }
    })
  }

  /** A new patch on the same path must be reviewed again. */
  const reconcile = useCallback((next: DiffFile[], isStaged: boolean) => {
    const setState = isStaged ? setStaged : setUnstaged
    setState((prior) => {
      if (!prior.reviewed.size && !prior.expanded?.size) return prior
      const reviewed = new Map<string, string>()
      const expanded = new Set<string>()
      for (const file of next) {
        if (prior.reviewed.get(file.name) === file.rawText)
          reviewed.set(file.name, file.rawText)
        if (prior.expanded?.has(file.name)) expanded.add(file.name)
      }
      return {
        reviewed,
        expanded:
          prior.expanded?.size && !expanded.size
            ? null
            : prior.expanded && expanded,
      }
    })
  }, [])

  const reset = useCallback(() => {
    setStaged(emptyReview())
    setUnstaged(emptyReview())
  }, [])

  return {
    expanded: state.expanded,
    setExpanded,
    isReviewed,
    markReviewed,
    reconcile,
    reset,
  }
}

export function LiveReview({
  files,
  selected,
  review,
  branch,
  openFile,
  truncated,
  actions,
  children,
}: {
  files: DiffFile[]
  selected: string
  review: ReturnType<typeof useReviewState>
  branch?: string
  openFile?: (file: DiffFile) => void
  truncated: boolean
  actions?: (file: DiffFile) => ReactNode
  children: (file: DiffFile) => ReactNode
}) {
  const { setExpanded, isReviewed, markReviewed } = review
  const expanded = review.expanded ?? new Set([selected])
  const added = files.reduce((total, file) => total + file.additions, 0)
  const removed = files.reduce((total, file) => total + file.deletions, 0)
  const all = files.every((file) => expanded.has(file.name))
  const done = files.filter(isReviewed).length
  const first = files.find((file) => file.name === selected)
  const ordered =
    first && first !== files[0]
      ? [first, ...files.filter((f) => f !== first)]
      : files
  return (
    <>
      <div className="review-head">
        <strong>
          {files.length} {files.length === 1 ? "file" : "files"}
        </strong>
        <Delta added={added} removed={removed} />
        <ReviewMeter added={added} removed={removed} />
        {branch && (
          <span className="review-branch" title={branch}>
            <GitBranch />
            <span className="truncate">{branch}</span>
          </span>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={all ? "Collapse all" : "Expand all"}
          title={all ? "Collapse all" : "Expand all"}
          onClick={() => setExpanded(all ? [] : files.map((file) => file.name))}
        >
          {all ? <ChevronsDownUp /> : <ChevronsUpDown />}
        </Button>
      </div>
      {ordered.map((file) => {
        const open = expanded.has(file.name)
        return (
          <PatchCard
            key={file.name}
            path={file.name}
            name={file.name.split("/").pop() || file.name}
            added={file.additions}
            removed={file.deletions}
            expanded={open}
            toggle={() =>
              setExpanded(
                open
                  ? [...expanded].filter((path) => path !== file.name)
                  : [...expanded, file.name]
              )
            }
            reviewed={isReviewed(file)}
            markReviewed={(value) => markReviewed([file], value)}
            openFile={
              file.isDeleted || !openFile ? undefined : () => openFile(file)
            }
            note={
              file.isDeleted ? "Deleted" : file.isNew ? "New file" : undefined
            }
            actions={open && actions?.(file)}
          >
            {open && children(file)}
          </PatchCard>
        )
      })}
      {!truncated && (
        <ReviewProgress
          done={done}
          total={files.length}
          onChange={(value) => markReviewed(files, value)}
        />
      )}
    </>
  )
}
