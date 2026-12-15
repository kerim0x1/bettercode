import { useTransition } from "react"
import {
  ChevronRight,
  FilePlus2,
  FolderClosed,
  FolderOpen,
  FolderPlus,
  RefreshCw,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { CollapsibleTrigger } from "@/components/ui/collapsible"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { getFolderIconUrl } from "@/lib/file-icons"
import "./project-tree-header.css"

/** Keep named Material icons and show a recognizable folder for other roots. */
export function ProjectFolderIcon({
  path,
  open,
}: {
  path: string
  open: boolean
}) {
  const icon = getFolderIconUrl(open, path)
  if (icon !== getFolderIconUrl(open)) {
    return (
      <img
        src={icon}
        width={18}
        height={18}
        alt=""
        draggable={false}
        className="shrink-0"
      />
    )
  }
  const Folder = open ? FolderOpen : FolderClosed
  return <Folder className="project-folder-icon" aria-hidden="true" />
}

/** Loaded entries are not a project-wide file count. */
export function fileTreeCountLabel(totalCount: number) {
  return {
    text: `${totalCount} loaded`,
    title:
      "Files and folders loaded so far. Open a folder to load its contents.",
  }
}

interface ProjectTreeHeaderProps {
  projectPath: string
  sectionTitle?: string
  open: boolean
  dropTarget: boolean
  count?: number
  onCreate: (parent: string, type: "file" | "folder") => void
  onRefresh: () => Promise<void> | undefined
}

export function ProjectTreeHeader({
  projectPath,
  sectionTitle,
  open,
  dropTarget,
  count,
  onCreate,
  onRefresh,
}: ProjectTreeHeaderProps) {
  const [refreshing, startRefresh] = useTransition()
  const name = projectPath.split(/[/\\]/).filter(Boolean).at(-1) || projectPath
  const label = count === undefined ? undefined : fileTreeCountLabel(count)
  const actions = [
    {
      name: "New file",
      Icon: FilePlus2,
      run: () => onCreate(projectPath, "file"),
    },
    {
      name: "New folder",
      Icon: FolderPlus,
      run: () => onCreate(projectPath, "folder"),
    },
    {
      name: "Refresh workspace files",
      Icon: RefreshCw,
      busy: refreshing,
      run: () =>
        startRefresh(async () => {
          await onRefresh()
        }),
    },
  ]
  return (
    <div
      className="project-tree-header"
      data-file-tree-drop-target={dropTarget || undefined}
    >
      <Tooltip delayDuration={420}>
        <CollapsibleTrigger asChild>
          <TooltipTrigger
            type="button"
            aria-label={
              sectionTitle ? `${sectionTitle}: ${name}` : `Workspace: ${name}`
            }
            aria-description={
              label
                ? `${projectPath}. ${label.text}. ${label.title}`
                : projectPath
            }
            className="project-tree-toggle"
          >
            <ChevronRight className="project-tree-arrow" aria-hidden="true" />
            <ProjectFolderIcon path={projectPath} open={open} />
            <span className="truncate" dir="auto">
              {sectionTitle ?? name}
            </span>
            {count !== undefined && (
              <span
                className="project-tree-count tabular-nums"
                aria-hidden="true"
              >
                {count.toLocaleString()}
              </span>
            )}
          </TooltipTrigger>
        </CollapsibleTrigger>
        <TooltipContent
          side="top"
          align="start"
          sideOffset={5}
          className="flex-col items-start gap-1 border bg-popover text-popover-foreground [&_svg]:bg-popover [&_svg]:fill-popover"
        >
          <span className="font-medium break-all">{projectPath}</span>
          {label && (
            <span className="text-muted-foreground">
              Files and folders · {label.text}
            </span>
          )}
          {dropTarget && <span>Move to workspace root</span>}
        </TooltipContent>
      </Tooltip>
      <div
        role="group"
        aria-label="Workspace file actions"
        className="project-tree-actions"
      >
        {actions.map(({ name, Icon, busy, run }) => (
          <Tooltip key={name} delayDuration={300}>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                type="button"
                aria-label={name}
                aria-busy={busy || undefined}
                aria-disabled={busy || undefined}
                onClick={busy ? undefined : run}
              >
                <Icon
                  aria-hidden="true"
                  className={busy ? "motion-safe:animate-spin" : undefined}
                />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={5}>
              {busy ? "Refreshing…" : name}
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
    </div>
  )
}
