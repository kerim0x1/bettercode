import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactElement,
} from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  CloudOffIcon,
  FolderIcon,
  GitBranchIcon,
  GitBranchPlusIcon,
  MonitorIcon,
  PlusIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { useDemoChat } from "@/preview/demo"
import { affectUI } from "@/lib/ui-preview"
import { FileGlyph } from "@/preview/patch-ui"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command"
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useConfirm } from "@/components/dialogs/confirm-provider"
import { usePrompt } from "@/components/dialogs/prompt-provider"
import {
  useChatStore,
  useThreadMetaById,
  type ChatThread,
} from "@/lib/chat-store"

const EMPTY_THREADS: ChatThread[] = []
import {
  resolveNewThreadContext,
  resolveThreadRuntimePath,
} from "@/lib/thread-context"
import {
  createThreadWorktree,
  removeThreadWorktree,
} from "@/services/backend/coreApi"
import { gitCheckoutBranch } from "@/services/backend/gitApi"
import {
  loadWorkspaceBranches,
  useWorkspaceGit,
} from "@/lib/workspace-git-store"
import { getCachedProjects, loadProjectsCached } from "@/lib/projects-store"
import { checkoutKey } from "@/lib/checkout-path"
import { useProjectFolderPicker } from "@/hooks/use-project-folder-picker"
import {
  MENU_BUTTON,
  MENU_HEADING,
  MENU_INPUT,
  MENU_ITEM,
  MENU_ITEM_HINT,
  MENU_LIST,
  MENU_NOTE,
  MENU_PANEL,
  MENU_SEPARATOR,
  MENU_WIDTH_MD,
  MENU_WIDTH_SM,
} from "@/components/ui/menu-chrome"

/**
 * The strip above the composer: which project, where it runs, which branch.
 *
 * Each chip opens a picker rather than just reporting state — these are the
 * three things you change most often before sending, and they used to require
 * leaving the composer entirely.
 */

/** Backend failures arrive as Error or as a bare string; both need showing. */
function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err ?? "")
  return message.trim() || "The backend gave no reason."
}

/**
 * Shared trigger look, so the three chips stay one row of equal weight.
 *
 * It MUST spread the rest of its props onto the button. `PopoverTrigger
 * asChild` clones this element to attach the open handler, the ref and the
 * aria wiring — a component that only reads its own named props silently
 * drops all of that, and the chip renders perfectly while doing nothing at
 * all when clicked.
 */
function ChipButton({
  icon: Icon,
  label,
  className,
  ...props
}: ComponentProps<"button"> & {
  icon: typeof FolderIcon
  label: string
}) {
  return (
    <button
      type="button"
      className={cn(
        "flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1 py-0.5 transition-colors hover:bg-foreground/[0.06] hover:text-foreground/90",
        className
      )}
      {...props}
    >
      {affectUI && Icon === FolderIcon ? (
        <FileGlyph name={props.title ?? label} root size={16} />
      ) : (
        <Icon className="size-3.5 shrink-0" strokeWidth={1.75} />
      )}
      <span className="truncate">{label}</span>
    </button>
  )
}

type ProjectTrigger =
  | ReactElement
  | ((openProjects: () => void) => ReactElement)

/** Simple uses the same project list without starting the strip's Git probe. */
export function ComposerProjectPicker({
  startNew = false,
  threadId,
  activatePane,
  children,
}: {
  children?: ProjectTrigger
  startNew?: boolean
  threadId?: string | null
  activatePane?: () => void
}) {
  const thread = useThreadMetaById(threadId)
  const demo = useDemoChat(threadId)
  const projectName = thread?.projectName || (demo ? "Pulse" : "Project")
  const projectPath = thread?.projectPath?.trim() || null
  if (typeof children === "function") {
    return (
      <ProjectChip
        threadId={threadId}
        startNew={startNew}
        activatePane={activatePane}
        projectName={projectName}
        projectPath={projectPath}
      >
        {children}
      </ProjectChip>
    )
  }
  return (
    <div data-project-picker="" className="flex items-center gap-1">
      <span aria-hidden className="h-4 w-px bg-border" />
      <ProjectChip
        threadId={threadId}
        startNew={startNew}
        activatePane={activatePane}
        projectName={projectName}
        projectPath={projectPath}
      >
        {children ?? (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            title={projectPath ?? "Choose project"}
            aria-label={
              projectPath ? `Project: ${projectName}` : "Choose project"
            }
            className="gap-1.5 rounded-lg px-2 text-[13px] text-muted-foreground @max-[640px]:px-1.5"
          >
            {affectUI && projectPath ? (
              <FileGlyph name={projectPath} root size={18} />
            ) : projectPath || affectUI ? (
              <svg
                aria-hidden
                className="size-5 rounded-[4px]"
                viewBox="0 0 16 16"
              >
                {/* Small landscape illustration for a project with a folder. */}
                <path fill="#66c9ff" d="M0 0h16v16H0z" />
                <path
                  fill="#d4f5ff"
                  d="M0 4h2V3h3v1h2v1H0zm10-1h2V2h2v1h2v1h-6z"
                />
                <path fill="#69bf57" d="m0 7 3-1 6 3 7-4v11H0z" />
                <path fill="#b9ee71" d="m0 8 7 2 9-2v8H0z" />
                <path fill="#9ae2f7" d="m6 9 6 2-4 2 5 3H6l-2-3 5-2z" />
              </svg>
            ) : (
              <FolderIcon className="size-4" />
            )}
            <span className="max-w-28 truncate @max-[640px]:hidden">
              {projectName}
            </span>
            <ChevronDownIcon className="size-3.5 opacity-60 @max-[640px]:hidden" />
          </Button>
        )}
      </ProjectChip>
    </div>
  )
}

// The Add menu and the link below a new chat belong to the same pane. A
// folder choice creates a new thread, but the unsent draft is still its own.
export const NewChatProjectContext = createContext<{
  target: string | null
  assign: (id: string) => void
} | null>(null)

function ProjectChip({
  threadId,
  startNew,
  activatePane,
  projectName,
  projectPath,
  children,
}: {
  activatePane?: () => void
  projectName: string
  projectPath: string | null
  threadId?: string | null
  startNew?: boolean
  children?: ProjectTrigger
}) {
  const [open, setOpen] = useState(false)
  const projectDraft = useContext(NewChatProjectContext)
  const anchor = useRef<HTMLDivElement>(null)
  const [known, setKnown] = useState<Array<{ name: string; path: string }>>(
    () =>
      getCachedProjects()
        .map((row) => ({
          name: typeof row?.name === "string" ? row.name : "",
          path: typeof row?.path === "string" ? row.path.trim() : "",
        }))
        .filter((row) => row.path && row.name)
  )
  // Subscribe to the full threads array only while the project popover is open.
  const threads = useChatStore((s) => (open ? s.threads : EMPTY_THREADS))
  const setActiveThread = useChatStore((s) => s.setActiveThread)

  /**
   * The authoritative list lives in the backend's project projection — every
   * folder that was ever opened. Deriving it from the loaded threads instead
   * (the first version of this menu) silently hid any project whose threads
   * were not in the current page.
   */
  useEffect(() => {
    if (!open) return
    let cancelled = false
    void (async () => {
      try {
        const rows = (await loadProjectsCached()) as Array<{
          name?: unknown
          path?: unknown
        }>
        if (cancelled) return
        setKnown(
          rows
            .map((row) => ({
              name: typeof row?.name === "string" ? row.name : "",
              path: typeof row?.path === "string" ? row.path.trim() : "",
            }))
            .filter((row) => row.path && row.name)
        )
      } catch {
        /* backend down — the thread-derived fallback below still applies */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open])

  /**
   * One entry per project. Threads contribute the "take me back to what I was
   * doing there" target and cover anything the projection has not caught up
   * with yet; a project with no thread simply opens a fresh one.
   */
  const projects = useMemo(() => {
    const byPath = new Map<
      string,
      { path: string; name: string; threadId?: string; updatedAt: string }
    >()
    for (const project of known) {
      const key = checkoutKey(project.path)
      if (!byPath.has(key)) byPath.set(key, { ...project, updatedAt: "" })
    }
    for (const thread of threads) {
      const path = thread.projectPath?.trim()
      if (!path || !thread.projectName) continue
      const key = checkoutKey(path)
      const existing = byPath.get(key)
      if (!existing?.threadId || thread.updatedAt > existing.updatedAt) {
        byPath.set(key, {
          path,
          name: thread.projectName,
          threadId: thread.id,
          updatedAt: thread.updatedAt,
        })
      }
    }
    return [...byPath.values()].sort((a, b) => {
      // Most recently worked in first; projects with no thread trail behind
      // in name order rather than jumping to the top on an empty timestamp.
      if (a.updatedAt && b.updatedAt)
        return b.updatedAt.localeCompare(a.updatedAt)
      if (a.updatedAt) return -1
      if (b.updatedAt) return 1
      return a.name.localeCompare(b.name)
    })
  }, [known, threads])

  const openThread = useCallback(
    (threadId: string, label?: string) => {
      activatePane?.()
      setActiveThread(threadId)
      window.dispatchEvent(
        new CustomEvent("betterc0de:open-thread", {
          detail: { threadId, label },
        })
      )
      setOpen(false)
    },
    [setActiveThread, activatePane]
  )

  const startThread = useCallback(
    (name: string, path: string) => {
      activatePane?.()
      const id = useChatStore.getState().createThread("New Task", name, path)
      if (startNew) projectDraft?.assign(id)
      openThread(id, "New Task")
    },
    [openThread, activatePane, projectDraft, startNew]
  )

  const { browse, picking, browser } = useProjectFolderPicker(
    (folder) => {
      const { projectName } = resolveNewThreadContext({ selectedPath: folder })
      startThread(projectName, folder)
    },
    threadId,
    projectPath ?? undefined
  )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {typeof children === "function" ? (
        <PopoverAnchor asChild ref={anchor}>
          {children(() => setOpen(true))}
        </PopoverAnchor>
      ) : (
        <PopoverTrigger asChild>
          {children ?? (
            <ChipButton
              icon={FolderIcon}
              label={projectName}
              title={projectPath ?? projectName}
            />
          )}
        </PopoverTrigger>
      )}
      <PopoverContent
        align={
          typeof children === "function" ? "start" : children ? "end" : "start"
        }
        side={children ? "top" : "bottom"}
        className={cn(
          MENU_WIDTH_MD,
          MENU_PANEL,
          affectUI && "w-[min(22rem,calc(100vw-1.5rem))]"
        )}
        onEscapeKeyDown={() => anchor.current?.querySelector("button")?.focus()}
      >
        <Command>
          <CommandInput className={MENU_INPUT} placeholder="Search projects" />
          <CommandList className={MENU_LIST}>
            <CommandEmpty className="px-2 py-2 text-[11px] text-muted-foreground">
              No projects yet.
            </CommandEmpty>
            <CommandGroup>
              {projects.map((project) => {
                const current =
                  checkoutKey(project.path) === checkoutKey(projectPath)
                return (
                  <CommandItem
                    className={MENU_ITEM}
                    key={project.path}
                    value={`${project.name} ${project.path}`}
                    aria-current={current ? "true" : undefined}
                    title={project.path}
                    onSelect={() =>
                      project.threadId && !startNew
                        ? openThread(project.threadId, project.name)
                        : // Known folder with nothing in it yet — open a fresh
                          // task there rather than doing nothing.
                          startThread(project.name, project.path)
                    }
                  >
                    {affectUI ? (
                      <FileGlyph name={project.path} root expanded={current} />
                    ) : (
                      <FolderIcon className="size-3.5" strokeWidth={1.75} />
                    )}
                    <span className="min-w-0 flex-1 truncate">
                      {project.name}
                      {affectUI && (
                        <span className={MENU_ITEM_HINT}>
                          <bdi>{project.path}</bdi>
                        </span>
                      )}
                    </span>
                    {current && <CheckIcon className="size-3.5 text-primary" />}
                  </CommandItem>
                )
              })}
            </CommandGroup>
            <CommandSeparator className={MENU_SEPARATOR} />
            <CommandGroup>
              <CommandItem
                className={MENU_ITEM}
                value="new project open folder"
                disabled={picking}
                onSelect={() => {
                  setOpen(false)
                  browse()
                }}
              >
                <PlusIcon className="size-3.5" strokeWidth={1.75} />
                <span className="flex-1">New project…</span>
              </CommandItem>
              <CommandItem
                className={MENU_ITEM}
                value="start task without project scratch"
                onSelect={() => {
                  // No folder: the backend gives the thread a scratch
                  // workspace so the agent still has a real cwd.
                  startThread("", "")
                }}
              >
                <XIcon className="size-3.5" strokeWidth={1.75} />
                <span className="flex-1">Without a project</span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
      {browser}
    </Popover>
  )
}

function EnvironmentChip({
  threadId,
  isWorktree,
  repoPath,
  branch,
}: {
  threadId: string
  isWorktree: boolean
  repoPath: string | null
  branch: string | null
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const confirm = useConfirm()

  const label = isWorktree ? "Worktree" : "Local"

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ChipButton icon={MonitorIcon} label={label} title="Where this runs" />
      </PopoverTrigger>
      <PopoverContent align="start" className={cn(MENU_WIDTH_SM, MENU_PANEL)}>
        <div className={MENU_HEADING}>Run in</div>
        <button
          type="button"
          disabled={busy}
          className={cn(MENU_BUTTON, "items-start")}
          onClick={() => {
            if (!isWorktree) return setOpen(false)
            void (async () => {
              const ok = await confirm({
                title: "Move back to the repository?",
                description:
                  "The worktree folder is removed. Its branch is kept, so committed work stays.",
                confirmLabel: "Remove worktree",
                destructive: true,
              })
              if (!ok) return
              setBusy(true)
              try {
                await removeThreadWorktree(threadId)
                setOpen(false)
              } catch (err) {
                toast.error("Could not remove the worktree", {
                  description: errorText(err),
                })
              } finally {
                setBusy(false)
              }
            })()
          }}
        >
          <MonitorIcon className="mt-px size-3.5" strokeWidth={1.75} />
          <span className="min-w-0 flex-1">
            <span className="block">Local</span>
            <span className={MENU_ITEM_HINT}>In the project folder</span>
          </span>
          {!isWorktree && <CheckIcon className="mt-px size-3.5 text-primary" />}
        </button>
        <button
          type="button"
          disabled={busy || !repoPath}
          title={repoPath ? undefined : "Needs a project folder"}
          className={cn(MENU_BUTTON, "items-start")}
          onClick={() => {
            if (!repoPath) return
            void (async () => {
              setBusy(true)
              try {
                await createThreadWorktree(threadId, {
                  baseRepoPath: repoPath,
                  ...(branch ? { baseBranch: branch } : {}),
                })
                setOpen(false)
              } catch (err) {
                toast.error("Could not create the worktree", {
                  description: errorText(err),
                })
              } finally {
                setBusy(false)
              }
            })()
          }}
        >
          <GitBranchPlusIcon className="mt-px size-3.5" strokeWidth={1.75} />
          <span className="min-w-0 flex-1">
            <span className="block">New worktree</span>
            <span className={MENU_ITEM_HINT}>Own copy on a new branch</span>
          </span>
          {isWorktree && <CheckIcon className="mt-px size-3.5 text-primary" />}
        </button>
        {/* Named rather than hidden: BetterC0de runs on the user's own
            machine by design, so "no cloud" is a property worth stating
            instead of an empty row where a cloud option would sit. */}
        <p className={MENU_NOTE}>
          <CloudOffIcon strokeWidth={1.75} />
          <span>Runs on this machine only</span>
        </p>
      </PopoverContent>
    </Popover>
  )
}

function BranchChip({
  branch,
  repoPath,
  projectName,
  uncommitted,
  cachedBranches,
  onChanged,
}: {
  branch: string
  repoPath: string
  projectName: string
  uncommitted: number
  cachedBranches: string[] | null
  onChanged: () => void
}) {
  const [open, setOpen] = useState(false)
  const [branches, setBranches] = useState<string[]>(() => cachedBranches ?? [])
  // Optimistic override right after checkout; always stays in sync when the
  // checked-out branch prop or workspace changes.
  const [optimisticCurrent, setOptimisticCurrent] = useState<{
    repoPath: string
    branch: string
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const prompt = usePrompt()

  useEffect(() => {
    if (cachedBranches) setBranches(cachedBranches)
  }, [cachedBranches])

  useEffect(() => {
    setOptimisticCurrent(null)
  }, [branch, repoPath])

  const current =
    optimisticCurrent?.repoPath === repoPath ? optimisticCurrent.branch : branch

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void (async () => {
      try {
        const result = await loadWorkspaceBranches(repoPath)
        if (cancelled || !result) return
        setBranches(result.branches ?? [])
      } catch {
        /* not a repo, or the backend is down — the list just stays empty */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, repoPath])

  const checkout = useCallback(
    (name: string, create: boolean) => {
      void (async () => {
        setBusy(true)
        try {
          await gitCheckoutBranch(repoPath, name, create)
          setOptimisticCurrent({ repoPath, branch: name })
          setOpen(false)
          // Tell the shared store to re-read git right away so all surfaces update.
          onChanged()
        } catch (err) {
          // Checkout fails routinely — uncommitted changes block it. Silence
          // made it look like the click was ignored.
          toast.error(
            create ? "Could not create branch" : "Could not switch branch",
            { description: errorText(err) }
          )
        } finally {
          setBusy(false)
        }
      })()
    },
    [repoPath, onChanged]
  )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ChipButton icon={GitBranchIcon} label={current} title="Branch" />
      </PopoverTrigger>
      <PopoverContent align="start" className={cn(MENU_WIDTH_MD, MENU_PANEL)}>
        <Command>
          <CommandInput
            className={MENU_INPUT}
            placeholder={`Search branches in ${projectName}`}
          />
          <CommandList className={MENU_LIST}>
            <CommandEmpty className="px-2 py-2 text-[11px] text-muted-foreground">
              No branches found.
            </CommandEmpty>
            <CommandGroup heading="Branches">
              {branches.map((name) => (
                <CommandItem
                  className={cn(MENU_ITEM, "items-start")}
                  key={name}
                  value={name}
                  disabled={busy}
                  onSelect={() => checkout(name, false)}
                >
                  <GitBranchIcon
                    className="mt-px size-3.5"
                    strokeWidth={1.75}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{name}</span>
                    {/* Only for the checked-out branch: it is the one whose
                        dirty state git can report without a checkout, and the
                        one whose answer changes whether a switch will even
                        succeed. */}
                    {name === current && uncommitted > 0 && (
                      <span className={MENU_ITEM_HINT}>
                        Uncommitted: {uncommitted}{" "}
                        {uncommitted === 1 ? "file" : "files"}
                      </span>
                    )}
                  </span>
                  {name === current && (
                    <CheckIcon className="mt-px size-3.5 text-primary" />
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator className={MENU_SEPARATOR} />
            <CommandGroup>
              <CommandItem
                className={MENU_ITEM}
                value="create and checkout new branch"
                disabled={busy}
                onSelect={() => {
                  void (async () => {
                    const name = await prompt({
                      title: "New branch",
                      description: `Created from ${branch} and checked out.`,
                      placeholder: "feature/my-change",
                      confirmLabel: "Create",
                    })
                    if (name?.trim()) checkout(name.trim(), true)
                  })()
                }}
              >
                <PlusIcon className="size-3.5" strokeWidth={1.75} />
                <span className="flex-1">New branch…</span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export function ComposerContextChips({
  threadId,
  activatePane,
}: {
  threadId: string | null
  activatePane?: () => void
}) {
  const thread = useThreadMetaById(threadId)
  const runtimePath = thread ? resolveThreadRuntimePath(thread) : null
  const threadBranch = thread?.branch ?? null
  const {
    isRepo,
    status: gitStatus,
    branches: gitBranches,
    refresh: refreshWorkspaceGit,
  } = useWorkspaceGit(runtimePath)

  const refresh = useCallback(() => {
    void refreshWorkspaceGit({ force: true })
  }, [refreshWorkspaceGit])

  if (!thread?.projectName) return null
  // Live git status outranks `thread.branch`, which only seeds the label before git answers.
  const liveBranch =
    isRepo === true && gitStatus?.branch ? gitStatus.branch : null
  const branch = liveBranch ?? threadBranch
  const uncommitted =
    isRepo === true && gitStatus
      ? gitStatus.staged.length +
        gitStatus.modified.length +
        gitStatus.untracked.length
      : 0

  return (
    // Sits inside the composer's outer card (see chat-composer.tsx), so the
    // width and centring come from there. The inset puts the folder icon just
    // right of the "+" button in the recessed input below it.
    <div className="flex w-full items-center gap-4 px-4 pt-1.5 pb-2.5 text-[11.5px] text-muted-foreground/70">
      <ProjectChip
        threadId={threadId}
        activatePane={activatePane}
        projectName={thread.projectName}
        projectPath={thread.projectPath?.trim() || null}
      />
      <EnvironmentChip
        threadId={thread.id}
        isWorktree={Boolean(thread.worktreePath)}
        repoPath={thread.projectPath?.trim() || null}
        branch={branch}
      />
      {branch && runtimePath && (
        <BranchChip
          branch={branch}
          repoPath={runtimePath}
          projectName={thread.projectName}
          uncommitted={uncommitted}
          cachedBranches={gitBranches?.branches ?? null}
          onChanged={refresh}
        />
      )}
    </div>
  )
}
