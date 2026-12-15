import { Fragment, useRef } from "react"
import {
  Activity,
  Check,
  ChevronDown,
  ExternalLink,
  FileDiff,
  Files,
  GitBranch,
  Globe,
  LayoutDashboard,
  PanelsTopLeft,
  ListChecks,
  PanelRight,
  SquareTerminal,
  Users,
  type LucideIcon,
} from "lucide-react"
import { OpenTargetIcon } from "@/components/icons/open-target-icons"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useOpenTargets } from "@/hooks/use-open-targets"
import { usePlanStreamingState } from "@/hooks/use-chat-streaming-state"
import type { WorkspaceTab } from "@/lib/preferences-store"
import { toast } from "@/lib/toast"
import { affectUI } from "@/lib/ui-preview"
import { useWorkspaceGit } from "@/lib/workspace-git-store"
import { openInEditor } from "@/services/backend/gitApi"
import "./live-workspace.css"

const views = {
  overview: { label: "Overview", icon: LayoutDashboard },
  files: { label: "Files", icon: Files },
  "repo-map": { label: "Repo Map", icon: PanelsTopLeft },
  diff: { label: affectUI ? "Changes" : "Diff", icon: FileDiff },
  plan: { label: "Plan", icon: ListChecks },
  git: { label: "Git", icon: GitBranch },
  browser: { label: "Browser", icon: Globe },
  terminal: { label: "Terminal", icon: SquareTerminal },
  agents: { label: "Agents", icon: Users },
  activity: { label: "Activity", icon: Activity },
} satisfies Record<WorkspaceTab, { label: string; icon: LucideIcon }>

export function WorkspacePlaceholder({
  tab,
  children,
}: {
  tab: "plan" | "agents" | "activity"
  children: React.ReactNode
}) {
  const { icon: Icon } = views[tab]
  return (
    <div className="workspace-placeholder" role="status">
      <span aria-hidden="true">
        <Icon />
      </span>
      <strong>
        {tab === "plan"
          ? "No plans yet"
          : tab === "agents"
            ? "Chat agents"
            : "Chat activity"}
      </strong>
      <p>{children}</p>
    </div>
  )
}

interface HeaderProps {
  open: boolean
  tab: WorkspaceTab
  select: (tab: WorkspaceTab) => void
  close: () => void
  threadId: string | null
  cwd: string | null
  browserTabs: React.ReactNode
  docked: boolean
  toggleTerminal?: () => void
}

function OpenIn({ open, cwd }: Pick<HeaderProps, "open" | "cwd">) {
  const { targets, loading } = useOpenTargets(open && !!cwd)
  const available = targets?.filter((target) => target.available)
  if (affectUI && !cwd) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={affectUI ? "ghost" : "outline"}
          size={affectUI ? "icon-xs" : "xs"}
          disabled={!cwd}
          aria-label="Open in"
          title="Open in"
          className={
            affectUI ? undefined : "h-6 gap-1.5 rounded-lg px-2 text-[11px]"
          }
        >
          <ExternalLink />
          {!affectUI && (
            <>
              Open in
              <ChevronDown className="size-3 text-muted-foreground" />
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={affectUI ? "end" : "start"}
        className="min-w-[190px]"
      >
        {affectUI && <DropdownMenuLabel>Open in</DropdownMenuLabel>}
        {loading || !available ? (
          <DropdownMenuItem disabled>Detecting…</DropdownMenuItem>
        ) : !available.length ? (
          <DropdownMenuItem disabled>No tools found</DropdownMenuItem>
        ) : (
          available.map((target, index) => (
            <Fragment key={target.id}>
              {index > 0 && available[index - 1]!.group !== target.group && (
                <DropdownMenuSeparator />
              )}
              <DropdownMenuItem
                className="gap-2.5"
                onSelect={() => {
                  if (cwd)
                    void openInEditor(cwd, target.id).catch(() =>
                      toast.error(`Could not open ${target.label}.`)
                    )
                }}
              >
                <OpenTargetIcon id={target.id} className="size-4" />
                {target.label}
              </DropdownMenuItem>
            </Fragment>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// Only subscribe to changing plan content and Git metadata while the menu is open.
function WorkspaceMenu({
  tab,
  select,
  cwd,
  threadId,
}: Pick<HeaderProps, "tab" | "select" | "cwd" | "threadId">) {
  const { status } = useWorkspaceGit(cwd)
  const { allPlans, isPlanStreaming } = usePlanStreamingState(threadId)
  const count =
    status &&
    new Set([...status.modified, ...status.staged, ...status.untracked]).size
  const hints: Partial<Record<WorkspaceTab, string | undefined>> = {
    git: status?.branch || undefined,
    diff: count ? `${count} file${count === 1 ? "" : "s"}` : undefined,
    plan: isPlanStreaming
      ? "Live"
      : allPlans.length
        ? String(allPlans.length)
        : undefined,
  }
  return (
    <>
      {affectUI && <DropdownMenuLabel>Workspace</DropdownMenuLabel>}
      {(Object.keys(views) as WorkspaceTab[]).map((key) => {
        if (
          !affectUI &&
          (key === "agents" || key === "activity" || key === "repo-map")
        )
          return null
        const { label, icon: Icon } = views[key]
        return (
          <DropdownMenuItem
            key={key}
            className="gap-2.5"
            onSelect={() => select(key)}
          >
            <Icon className="size-3.5 text-muted-foreground" />
            <span className="flex-1">{label}</span>
            {key === tab ? (
              <Check className="size-3.5" />
            ) : (
              hints[key] && (
                <small className="max-w-28 truncate" title={hints[key]}>
                  {hints[key]}
                </small>
              )
            )}
          </DropdownMenuItem>
        )
      })}
    </>
  )
}

export function WorkspaceHeader({
  open,
  tab,
  select,
  close,
  cwd,
  threadId,
  browserTabs,
  docked,
  toggleTerminal,
}: HeaderProps) {
  const { label, icon: Icon } = views[tab]
  const pointer = useRef(false)
  const externalTools = <OpenIn open={open} cwd={cwd} />
  return (
    <>
      <header
        data-workspace-header=""
        className="flex h-9 shrink-0 items-center gap-1 bg-sidebar px-2"
      >
        {!affectUI && (browserTabs || externalTools)}
        {!affectUI && <span className="flex-1" />}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              variant={affectUI ? "ghost" : "outline"}
              size={affectUI ? "sm" : "xs"}
              aria-label={`Current view: ${label}. Change workspace view`}
              className={
                affectUI
                  ? "view-trigger"
                  : "h-7 min-w-[112px] justify-between gap-2 rounded-lg px-2.5 text-[11px]"
              }
            >
              <Icon className="size-3.5" />
              {label}
              <ChevronDown className="size-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align={affectUI ? "start" : "end"}
            className={
              affectUI
                ? "preview-menu workspace-menu min-w-56"
                : "min-w-[190px]"
            }
            onPointerDownCapture={() => {
              pointer.current = true
            }}
            onKeyDownCapture={() => {
              pointer.current = false
            }}
            onCloseAutoFocus={(event) => {
              if (pointer.current) event.preventDefault()
              pointer.current = false
            }}
          >
            {open && (
              <WorkspaceMenu
                tab={tab}
                select={select}
                cwd={cwd}
                threadId={threadId}
              />
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {affectUI && (
          <>
            <span />
            {externalTools}
            {(
              [
                tab === "files" ? "repo-map" : "files",
                "diff",
                "browser",
              ] as const
            ).map((key) => {
              if (key === tab) return null
              const { label: name, icon: Shortcut } = views[key]
              return (
                <Button
                  key={key}
                  className={key === "browser" ? undefined : "desk-shortcut"}
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Show ${name.toLowerCase()}`}
                  title={name}
                  onClick={() => select(key)}
                >
                  <Shortcut />
                </Button>
              )
            })}
            {tab !== "terminal" && toggleTerminal && (
              <Button
                variant="ghost"
                size="icon-xs"
                title="Toggle terminal"
                aria-label="Toggle terminal"
                aria-pressed={docked}
                onClick={toggleTerminal}
              >
                <SquareTerminal />
              </Button>
            )}
            <i className="desk-rule" aria-hidden="true" />
          </>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          title="Close workspace"
          aria-label="Close workspace"
          onClick={close}
        >
          <PanelRight className="size-3.5" />
        </Button>
      </header>
      {affectUI && browserTabs && (
        <div className="workspace-browser-tabs">{browserTabs}</div>
      )}
    </>
  )
}
