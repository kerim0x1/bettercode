import { useMemo, type KeyboardEvent, type ReactNode } from "react"
import { ProjectFolderIcon } from "@/components/file-tree/project-tree-header"
import "./editor-workspace-navigation.css"
import {
  CheckIcon,
  ChevronDownIcon,
  FilesIcon,
  FileDiffIcon,
  FileSearchIcon,
  FolderOpenIcon,
  GitBranchIcon,
  LayoutGridIcon,
  ListTreeIcon,
  MoreHorizontalIcon,
  SearchCodeIcon,
  SearchIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { useChatStore } from "@/lib/chat-store"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import type { EditorSidebarView } from "@/lib/preferences-store"
import { editorWorkspaceKey } from "@/lib/editor-workspace"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

const primaryViews = [
  { id: "files", label: "Files", icon: FilesIcon },
  { id: "search", label: "Search", icon: SearchIcon },
  { id: "source-control", label: "Git", icon: GitBranchIcon },
  { id: "diff", label: "Diff", icon: FileDiffIcon },
  { id: "map", label: "Code Map", icon: LayoutGridIcon },
] as const
const secondaryViews = [
  { id: "outline", label: "File outline", icon: ListTreeIcon },
  { id: "references", label: "References", icon: SearchCodeIcon },
] as const

function moveViewFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey)
    return
  const keys = [
    "ArrowDown",
    "ArrowRight",
    "ArrowUp",
    "ArrowLeft",
    "Home",
    "End",
  ]
  if (!keys.includes(event.key)) return
  const buttons = Array.from(event.currentTarget.querySelectorAll("button"))
  const index = buttons.findIndex((button) => button === event.target)
  // Radix portals also bubble to the nav. Let those menus handle their own keys.
  if (index < 0) return
  event.preventDefault()
  const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : (index + step + buttons.length) % buttons.length
  buttons[next].focus()
}

export function EditorWorkspaceNavigation({
  editorMode = true,
  children,
  projectPath,
  projectName,
  view,
  onViewChange,
  onOpenFolder,
}: {
  editorMode?: boolean
  children?: ReactNode
  projectPath: string | null
  projectName?: string | null
  view: EditorSidebarView
  onViewChange: (view: EditorSidebarView) => void
  onOpenFolder: () => void
}) {
  const threads = useChatStore((state) => state.threads)
  const workspaces = useMemo(() => {
    const seen = new Set<string>()
    return threads.flatMap((thread) => {
      const path = resolveThreadRuntimePath(thread)
      if (!path) return []
      const key = editorWorkspaceKey(path)
      if (seen.has(key)) return []
      seen.add(key)
      return [
        {
          path,
          threadId: thread.id,
          name:
            thread.projectName ||
            path.split(/[\\/]/).filter(Boolean).pop() ||
            path,
        },
      ]
    })
  }, [threads])
  const name =
    projectName ||
    projectPath?.split(/[\\/]/).filter(Boolean).pop() ||
    "Open workspace"

  // Older saved preferences still use "agents" for the explorer fallback.
  const selected = view === "agents" ? "files" : view
  const nested = secondaryViews.find(({ id }) => id === selected)
  const MoreIcon = nested?.icon ?? MoreHorizontalIcon
  const views = (
    <nav
      aria-label="Editor views"
      className="editor-view-nav"
      onKeyDown={moveViewFocus}
    >
      {primaryViews.map(({ id, label, icon: Icon }) => (
        <Button
          variant="ghost"
          size="sm"
          key={id}
          type="button"
          aria-current={selected === id ? "page" : undefined}
          title={label}
          aria-label={label}
          onClick={() => onViewChange(id)}
        >
          <Icon strokeWidth={1.7} aria-hidden />
          <span>
            {id === "map" ? (
              <>
                <span className="editor-map-prefix">Code </span>Map
              </>
            ) : (
              label
            )}
          </span>
        </Button>
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            aria-label="More editor views"
            aria-current={nested ? "page" : undefined}
            title={
              nested
                ? nested.label + " · More editor views"
                : "More editor views"
            }
          >
            <MoreIcon strokeWidth={1.7} aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="bottom">
          {secondaryViews.map(({ id, label, icon: Icon }) => (
            <DropdownMenuItem key={id} onSelect={() => onViewChange(id)}>
              <Icon />
              {label}
              {selected === id && <CheckIcon className="ml-auto" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  )
  return (
    <div className="@container/editor-sidebar flex min-h-0 flex-1 flex-col">
      <div
        className="editor-workspace-shell"
        data-editor={editorMode || undefined}
      >
        <div className="editor-project-bar flex h-10 shrink-0 items-center">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                aria-label={`Workspace: ${name}. Switch workspace`}
                title={projectPath || "Choose a project to start"}
                className="min-w-0 flex-1 justify-start gap-1.5 rounded-lg px-1.5 text-left text-[13px] font-semibold"
              >
                <ProjectFolderIcon
                  path={projectPath ?? ""}
                  open={!!projectPath}
                />
                <span className="truncate">{name}</span>
                <ChevronDownIcon
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="w-80 max-w-[calc(100vw-16px)]"
            >
              <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
              {workspaces.map((workspace) => {
                const current =
                  !!projectPath &&
                  editorWorkspaceKey(workspace.path) ===
                    editorWorkspaceKey(projectPath)
                return (
                  <DropdownMenuItem
                    key={workspace.path}
                    title={workspace.path}
                    onSelect={() => {
                      if (current) return
                      useChatStore
                        .getState()
                        .setActiveThread(workspace.threadId)
                      window.dispatchEvent(
                        new CustomEvent("betterc0de:open-thread", {
                          detail: { threadId: workspace.threadId },
                        })
                      )
                    }}
                  >
                    <ProjectFolderIcon path={workspace.path} open={current} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{workspace.name}</span>
                      <span className="block truncate text-[11px] font-normal text-muted-foreground">
                        {workspace.path}
                      </span>
                    </span>
                    {current && <CheckIcon className="size-3.5 shrink-0" />}
                  </DropdownMenuItem>
                )
              })}
              {workspaces.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem onSelect={onOpenFolder}>
                <FolderOpenIcon />
                Open folder…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {projectPath && (
            <>
              {editorMode && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Quick open file"
                  title={
                    typeof navigator !== "undefined" &&
                    /Mac|iPhone|iPad/.test(navigator.platform)
                      ? "Quick open file (⌘ P)"
                      : "Quick open file (Ctrl+P)"
                  }
                  onClick={() =>
                    window.dispatchEvent(
                      new Event("betterc0de:open-quick-open")
                    )
                  }
                >
                  <FileSearchIcon className="size-4" aria-hidden />
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Open folder"
                title="Open folder"
                onClick={onOpenFolder}
              >
                <FolderOpenIcon className="size-4" aria-hidden />
              </Button>
            </>
          )}
        </div>
        {views}
        {nested && (
          <h2 className="px-3 pt-2 text-xs font-semibold">{nested.label}</h2>
        )}
        <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
      </div>
    </div>
  )
}
