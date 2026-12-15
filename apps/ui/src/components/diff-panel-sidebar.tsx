import { useRef } from "react"
import {
  ArrowRightIcon,
  CheckIcon,
  FileDiffIcon,
  FolderPlusIcon,
  GitBranchIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"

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
  const Icon = staged ? FileDiffIcon : untracked ? FolderPlusIcon : CheckIcon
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
      <div className="diff-sidebar-graph" aria-hidden="true">
        <Icon className="size-5" />
      </div>
      <div role="status">
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-1">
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
