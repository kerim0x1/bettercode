import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react"
import { FileDiff, GitBranch, TriangleAlert } from "lucide-react"
import { formatByteSize } from "@betterc0de/schema/output-bounds"
import { ProjectFolderIcon } from "@/components/file-tree/project-tree-header"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { DotMark } from "./marks"
import { Delta, FileGlyph } from "./patch-ui"
import { repoMapLayout, repoPath, type RepoFile } from "./repo-map-layout"
import "./repo-map.css"

export type { RepoFile } from "./repo-map-layout"

export type RepoAgent = {
  id: string
  name: string
  file?: string
  action?: "read" | "edit"
  task?: string
}

type RepoMapProps = {
  title: string
  branch?: string
  files: readonly RepoFile[]
  agents: readonly RepoAgent[]
  onOpenFile: (path: string) => void
  onReviewFile?: (path: string) => void
  totalFiles?: number
  changedFiles?: number
  className?: string
  presentation?: "map" | "list"
  surface?: "panel" | "editor"
}

const statuses = {
  staged: "Staged",
  unstaged: "Unstaged",
  changed: "Changed",
  untracked: "New",
}

function fileSize(file: RepoFile) {
  if (file.lines !== undefined)
    return file.lines.toLocaleString() + (file.lines === 1 ? " line" : " lines")
  if (file.sizeBytes !== undefined) return formatByteSize(file.sizeBytes)
}

function hasChanges(file: RepoFile) {
  return Boolean(file.status || file.added || file.removed)
}

function fileDelta(file: RepoFile) {
  if (file.added !== undefined && file.removed !== undefined)
    return <Delta added={file.added} removed={file.removed} />
  if (file.added !== undefined)
    return <span className="text-success">+{file.added}</span>
  if (file.removed !== undefined)
    return <span className="text-destructive">−{file.removed}</span>
  return file.status ? statuses[file.status] : fileSize(file)
}

function involvement(agent: RepoAgent, file: RepoFile) {
  if (agent.file && repoPath(agent.file) === repoPath(file.path))
    return agent.action === "read" ? "Reading" : "Editing"
  if (file.agentIds?.includes(agent.id)) return "Edited"
}

function FileName({ path }: { path: string }) {
  const name = repoPath(path).split("/").at(-1)!
  const dot = name.lastIndexOf(".")
  const split = dot > 0 && name.length - dot <= 6 ? dot : name.length
  const stem = name.slice(0, split)
  // Keep the extension and the distinguishing part of e.g. repo-map-files.ts
  // together. Tall tiles can wrap once at a natural separator.
  const separator = Math.max(
    stem.lastIndexOf("-"),
    stem.lastIndexOf("_"),
    stem.lastIndexOf("."),
    stem.search(/[a-z][A-Z][^A-Z]*$/)
  )
  const end = separator > 0 ? separator + 1 : 0
  return (
    <strong>
      {end > 0 && <span>{stem.slice(0, end)}</span>}
      <span className="repo-map-suffix">
        <span>{stem.slice(end)}</span>
        {name.slice(split)}
      </span>
    </strong>
  )
}

function FileTile({
  file,
  group,
  agents,
  selected,
  current,
  onFocus,
  onOpenFile,
  onReviewFile,
}: Pick<RepoMapProps, "onOpenFile" | "onReviewFile"> & {
  file: RepoFile
  group: string
  agents: (RepoAgent & { tone: number })[]
  selected?: string
  current: boolean
  onFocus: () => void
}) {
  const path = repoPath(file.path)
  const subdirectory =
    group === "/" ? "" : path.slice(group.length + 1, path.lastIndexOf("/"))
  const people = agents.filter((agent) => involvement(agent, file))
  const live = people.filter((agent) => involvement(agent, file) !== "Edited")
  const writers = live.filter((agent) => agent.action !== "read")
  const conflict = writers.length > 1
  const ownerId = file.agentIds?.at(-1)
  const owner =
    people.find((agent) => agent.id === selected) ??
    writers.at(-1) ??
    people.find((agent) => agent.id === ownerId) ??
    live[0]
  const active = live.length ? (writers.length ? "edit" : "read") : undefined
  const faded = selected && !people.some((agent) => agent.id === selected)
  const review =
    onReviewFile && hasChanges(file) && file.status !== "untracked"
      ? () => onReviewFile(file.path)
      : undefined
  const label = [
    file.path,
    fileSize(file),
    file.status && statuses[file.status],
    file.added !== undefined && file.added + " added",
    file.removed !== undefined && file.removed + " removed",
    conflict && "Multiple agents editing",
    ...people.map(
      (agent) => agent.name + " " + involvement(agent, file)?.toLowerCase()
    ),
    review && "Shift+Enter to review changes",
  ]
    .filter(Boolean)
    .join(", ")

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-repo-file={file.path}
            data-tone={owner?.tone}
            data-live={active}
            data-conflict={conflict || undefined}
            data-changed={hasChanges(file) || undefined}
            data-new={file.status === "untracked" || undefined}
            data-faded={faded || undefined}
            aria-label={label}
            aria-keyshortcuts={review ? "Shift+Enter" : undefined}
            tabIndex={current ? 0 : -1}
            onFocus={onFocus}
            onClick={() => onOpenFile(file.path)}
            onKeyDown={(event) => {
              if (review && event.key === "Enter" && event.shiftKey) {
                event.preventDefault()
                review()
              }
            }}
          >
            <FileGlyph name={file.path} size={15} />
            <FileName path={file.path} />
            {subdirectory && (
              <span className="repo-map-subdirectory" dir="rtl">
                <bdi>{subdirectory}/</bdi>
              </span>
            )}
            <span className="repo-map-meta">{fileDelta(file)}</span>
            {live.length > 0 && (
              <span className="repo-map-live" aria-hidden="true">
                {conflict ? (
                  <TriangleAlert size={13} />
                ) : (
                  <DotMark tone={(writers.at(-1) ?? live[0]).tone} />
                )}
                {live.length > 1 && <small>{live.length}</small>}
              </span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent
          className="repo-file-card"
          sideOffset={5}
          collisionPadding={8}
        >
          <span className="repo-file-path">
            <FileGlyph name={file.path} size={15} />
            {file.path}
          </span>
          <span className="repo-file-stats">
            {fileSize(file) && <span>{fileSize(file)}</span>}
            {file.status && <span>{statuses[file.status]}</span>}
            {(file.added !== undefined || file.removed !== undefined) &&
              fileDelta(file)}
          </span>
          {conflict && (
            <span className="repo-file-warning">
              <TriangleAlert size={13} /> Multiple agents editing
            </span>
          )}
          {people.map((agent) => (
            <span key={agent.id} className="repo-file-person">
              <DotMark tone={agent.tone} />
              <span>
                {agent.name} · {involvement(agent, file)}
                {agent.task && involvement(agent, file) !== "Edited" && (
                  <small>{agent.task}</small>
                )}
              </span>
            </span>
          ))}
          {review && (
            <span className="repo-file-hint">
              <FileDiff size={13} /> Review changes <kbd>Shift + Enter</kbd>
            </span>
          )}
        </TooltipContent>
      </Tooltip>
      {review && (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          data-repo-review={file.path}
          aria-label={"Review changes in " + file.path}
          title="Review changes"
          tabIndex={-1}
          onClick={review}
        >
          <FileDiff />
        </Button>
      )}
    </>
  )
}

/** The map has a single tab stop. Arrow keys visit files folder by folder. */
export function RepoMap({
  title,
  branch,
  files,
  agents,
  onOpenFile,
  onReviewFile,
  totalFiles,
  changedFiles,
  className,
  presentation = "map",
  surface = "panel",
}: RepoMapProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(420)
  const [agentId, selectAgent] = useState<string>()
  const [cursor, setCursor] = useState<string>()
  useLayoutEffect(() => {
    const root = ref.current
    if (!root || typeof ResizeObserver === "undefined") return
    const resize = () => {
      if (root.clientWidth) setWidth(root.clientWidth)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  const layout = useMemo(
    () => repoMapLayout(files, width, surface),
    [files, width, surface]
  )
  const visible = layout.folders.flatMap((folder) =>
    folder.tiles.map((tile) => tile.value)
  )
  const current = visible.find((file) => file.path === cursor) ?? visible[0]
  const owners = agents
    .map((agent, i) => ({
      ...agent,
      tone: [0, 2, 1, 3, 4][i % 5],
      count: visible.filter((file) => involvement(agent, file)).length,
    }))
    .filter((agent) => agent.count)
  const selected = owners.find((agent) => agent.id === agentId)?.id
  const changed = changedFiles ?? visible.filter(hasChanges).length
  const total = totalFiles ?? visible.length

  function move(event: KeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const index = visible.indexOf(current)
    const next = {
      ArrowLeft: index - 1,
      ArrowUp: index - 1,
      ArrowRight: index + 1,
      ArrowDown: index + 1,
      Home: 0,
      End: visible.length - 1,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    const tiles =
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        "[data-repo-file]"
      )
    tiles[next]?.focus()
  }

  return (
    <div
      ref={ref}
      data-repo-map=""
      data-repo-layout={presentation}
      className={cn("repo-map", className)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && selected) {
          event.stopPropagation()
          selectAgent(undefined)
        }
      }}
    >
      {surface !== "editor" && (
        <div className="repo-map-summary">
          <span className="repo-map-project">
            <ProjectFolderIcon path={title} open />
            <strong title={title}>{title}</strong>
            {branch && (
              <span title={branch}>
                <GitBranch size={12} />
                <span>{branch}</span>
              </span>
            )}
          </span>
          <span>
            <strong>{changed.toLocaleString()}</strong> of{" "}
            {total.toLocaleString()} {total === 1 ? "file" : "files"} changed
          </span>
        </div>
      )}
      {owners.length > 0 && (
        <div
          className="repo-map-agents"
          role="group"
          aria-label="Highlight agent files"
        >
          {owners.map(({ id, name, count, tone }) => (
            <Button
              key={id}
              type="button"
              size="xs"
              variant="ghost"
              data-repo-agent={id}
              data-tone={tone}
              title={name}
              aria-pressed={id === selected}
              aria-label={
                name + ", " + count + (count === 1 ? " file" : " files")
              }
              onClick={() => selectAgent(id === selected ? undefined : id)}
            >
              <DotMark tone={tone} />
              <span className="truncate">{name}</span>
              <small>{count}</small>
            </Button>
          ))}
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {owners
          .filter((agent) => agent.file)
          .map(
            (agent) =>
              agent.name +
              (agent.action === "read" ? " reading " : " editing ") +
              agent.file
          )
          .join(". ")}
      </span>
      {visible.length ? (
        <TooltipProvider delayDuration={260}>
          <div
            className="repo-map-board"
            role="group"
            aria-label="Repository files. Use the arrow keys to navigate and Enter to open."
            style={
              presentation === "map" ? { height: layout.height } : undefined
            }
            onKeyDown={move}
          >
            {layout.folders.map((folder) => (
              <div
                className="repo-map-folder"
                key={folder.path}
                style={presentation === "map" ? folder.box : undefined}
              >
                <span className="repo-map-folder-label" title={folder.path}>
                  <FileGlyph name={folder.path} expanded size={14} />
                  <span dir="rtl">
                    <bdi>{folder.path}</bdi>
                  </span>
                  {surface === "editor" && (
                    <small title="Files shown in this folder">
                      {folder.tiles.length}
                    </small>
                  )}
                </span>
                {folder.tiles.map(({ box, value: file }) => (
                  <div
                    className="repo-map-tile"
                    key={file.path}
                    style={presentation === "map" ? box : undefined}
                  >
                    <FileTile
                      file={file}
                      group={folder.path}
                      agents={owners}
                      selected={selected}
                      current={file === current}
                      onFocus={() => setCursor(file.path)}
                      onOpenFile={onOpenFile}
                      onReviewFile={onReviewFile}
                    />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </TooltipProvider>
      ) : (
        <p role="status" className="py-4 text-sm text-muted-foreground">
          No files to display.
        </p>
      )}
    </div>
  )
}
