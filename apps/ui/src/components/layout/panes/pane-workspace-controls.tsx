import { Fragment, useEffect, useRef, useState, type ReactNode } from "react"
import { create } from "zustand"
import {
  CheckIcon,
  ChevronDownIcon,
  FileDiffIcon,
  FolderOpenIcon,
  GitBranchIcon,
  GitCommitVerticalIcon,
  Loader2Icon,
  PanelBottomIcon,
  PanelRightIcon,
  PlayIcon,
  ServerIcon,
  SquareMenuIcon,
} from "lucide-react"
import { toast } from "sonner"
import type { GitStatus } from "@betterc0de/schema"
import { cn } from "@/lib/utils"
import { useActiveThreadMeta } from "@/lib/chat-store"
import { usePreferencesStore } from "@/lib/preferences-store"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import {
  loadWorkspaceBranches,
  useWorkspaceGit,
} from "@/lib/workspace-git-store"
import {
  readProjectScripts,
  scriptRunCommand,
  type ProjectScripts,
} from "@/lib/project-scripts"
import { useOpenTargets } from "@/hooks/use-open-targets"
import { getRuntimeDebugInfo } from "@/services/backend/coreApi"
import {
  gitCheckoutBranch,
  gitCommit,
  gitPush,
  gitStageAll,
  openInEditor,
  type OpenTarget,
} from "@/services/backend/gitApi"
import { OpenTargetIcon } from "@/components/icons/open-target-icons"
import { Button } from "@/components/ui/button"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  MENU_BUTTON,
  MENU_PANEL,
  MENU_SEPARATOR,
} from "@/components/ui/menu-chrome"

/**
 * The active pane's header controls, right of the chat title: the project
 * card (machine, Open in, scripts, branch, commit, changes) and, in Agent
 * mode, the terminal and right panel toggles. They are the header's
 * `icon-xs` ghost buttons; an open card or a shown panel reads as a
 * `foreground` icon, never a fill. The right panel's toggle steps aside
 * while the panel is open, because the panel's own header closes it.
 */
export function PaneWorkspaceControls() {
  const thread = useActiveThreadMeta()
  const projectPath = resolveThreadRuntimePath(thread)
  const agent = usePreferencesStore((s) => s.appMode === "agent")
  const terminalOpen = usePreferencesStore((s) => s.terminalOpen)
  const rightPanelOpen = usePreferencesStore((s) => s.rightSidebarOpen)

  return (
    <div className="flex items-center">
      {projectPath ? (
        <ProjectCard
          projectPath={projectPath}
          threadId={thread?.id ?? null}
          agent={agent}
        />
      ) : null}
      {agent ? (
        <PanelToggle
          label={terminalOpen ? "Hide terminal" : "Show terminal"}
          shortcut={isMac() ? "\u2318J" : "Ctrl+J"}
          pressed={terminalOpen}
          onToggle={() =>
            usePreferencesStore.getState().set("terminalOpen", !terminalOpen)
          }
        >
          <PanelBottomIcon className="size-3.5" strokeWidth={1.75} />
        </PanelToggle>
      ) : null}
      {agent && !rightPanelOpen ? (
        <PanelToggle
          label="Show right panel"
          pressed={false}
          onToggle={() =>
            usePreferencesStore.getState().set("rightSidebarOpen", true)
          }
        >
          <PanelRightIcon className="size-3.5" strokeWidth={1.75} />
        </PanelToggle>
      ) : null}
    </div>
  )
}

function isMac(): boolean {
  return typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)
}

const ICON_BUTTON =
  "text-muted-foreground transition-[color,scale] duration-150 ease-out hover:text-foreground active:scale-[0.96] motion-reduce:transition-none"

function PanelToggle({
  label,
  shortcut,
  pressed,
  onToggle,
  children,
}: {
  label: string
  shortcut?: string
  pressed: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      aria-pressed={pressed}
      title={shortcut ? `${label} (${shortcut})` : label}
      onClick={onToggle}
      className={cn(ICON_BUTTON, pressed && "text-foreground")}
    >
      {children}
    </Button>
  )
}

// ── The project card ─────────────────────────────────────────────────────

type Section = "open" | "scripts" | "branch" | "commit"

type RepoState =
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "failed" }
  | {
      kind: "git"
      status: GitStatus
      additions: number
      deletions: number
    }

const ROW = cn(MENU_BUTTON, "min-h-8 text-[12px]")
const SUB_ROW = cn(MENU_BUTTON, "pl-[30px]")
const DETAIL = "ml-auto shrink-0 text-[11px] text-muted-foreground tabular-nums"
const NOTE = "px-2 pb-1 pl-[30px] text-[11px] text-muted-foreground"
const OPEN_TARGET_KEY = "betterc0de-open-target"

let hostnamePromise: Promise<string | null> | null = null

/** The machine the backend runs on; null when it is not ours to show. */
function loadHostname(): Promise<string | null> {
  hostnamePromise ??= getRuntimeDebugInfo()
    .then(({ system }) =>
      system.hostname && system.hostname !== "[redacted]"
        ? system.hostname
        : null
    )
    .catch(() => {
      hostnamePromise = null
      return null
    })
  return hostnamePromise
}

const PROJECT_CARD_KEY = "betterc0de-project-card-open"

function readCardOpen(): boolean {
  try {
    return window.localStorage.getItem(PROJECT_CARD_KEY) === "1"
  } catch {
    return false
  }
}

/** Whether the project card is switched on: one switch for every chat. */
const useProjectCardOpen = create<{
  open: boolean
  setOpen: (open: boolean) => void
}>((set) => ({
  open: readCardOpen(),
  setOpen: (open) => {
    try {
      window.localStorage.setItem(PROJECT_CARD_KEY, open ? "1" : "0")
    } catch {
      // Remembering the switch is a convenience.
    }
    set({ open })
  },
}))

function errorText(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : "Something went wrong."
}

/** The folder's own name, the card's title. */
function folderName(projectPath: string): string {
  return projectPath.split(/[\\/]/).filter(Boolean).at(-1) ?? projectPath
}

/** The path with the home folder written as `~`. */
function homeRelativePath(projectPath: string): string {
  return projectPath
    .replace(/^[a-z]:[\\/]users[\\/][^\\/]+/i, "~")
    .replace(/^\/(?:Users|home)\/[^/]+/, "~")
}

function ProjectCard({
  projectPath,
  threadId,
  agent,
}: {
  projectPath: string
  threadId: string | null
  agent: boolean
}) {
  const open = useProjectCardOpen((state) => state.open)
  const setOpen = useProjectCardOpen((state) => state.setOpen)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  // Focus moves into the card only when the user opened it here, not when a
  // switched-on card reappears with another chat.
  const openedHereRef = useRef(false)
  const [section, setSection] = useState<Section | null>(null)
  const [hostname, setHostname] = useState<string | null>(null)
  const { targets } = useOpenTargets(open)
  const git = useWorkspaceGit(projectPath, {
    enabled: open,
    includeDiffStats: true,
  })

  const repo: RepoState =
    git.isRepo === false
      ? { kind: "none" }
      : git.isRepo === true && git.status
        ? {
            kind: "git",
            status: git.status,
            additions: git.diffStats?.additions ?? 0,
            deletions: git.diffStats?.deletions ?? 0,
          }
        : git.error
          ? { kind: "failed" }
          : { kind: "loading" }

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setSection(null)
    void loadHostname().then((name) => {
      if (!cancelled) setHostname(name)
    })
    return () => {
      cancelled = true
    }
  }, [open, projectPath])

  const toggle = (next: Section) =>
    setSection((current) => (current === next ? null : next))
  // The card stays on after an action; only its open choices fold away.
  const done = () => setSection(null)
  const reload = () => void git.refresh({ force: true })

  return (
    // An on/off switch kept for every chat: once on, the card shows with
    // whichever chat is active until the icon (or Escape inside the card)
    // turns it off. Clicks elsewhere and the card's own actions leave it on.
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <Button
          ref={triggerRef}
          variant="ghost"
          size="icon-xs"
          aria-label="Project"
          aria-haspopup="dialog"
          aria-expanded={open}
          data-state={open ? "open" : "closed"}
          title={open ? "Hide project" : "Show project"}
          onClick={() => {
            openedHereRef.current = !open
            setOpen(!open)
          }}
          className={cn(ICON_BUTTON, "data-[state=open]:text-foreground")}
        >
          <SquareMenuIcon className="size-3.5" strokeWidth={1.75} />
        </Button>
      </PopoverAnchor>
      <PopoverContent
        ref={contentRef}
        align="end"
        sideOffset={6}
        className={cn(MENU_PANEL, "w-[288px] text-[12px]")}
        onOpenAutoFocus={(event) => {
          if (!openedHereRef.current) event.preventDefault()
          openedHereRef.current = false
        }}
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          // Escape in the composer belongs to the composer.
          if (!contentRef.current?.contains(document.activeElement)) {
            event.preventDefault()
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (contentRef.current?.contains(document.activeElement)) {
            triggerRef.current?.focus()
          }
        }}
      >
        <ProjectHeader
          hostname={hostname}
          projectPath={projectPath}
          targets={targets}
          onDone={done}
        />
        <OpenInRow
          projectPath={projectPath}
          targets={targets}
          expanded={section === "open"}
          onToggle={() => toggle("open")}
          onDone={done}
        />
        {/* Scripts run in the Agent mode terminal under the chats. */}
        {agent ? (
          <ScriptsRow
            key={projectPath}
            projectPath={projectPath}
            threadId={threadId}
            expanded={section === "scripts"}
            onToggle={() => toggle("scripts")}
            onDone={done}
          />
        ) : null}
        <div className={MENU_SEPARATOR} />
        {repo.kind === "loading" ? (
          <div className="flex min-h-8 items-center gap-2 px-2 text-muted-foreground">
            <Loader2Icon className="size-3.5 animate-spin motion-reduce:animate-none" />
            Reading git…
          </div>
        ) : repo.kind === "none" || repo.kind === "failed" ? (
          <div className="flex min-h-8 items-center gap-2 px-2 text-muted-foreground">
            <GitBranchIcon className="size-3.5" />
            {repo.kind === "none"
              ? "Not a git repository"
              : "Git status unavailable"}
          </div>
        ) : (
          // The card stays open while the chat changes: drafts and lists of
          // one project must not reach the next.
          <Fragment key={projectPath}>
            <BranchRow
              projectPath={projectPath}
              status={repo.status}
              cachedBranches={git.branches?.branches ?? null}
              expanded={section === "branch"}
              onToggle={() => toggle("branch")}
              onChanged={reload}
            />
            <CommitRow
              projectPath={projectPath}
              status={repo.status}
              expanded={section === "commit"}
              onToggle={() => toggle("commit")}
              onChanged={reload}
            />
            <ChangesRow
              additions={repo.additions}
              deletions={repo.deletions}
              clean={repo.status.is_clean}
              canOpen={agent}
              onOpen={() => {
                usePreferencesStore
                  .getState()
                  .setMultiple({ rightSidebarOpen: true, workspaceTab: "diff" })
              }}
            />
          </Fragment>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** A row with its own action and a chevron that opens its choices below it. */
function SplitRow({
  icon,
  label,
  detail,
  expanded,
  onClick,
  onToggle,
  toggleLabel,
  disabled,
}: {
  icon: ReactNode
  label: ReactNode
  detail?: ReactNode
  expanded: boolean
  onClick: () => void
  onToggle: () => void
  toggleLabel: string
  disabled?: boolean
}) {
  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        className={cn(ROW, "min-w-0 flex-1")}
        onClick={onClick}
        disabled={disabled}
      >
        {icon}
        <span className="min-w-0 truncate">{label}</span>
        {detail}
      </button>
      <button
        type="button"
        aria-label={toggleLabel}
        aria-expanded={expanded}
        onClick={onToggle}
        disabled={disabled}
        className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius)] text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:bg-accent/50 focus-visible:outline-none disabled:opacity-50 disabled:hover:bg-transparent"
      >
        <ChevronDownIcon
          className={cn(
            "size-3.5 transition-transform duration-150 motion-reduce:transition-none",
            expanded && "rotate-180"
          )}
        />
      </button>
    </div>
  )
}

/** The card's title: the folder, the machine it is on and where. */
function ProjectHeader({
  hostname,
  projectPath,
  targets,
  onDone,
}: {
  hostname: string | null
  projectPath: string
  targets: OpenTarget[] | null
  onDone: () => void
}) {
  const fileManager = targets?.find(
    (target) => target.group === "system" && target.available
  )
  return (
    <div className="mb-0.5 flex items-center gap-2 pt-1 pr-0 pb-1.5 pl-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] leading-5 font-medium text-foreground">
          {folderName(projectPath)}
        </p>
        <p
          className="flex min-w-0 items-center gap-1 text-[11px] leading-4 text-muted-foreground"
          title={projectPath}
        >
          <ServerIcon className="size-3 shrink-0" />
          <span className="max-w-[55%] shrink-0 truncate">
            {hostname ?? "This computer"}
          </span>
          <span aria-hidden className="shrink-0 text-muted-foreground/50">
            ·
          </span>
          <span className="min-w-0 truncate font-mono text-[10.5px]">
            {homeRelativePath(projectPath)}
          </span>
        </p>
      </div>
      {fileManager ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={`Show in ${fileManager.label}`}
              onClick={() => {
                void openInEditor(projectPath, fileManager.id).catch(
                  (error: unknown) => toast.error(errorText(error))
                )
                onDone()
              }}
              className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius)] text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:bg-accent/50 focus-visible:outline-none"
            >
              <FolderOpenIcon className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="left">
            Show in {fileManager.label}
          </TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  )
}

function preferredTarget(targets: OpenTarget[]): OpenTarget | null {
  const available = targets.filter((target) => target.available)
  let saved: string | null = null
  try {
    saved = window.localStorage.getItem(OPEN_TARGET_KEY)
  } catch {
    saved = null
  }
  return (
    available.find((target) => target.id === saved) ??
    available.find((target) => target.group === "editor") ??
    available[0] ??
    null
  )
}

function OpenInRow({
  projectPath,
  targets,
  expanded,
  onToggle,
  onDone,
}: {
  projectPath: string
  targets: OpenTarget[] | null
  expanded: boolean
  onToggle: () => void
  onDone: () => void
}) {
  const preferred = targets ? preferredTarget(targets) : null
  const openWith = (target: OpenTarget) => {
    try {
      window.localStorage.setItem(OPEN_TARGET_KEY, target.id)
    } catch {
      // Remembering the choice is a convenience.
    }
    void openInEditor(projectPath, target.id).catch((error: unknown) =>
      toast.error(errorText(error))
    )
    onDone()
  }
  return (
    <>
      <SplitRow
        icon={
          preferred ? (
            <OpenTargetIcon id={preferred.id} className="size-3.5" />
          ) : (
            <Loader2Icon className="animate-spin motion-reduce:animate-none" />
          )
        }
        label={preferred ? `Open in ${preferred.label}` : "Open in…"}
        expanded={expanded}
        disabled={!preferred}
        toggleLabel="Choose where to open"
        onClick={() => preferred && openWith(preferred)}
        onToggle={onToggle}
      />
      {expanded && targets ? (
        <div className="max-h-48 overflow-y-auto">
          {targets
            .filter((target) => target.available)
            .map((target) => (
              <button
                key={target.id}
                type="button"
                className={SUB_ROW}
                onClick={() => openWith(target)}
              >
                <OpenTargetIcon id={target.id} className="size-3.5" />
                <span className="min-w-0 flex-1 truncate">{target.label}</span>
                {target.id === preferred?.id ? (
                  <CheckIcon className="size-3" />
                ) : null}
              </button>
            ))}
        </div>
      ) : null}
    </>
  )
}

function ScriptsRow({
  projectPath,
  threadId,
  expanded,
  onToggle,
  onDone,
}: {
  projectPath: string
  threadId: string | null
  expanded: boolean
  onToggle: () => void
  onDone: () => void
}) {
  const [scripts, setScripts] = useState<ProjectScripts | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!expanded) return
    let cancelled = false
    setError(null)
    readProjectScripts(projectPath).then(
      (result) => !cancelled && setScripts(result),
      (failure: unknown) => !cancelled && setError(errorText(failure))
    )
    return () => {
      cancelled = true
    }
  }, [expanded, projectPath])

  const run = async (name: string) => {
    if (!scripts) return
    const command = scriptRunCommand(scripts.packageManager, name)
    // The terminal module is large; it loads when a script first runs.
    const { createTerminalTab, terminalScopeKey } =
      await import("@/lib/terminal-sessions")
    createTerminalTab(terminalScopeKey(threadId, projectPath), {
      cwd: projectPath,
      initialInput: command,
      focus: true,
    })
    usePreferencesStore.getState().set("terminalOpen", true)
    onDone()
  }

  return (
    <>
      <SplitRow
        icon={<PlayIcon />}
        label="Run project script"
        expanded={expanded}
        toggleLabel="Show project scripts"
        onClick={onToggle}
        onToggle={onToggle}
      />
      {expanded ? (
        error ? (
          <p className="px-2 pb-1 pl-[30px] text-[11px] text-destructive">
            {error}
          </p>
        ) : !scripts ? (
          <p className={NOTE}>Reading package.json…</p>
        ) : scripts.scripts.length === 0 ? (
          <p className={NOTE}>No scripts in package.json.</p>
        ) : (
          <div className="max-h-56 overflow-y-auto">
            {scripts.scripts.map((script) => (
              <button
                key={script.name}
                type="button"
                className={cn(SUB_ROW, "items-start")}
                title={script.command}
                onClick={() => void run(script.name)}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {script.name}
                  </span>
                  <span className="block truncate font-mono text-[10px] text-muted-foreground/70">
                    {script.command}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )
      ) : null}
    </>
  )
}

function BranchRow({
  projectPath,
  status,
  cachedBranches,
  expanded,
  onToggle,
  onChanged,
}: {
  projectPath: string
  status: GitStatus
  cachedBranches: string[] | null
  expanded: boolean
  onToggle: () => void
  onChanged: () => void
}) {
  const branch = status.branch
  const [branches, setBranches] = useState<string[] | null>(
    () => cachedBranches
  )
  const [switching, setSwitching] = useState<string | null>(null)

  useEffect(() => {
    if (cachedBranches) setBranches(cachedBranches)
  }, [cachedBranches])

  useEffect(() => {
    if (!expanded) return
    let cancelled = false
    loadWorkspaceBranches(projectPath).then(
      (result) => {
        if (!cancelled) setBranches(result?.branches ?? [])
      },
      (error: unknown) => {
        if (!cancelled) {
          setBranches([])
          toast.error(errorText(error))
        }
      }
    )
    return () => {
      cancelled = true
    }
  }, [expanded, projectPath])

  const checkout = async (name: string) => {
    if (name === branch) return
    setSwitching(name)
    try {
      await gitCheckoutBranch(projectPath, name)
      toast.success(`Switched to ${name}`)
      onChanged()
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      setSwitching(null)
    }
  }

  return (
    <>
      <SplitRow
        icon={<GitBranchIcon />}
        label={branch || "Detached HEAD"}
        detail={
          status.ahead > 0 || status.behind > 0 ? (
            <span
              className={DETAIL}
              title={`${status.ahead} ahead, ${status.behind} behind ${status.upstream ?? "upstream"}`}
            >
              {status.ahead > 0 ? `\u2191${status.ahead}` : null}
              {status.ahead > 0 && status.behind > 0 ? " " : null}
              {status.behind > 0 ? `\u2193${status.behind}` : null}
            </span>
          ) : null
        }
        expanded={expanded}
        toggleLabel="Switch branch"
        onClick={onToggle}
        onToggle={onToggle}
      />
      {expanded ? (
        <div className="max-h-56 overflow-y-auto">
          {branches === null ? (
            <p className={NOTE}>Reading branches…</p>
          ) : (
            branches.map((name) => (
              <button
                key={name}
                type="button"
                className={SUB_ROW}
                disabled={switching !== null}
                onClick={() => void checkout(name)}
              >
                <span className="min-w-0 flex-1 truncate">{name}</span>
                {switching === name ? (
                  <Loader2Icon className="size-3 animate-spin motion-reduce:animate-none" />
                ) : name === branch ? (
                  <CheckIcon className="size-3" />
                ) : null}
              </button>
            ))
          )}
        </div>
      ) : null}
    </>
  )
}

function CommitRow({
  projectPath,
  status,
  expanded,
  onToggle,
  onChanged,
}: {
  projectPath: string
  status: GitStatus
  expanded: boolean
  onToggle: () => void
  onChanged: () => void
}) {
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState<"commit" | "push" | null>(null)
  const ahead = status.ahead
  // Git counts "ahead" only against an upstream, which a new branch lacks.
  const unpublished =
    !status.upstream &&
    Boolean(status.branch) &&
    status.branch !== "HEAD (no branch)"

  const commit = async () => {
    const text = message.trim()
    if (!text || busy) return
    setBusy("commit")
    try {
      await gitStageAll(projectPath)
      await gitCommit(projectPath, text)
      setMessage("")
      toast.success("Committed all changes")
      onChanged()
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      setBusy(null)
    }
  }

  const push = async () => {
    if (busy) return
    setBusy("push")
    try {
      await gitPush(projectPath, {
        setUpstream: !status.upstream,
        branch: status.branch || undefined,
      })
      toast.success("Pushed")
      onChanged()
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <SplitRow
        icon={<GitCommitVerticalIcon />}
        label="Commit"
        detail={
          ahead > 0 ? <span className={DETAIL}>{ahead} to push</span> : null
        }
        expanded={expanded}
        toggleLabel="Commit options"
        onClick={onToggle}
        onToggle={onToggle}
      />
      {expanded ? (
        <div className="space-y-1.5 px-2 pt-0.5 pb-1.5 pl-[30px]">
          {status.is_clean ? (
            <p className="text-[11px] text-muted-foreground">
              Nothing to commit.
            </p>
          ) : (
            <form
              className="flex items-center gap-1"
              onSubmit={(event) => {
                event.preventDefault()
                void commit()
              }}
            >
              <input
                autoFocus
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                placeholder="Commit message"
                aria-label="Commit message"
                className="h-7 min-w-0 flex-1 rounded-[var(--radius)] border border-border/60 bg-input/30 px-2 text-[11px] outline-none placeholder:text-muted-foreground/60 focus:border-ring"
              />
              <button
                type="submit"
                disabled={!message.trim() || busy !== null}
                className="flex h-7 shrink-0 items-center gap-1 rounded-[var(--radius)] bg-primary px-2 text-[11px] font-medium text-primary-foreground transition-opacity disabled:opacity-50"
              >
                {busy === "commit" ? (
                  <Loader2Icon className="size-3 animate-spin motion-reduce:animate-none" />
                ) : null}
                Commit all
              </button>
            </form>
          )}
          {ahead > 0 || unpublished ? (
            <button
              type="button"
              onClick={() => void push()}
              disabled={busy !== null}
              className="flex h-7 w-full items-center justify-center gap-1 rounded-[var(--radius)] border border-border/60 text-[11px] font-medium transition-colors hover:bg-accent/50 disabled:opacity-50"
            >
              {busy === "push" ? (
                <Loader2Icon className="size-3 animate-spin motion-reduce:animate-none" />
              ) : null}
              {unpublished
                ? "Publish branch"
                : `Push ${ahead} ${ahead === 1 ? "commit" : "commits"}`}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

function ChangesRow({
  additions,
  deletions,
  clean,
  canOpen,
  onOpen,
}: {
  additions: number
  deletions: number
  clean: boolean
  canOpen: boolean
  onOpen: () => void
}) {
  const content = (
    <>
      <FileDiffIcon />
      <span className="shrink-0 font-medium">Changes</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {clean ? "None" : "Uncommitted"}
      </span>
      {!clean ? (
        <span className="shrink-0 font-mono text-[11px] tabular-nums">
          <span className="text-success">
            +{additions.toLocaleString("en-US")}
          </span>{" "}
          <span className="text-destructive">
            −{deletions.toLocaleString("en-US")}
          </span>
        </span>
      ) : null}
    </>
  )
  return canOpen && !clean ? (
    <button
      type="button"
      className={ROW}
      onClick={onOpen}
      title="Open the diff in the right panel"
    >
      {content}
    </button>
  ) : (
    <div className={cn(ROW, "cursor-default hover:bg-transparent")}>
      {content}
    </div>
  )
}
