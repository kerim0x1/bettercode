import {
  CheckIcon,
  ChevronDownIcon,
  FileDiffIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react"
import type { DiffFile, DiffHunk } from "@/lib/git-diff"
import { cn } from "@/lib/utils"
import { DiffHunkLines, useDiffSyntax } from "./diff-code"

type Source = "staged" | "unstaged" | "pull-request"

export function hunkKey(file: DiffFile, index: number, source: Source) {
  return `${source}:${file.name}:${index}`
}

type HunkProps = {
  activeFile: DiffFile
  collapsedHunks: Set<string>
  toggleHunk: (key: string) => void
  effectiveViewMode: "unified" | "split"
  diffWordWrap: boolean
} & (
  | { source: "pull-request"; handleHunkAction?: never; disabled?: never }
  | {
      source: "staged" | "unstaged"
      disabled: boolean
      handleHunkAction: (
        filePath: string,
        hunk: DiffHunk,
        hunkIndex: number,
        action: "accept" | "reject" | "unstage"
      ) => void
    }
)

/** One syntax pass per expanded file. Pull requests are always read-only. */
export function DiffFileHunks({
  activeFile,
  source,
  collapsedHunks,
  toggleHunk,
  handleHunkAction,
  disabled,
  effectiveViewMode,
  diffWordWrap,
}: HunkProps) {
  const showStaged = source === "staged"
  const syntax = useDiffSyntax(activeFile)
  return activeFile.isBinary ? (
    <div className="diff-empty">
      <FileDiffIcon className="size-6" />
      <h3>Binary file changed</h3>
      <p>This file has no text diff.</p>
    </div>
  ) : (
    activeFile.hunks.map((hunk, index) => {
      const key = hunkKey(activeFile, index, source)
      const collapsed = collapsedHunks.has(key)
      return (
        <div key={key} className="diff-hunk">
          <div className="diff-hunk-header">
            <button
              type="button"
              className="diff-hunk-toggle"
              aria-expanded={!collapsed}
              aria-label={`${collapsed ? "Expand" : "Collapse"} change ${index + 1}`}
              title={hunk.header}
              onClick={() => toggleHunk(key)}
            >
              <ChevronDownIcon
                className={cn("size-3.5 shrink-0", collapsed && "-rotate-90")}
              />
              <span>Change {index + 1}</span>
              <small>Line {hunk.newStart || hunk.oldStart}</small>
            </button>
            {handleHunkAction && (
              <div className="diff-hunk-actions">
                {showStaged ? (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      void handleHunkAction(
                        activeFile.name,
                        hunk,
                        index,
                        "unstage"
                      )
                    }}
                    title="Move this change back to unstaged files"
                  >
                    <Undo2Icon className="size-3.5" />
                    Unstage
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        void handleHunkAction(
                          activeFile.name,
                          hunk,
                          index,
                          "accept"
                        )
                      }}
                      title="Accept and stage this change"
                    >
                      <CheckIcon className="size-3.5" />
                      Stage
                    </button>
                    <button
                      type="button"
                      className="diff-discard"
                      disabled={disabled}
                      onClick={() => {
                        void handleHunkAction(
                          activeFile.name,
                          hunk,
                          index,
                          "reject"
                        )
                      }}
                      title="Discard this change and restore the original"
                    >
                      <XIcon className="size-3.5" />
                      Discard
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          {!collapsed && (
            <div className={diffWordWrap ? undefined : "diff-unwrapped"}>
              {effectiveViewMode === "split" && (
                <div className="diff-revision-labels">
                  <span>{source === "pull-request" ? "Base" : "Original"}</span>
                  <span>
                    {source === "pull-request"
                      ? "Pull request"
                      : showStaged
                        ? "Staged"
                        : "Working tree"}
                  </span>
                </div>
              )}
              <DiffHunkLines
                hunk={hunk}
                mode={effectiveViewMode}
                wrap={diffWordWrap}
                syntax={syntax}
              />
            </div>
          )}
        </div>
      )
    })
  )
}
