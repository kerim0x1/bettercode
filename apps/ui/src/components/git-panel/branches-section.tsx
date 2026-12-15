import { useId, useState } from "react"
import {
  ArrowRightIcon,
  GitBranchIcon,
  GitBranchPlusIcon,
  PlusIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

/** The repository summary already identifies the checked-out branch. */
export function BranchesSection({
  branches,
  currentBranch,
  newBranchName,
  onNewBranchNameChange,
  onCreateBranch,
  onCheckout,
  branchError,
  busy,
}: {
  branches: readonly string[]
  currentBranch: string
  newBranchName: string
  onNewBranchNameChange: (name: string) => void
  onCreateBranch: () => void
  onCheckout: (branch: string) => void
  branchError?: string | null
  busy?: boolean
}) {
  const [filter, setFilter] = useState("")
  const errorId = useId()
  const name = newBranchName.trim()
  const duplicate =
    name.length > 0 && (name === currentBranch || branches.includes(name))
  const error =
    branchError || (duplicate ? "This branch already exists." : null)
  const canCreate = name.length > 0 && !duplicate && !busy
  const others = branches.filter((branch) => branch !== currentBranch)
  const searchable = others.length > 5
  const query = searchable ? filter.trim().toLowerCase() : ""
  const matches = query
    ? others.filter((branch) => branch.toLowerCase().includes(query))
    : others

  return (
    <div className="git-branches" aria-busy={busy}>
      <form
        className="git-new-branch"
        onSubmit={(event) => {
          event.preventDefault()
          if (canCreate) onCreateBranch()
        }}
      >
        <GitBranchPlusIcon className="size-4 shrink-0" aria-hidden="true" />
        <Input
          aria-label="New branch name"
          aria-invalid={duplicate}
          aria-describedby={error ? errorId : undefined}
          autoComplete="off"
          spellCheck={false}
          value={newBranchName}
          onChange={(event) => onNewBranchNameChange(event.target.value)}
          placeholder="New branch name"
          readOnly={busy}
        />
        <Button
          type="submit"
          size="xs"
          title="Create and switch to branch"
          disabled={!canCreate}
        >
          <PlusIcon className="size-3.5" aria-hidden="true" />
          Create
        </Button>
      </form>
      {error && (
        <p id={errorId} role="alert" className="git-branch-error">
          {error}
        </p>
      )}
      {others.length > 0 && (
        <section aria-label="Switch branch">
          <div className="git-branch-heading">
            <h3>Switch branch</h3>
            <span className="panel-count">{others.length}</span>
            {searchable && (
              <Input
                type="search"
                aria-label="Filter branches"
                placeholder="Filter branches"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
            )}
          </div>
          {matches.map((branch) => (
            <button
              key={branch}
              type="button"
              disabled={busy}
              title={`Switch to ${branch}`}
              onClick={() => onCheckout(branch)}
              className="git-branch-row"
            >
              <GitBranchIcon className="size-3.5" aria-hidden="true" />
              <span className="flex-1 truncate text-left">{branch}</span>
              <ArrowRightIcon className="size-3.5" aria-hidden="true" />
            </button>
          ))}
          {!matches.length && (
            <p role="status" className="git-list-empty">
              No matching branches
            </p>
          )}
        </section>
      )}
    </div>
  )
}
