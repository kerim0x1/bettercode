import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react"
import {
  ChevronLeft,
  ChevronRight,
  FileDiff,
  LayoutDashboard,
  List,
  RefreshCw,
  Search,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { RepoMap, type RepoFile } from "./repo-map"
import { repoPath } from "./repo-map-layout"

const PAGE_SIZE = 24

type PanelProps = Omit<
  ComponentProps<typeof RepoMap>,
  "presentation" | "surface"
> & {
  /** Editor scrolls the whole workspace. The Agent panel scrolls only its tiles. */
  editorViewport?: RefObject<HTMLElement | null>
  refresh?: () => void
  refreshing?: boolean
  notice?: ReactNode
}

/** Limit the number of tiles, not the searchable inventory. */
export function RepoMapPanel({
  files,
  refresh,
  refreshing,
  notice,
  editorViewport,
  ...map
}: PanelProps) {
  const editor = Boolean(editorViewport)
  const [query, setQuery] = useState("")
  const [changed, setChanged] = useState(false)
  const [page, setPage] = useState(0)
  const [presentation, setPresentation] = useState<"map" | "list">("map")
  const viewport = useRef<HTMLDivElement>(null)
  const term = repoPath(query.trim()).toLowerCase()
  const matching = useMemo(() => {
    if (!term) return changed ? files.filter((file) => file.status) : files
    // Enter should prefer a pasted path, then a complete filename. Keep the
    // repository's activity order within equally good matches.
    const exact: RepoFile[] = []
    const suffix: RepoFile[] = []
    const partial: RepoFile[] = []
    for (const file of files) {
      if (changed && !file.status) continue
      const path = repoPath(file.path).toLowerCase()
      if (path === term) exact.push(file)
      else if (path.endsWith("/" + term)) suffix.push(file)
      else if (path.includes(term)) partial.push(file)
    }
    return exact.concat(suffix, partial)
  }, [changed, files, term])
  const pages = Math.ceil(matching.length / PAGE_SIZE)
  const current = Math.max(0, Math.min(page, pages - 1))
  const start = current * PAGE_SIZE
  const visible = useMemo(
    () => matching.slice(start, start + PAGE_SIZE),
    [matching, start]
  )
  // Only reset on navigation. Live agent or Git updates preserve the viewport.
  useLayoutEffect(() => {
    const scroll = editorViewport?.current ?? viewport.current
    if (scroll) scroll.scrollTop = 0
  }, [term, changed, current, presentation, editorViewport])
  const first = visible[0]
  const review =
    first?.status && first.status !== "untracked" ? map.onReviewFile : undefined
  function search(next: string) {
    setPage(0)
    setQuery(next)
  }
  return (
    <div data-repo-panel="" className="flex h-full min-w-0 flex-col gap-3">
      <div className="file-tools">
        <label>
          <Search />
          <input
            type="text"
            aria-label="Find a file on the map"
            aria-keyshortcuts={review ? "Enter Shift+Enter" : "Enter"}
            placeholder={editor ? "Search files or paths…" : "Find a file…"}
            value={query}
            onChange={(event) => search(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.stopPropagation()
                search("")
              } else if (
                event.key === "Enter" &&
                first &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault()
                if (event.shiftKey && review) review(first.path)
                else map.onOpenFile(first.path)
              }
            }}
          />
          {query && (
            <button
              type="button"
              aria-label="Clear file search"
              onClick={() => search("")}
            >
              <X />
            </button>
          )}
        </label>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-pressed={changed}
          aria-label="Changed files only"
          title="Changed files only"
          onClick={() => {
            setPage(0)
            setChanged(!changed)
          }}
        >
          <FileDiff />
          <span>Changed</span>
          {editor && <small>{map.changedFiles?.toLocaleString()}</small>}
        </Button>
        {editor && (
          <div
            className="workspace-map-views"
            role="group"
            aria-label="File layout"
          >
            {(["map", "list"] as const).map((view) => {
              const label = view === "map" ? "Repo Map" : "File list"
              return (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  key={view}
                  aria-label={label}
                  title={label}
                  aria-pressed={presentation === view}
                  onClick={() => setPresentation(view)}
                >
                  {view === "map" ? <LayoutDashboard /> : <List />}
                </Button>
              )
            })}
          </div>
        )}
        {refresh && (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            title="Refresh repo map"
            aria-label="Refresh repo map"
            disabled={refreshing}
            onClick={refresh}
          >
            <RefreshCw
              className={refreshing ? "motion-safe:animate-spin" : undefined}
            />
          </Button>
        )}
      </div>
      {notice}
      {visible.length ? (
        <div
          ref={viewport}
          className="min-h-36 overflow-y-auto [scrollbar-width:thin]"
        >
          <RepoMap
            {...map}
            presentation={presentation}
            surface={editor ? "editor" : "panel"}
            files={visible}
            totalFiles={map.totalFiles ?? files.length}
          />
        </div>
      ) : (
        <p
          role="status"
          className="py-5 text-center text-xs text-muted-foreground"
        >
          {term
            ? "No matching files."
            : changed
              ? "No changed files."
              : "No files to map in this folder."}
        </p>
      )}
      {(pages > 1 || term || changed) && visible.length > 0 && (
        <div
          className="flex items-center justify-between gap-2 text-xs text-muted-foreground"
          data-map-pages=""
        >
          <span role="status">
            {start + 1}–{start + visible.length} of{" "}
            {matching.length.toLocaleString()} {term ? "matching " : ""}
            {matching.length === 1 ? "file" : "files"}
          </span>
          {pages > 1 && (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="icon-xs"
                title="Previous files"
                aria-label="Previous files"
                disabled={current === 0}
                onClick={() => setPage(current - 1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-xs"
                title="Next files"
                aria-label="Next files"
                disabled={current === pages - 1}
                onClick={() => setPage(current + 1)}
              >
                <ChevronRight />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
