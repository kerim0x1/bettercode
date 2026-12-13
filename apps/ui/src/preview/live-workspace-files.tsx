import { useEffect, useMemo, useState } from "react"
import { FileDiff, GitBranch, Search, X } from "lucide-react"
import { FileGlyph } from "./patch-ui"
import { ProjectFileTree } from "@/components/file-tree/project-file-tree"
import { Button } from "@/components/ui/button"
import { searchEntriesDetailed } from "@/services/backend/workspaceApi"
import {
  ChangeLabel,
  useWorkspaceChanges,
  type WorkspaceFileActions,
} from "./live-workspace-changes"

interface SearchResult {
  query: string
  paths: string[]
  truncated: boolean
  error?: string
}

function useFileSearch(cwd: string, query: string) {
  const [results, setResults] = useState<SearchResult>()
  useEffect(() => {
    if (!query) return
    let stale = false
    const timer = setTimeout(() => {
      void searchEntriesDetailed(cwd, query)
        .then(({ entries, truncated }) => {
          if (stale) return
          setResults({
            query,
            truncated,
            paths: entries
              .filter((entry) => !entry.is_dir)
              .map((entry) => entry.path),
          })
        })
        .catch((failure) => {
          if (stale) return
          setResults({
            query,
            truncated: false,
            paths: [],
            error:
              failure instanceof Error
                ? failure.message
                : "Could not search this folder.",
          })
        })
    }, 180)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [cwd, query])
  return results?.query === query ? results : undefined
}

function FileResults({
  paths,
  openFile,
  status,
}: {
  paths: string[]
  openFile: (path: string) => void
  status: (path: string) => React.ReactNode
}) {
  const [limit, setLimit] = useState(100)
  if (!paths.length)
    return (
      <p
        className="p-4 text-center text-xs text-muted-foreground"
        role="status"
      >
        No matching files.
      </p>
    )
  return (
    <div className="live-file-results">
      {paths.slice(0, limit).map((path) => (
        <div key={path} className="flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            title={path}
            className="min-w-0 flex-1 justify-start gap-2 px-2 text-xs"
            onClick={() => openFile(path)}
          >
            <FileGlyph name={path} />
            <span className="truncate">{path}</span>
          </Button>
          {status(path)}
        </div>
      ))}
      {paths.length > limit && (
        <Button variant="ghost" size="sm" onClick={() => setLimit(limit + 100)}>
          Load more files
        </Button>
      )}
    </div>
  )
}

export default function LiveWorkspaceFiles({
  projectPath,
  openFile,
  review,
  openGit,
}: WorkspaceFileActions & { openGit: () => void }) {
  const [search, setSearch] = useState("")
  const [changed, setChanged] = useState(false)
  const { status, paths, diffStats, error, isRepo } =
    useWorkspaceChanges(projectPath)
  const query = search.trim()
  const results = useFileSearch(projectPath, changed ? "" : query)
  const filtered = useMemo(() => {
    if (!changed) return results?.paths
    return Array.from(paths.keys()).filter((path) =>
      path.toLowerCase().includes(query.toLowerCase())
    )
  }, [paths, query, changed, results])
  const fileStatus = (path: string) => {
    const source = paths.get(path)
    if (!source) return null
    const label = <ChangeLabel path={path} source={source} stats={diffStats} />
    if (source === "untracked") return label
    return (
      <button
        type="button"
        className="live-file-review"
        title={`Review ${source} changes`}
        aria-label={`Review ${source} changes in ${path}`}
        onClick={(event) => {
          event.stopPropagation()
          review({ cwd: projectPath, path, source })
        }}
      >
        {label}
      </button>
    )
  }
  return (
    <div
      data-workspace-files=""
      className="inspect-panel grid h-full grid-cols-1 grid-rows-[auto_auto_minmax(7rem,1fr)]"
    >
      <div className="desk-heading">
        <h3>Project files</h3>
        <Button
          size="xs"
          variant="ghost"
          className="max-w-1/2"
          title={status?.branch || "Source control"}
          onClick={openGit}
        >
          <GitBranch />
          <span className="truncate">{status?.branch || "Source control"}</span>
        </Button>
      </div>
      <div className="file-tools">
        <label>
          <Search />
          <input
            aria-label="Find a file"
            placeholder="Find a file…"
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setSearch("")
              if (event.key === "Enter" && filtered?.[0]) {
                if (filtered[0].endsWith("/")) openGit()
                else openFile(filtered[0])
              }
            }}
          />
          {search && (
            <button
              type="button"
              aria-label="Clear file search"
              onClick={() => setSearch("")}
            >
              <X />
            </button>
          )}
        </label>
        {(status || changed) && (
          <Button
            variant="outline"
            size="sm"
            aria-pressed={changed}
            aria-label="Changed files only"
            title="Changed files only"
            onClick={() => setChanged(!changed)}
          >
            <FileDiff />
            <span>Changed</span> {paths.size}
          </Button>
        )}
      </div>
      <div className="mt-3 scroll-pt-14 overflow-y-auto [scrollbar-width:thin]">
        {!changed && !query ? (
          <ProjectFileTree
            projectPath={projectPath}
            defaultOpen
            onFileSelect={openFile}
            renderFileStatus={fileStatus}
          />
        ) : changed && (error || isRepo === false) ? (
          <p role="status" className="text-xs text-muted-foreground">
            {error || "This folder is not a Git repository."}
          </p>
        ) : results?.error ? (
          <p className="text-xs text-destructive" role="alert">
            {results.error}
          </p>
        ) : !filtered ? (
          <p role="status" className="text-xs text-muted-foreground">
            Searching files…
          </p>
        ) : (
          <>
            {results?.truncated && (
              <p className="mb-2 text-xs text-muted-foreground">
                Showing partial results. Refine your search to see more files.
              </p>
            )}
            <FileResults
              key={String(changed) + query}
              paths={filtered}
              openFile={(path) =>
                path.endsWith("/") ? openGit() : openFile(path)
              }
              status={fileStatus}
            />
          </>
        )}
        {diffStats?.truncated && (
          <p className="text-xs text-muted-foreground">
            Line counts cover a partial diff.
          </p>
        )}
      </div>
    </div>
  )
}
