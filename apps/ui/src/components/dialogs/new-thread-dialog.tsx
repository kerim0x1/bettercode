import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CheckIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  InfoIcon,
  SquarePenIcon,
} from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { pickFolder } from "@/services/backend/runtime"
import { useChatStore } from "@/lib/chat-store"
import { usePreferencesStore } from "@/lib/preferences-store"
import { getCachedProjects, loadProjectsCached } from "@/lib/projects-store"
import { affectUI } from "@/lib/ui-preview"
import { FileGlyph } from "@/preview/patch-ui"
import "./workspace-dialogs.css"
import {
  resolveNewThreadContext,
  resolveThreadRuntimePath,
} from "@/lib/thread-context"

/** How many recent projects the dialog offers as one-click picks. */
const RECENT_LIMIT = 5

type RecentProject = { name: string; path: string; updatedAt: string }

function toRecentProjects(
  rows: ReadonlyArray<{ name?: unknown; path?: unknown; updatedAt?: unknown }>
): RecentProject[] {
  return rows
    .map((row) => ({
      name: typeof row?.name === "string" ? row.name : "",
      path: typeof row?.path === "string" ? row.path.trim() : "",
      updatedAt: typeof row?.updatedAt === "string" ? row.updatedAt : "",
    }))
    .filter((row) => row.name && row.path)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** Windows and POSIX paths name the same folder with either slash. */
function samePath(a: string, b: string): boolean {
  const norm = (value: string) =>
    value.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()
  return Boolean(a && b) && norm(a) === norm(b)
}

/**
 * "New Chat" modal — the first-click entry point from the sidebar's
 * "New Agent" button.
 *
 * The folder is one card: the chosen project with its path and a Change
 * button, or, with none yet, a dashed card that opens the folder picker.
 * Below it the most recent projects are one click away. Without a pick the
 * chat keeps the current chat's workspace (marked "Current"), or in other
 * modes the default "BetterC0de" project. Agent mode needs a folder.
 *
 * On confirm (the button or Enter) the chat is created and opened.
 */
export function NewThreadDialog({
  open,
  onOpenChange,
  newThreadModalPath,
  setNewThreadModalPath,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  newThreadModalPath: string
  setNewThreadModalPath: (path: string) => void
}) {
  const appMode = usePreferencesStore((state) => state.appMode)
  const activeThread = useChatStore((state) =>
    state.activeThreadId
      ? state.threads.find((thread) => thread.id === state.activeThreadId)
      : null
  )
  const previewContext = resolveNewThreadContext({
    selectedPath: newThreadModalPath,
    activeThread,
  })
  const previewRuntimePath = resolveThreadRuntimePath({
    projectPath: previewContext.projectPath,
    worktreePath: previewContext.options?.worktreePath,
  })
  const requiresFolder = appMode === "agent" && !previewRuntimePath
  const shownPath = previewContext.projectPath ?? previewRuntimePath ?? ""
  const isCurrentWorkspace = !newThreadModalPath && Boolean(shownPath)

  // The backend's project list, newest first; the cache shows at once and
  // the fresh read replaces it.
  const [projects, setProjects] = useState<RecentProject[]>(() =>
    toRecentProjects(getCachedProjects())
  )
  useEffect(() => {
    if (!open) return
    let cancelled = false
    void loadProjectsCached()
      .then((rows) => {
        if (!cancelled) setProjects(toRecentProjects(rows))
      })
      .catch(() => {
        /* backend down — the cached list stays */
      })
    return () => {
      cancelled = true
    }
  }, [open])
  const recent = useMemo(() => projects.slice(0, RECENT_LIMIT), [projects])

  const browse = async () => {
    const folder = await pickFolder()
    if (folder) setNewThreadModalPath(folder)
  }

  const createChat = (event?: FormEvent) => {
    event?.preventDefault()
    const store = useChatStore.getState()
    const latestActiveThread = store.activeThreadId
      ? store.threads.find((thread) => thread.id === store.activeThreadId)
      : null
    const context = resolveNewThreadContext({
      selectedPath: newThreadModalPath,
      activeThread: latestActiveThread,
    })
    const runtimePath = resolveThreadRuntimePath({
      projectPath: context.projectPath,
      worktreePath: context.options?.worktreePath,
    })
    if (usePreferencesStore.getState().appMode === "agent" && !runtimePath) {
      return
    }
    const newId = store.createThread(
      "New Chat",
      context.projectName,
      context.projectPath,
      context.options
    )
    window.dispatchEvent(
      new CustomEvent("betterc0de:open-thread", {
        detail: { threadId: newId, label: "New Chat" },
      })
    )
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-workspace-dialog="chat"
        className="gap-0 overflow-hidden p-0 sm:max-w-[480px]"
      >
        <form onSubmit={createChat}>
          {/* Header — the voice setup's shape: tile, title, one line. */}
          <div className="flex items-start gap-3 px-6 pt-6 pr-14 pb-5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <SquarePenIcon className="size-[18px]" strokeWidth={2} />
            </span>
            <div className="min-w-0 pt-0.5">
              <DialogTitle className="text-base">New Chat</DialogTitle>
              <DialogDescription className="mt-0.5 text-[12.5px] leading-relaxed">
                {appMode === "agent"
                  ? "Pick the folder the agent works in."
                  : "Optionally pick a project folder for this chat."}
              </DialogDescription>
            </div>
          </div>

          <div data-chat-folders="" className="space-y-4 px-6 pb-5">
            {/* The folder: what is chosen, or a card that chooses one. */}
            {shownPath ? (
              <div className="flex items-center gap-3 rounded-2xl border border-border/60 bg-background/60 p-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.06] text-foreground/80">
                  {affectUI ? (
                    <FileGlyph
                      name={shownPath}
                      folder
                      expanded
                      root
                      size={20}
                    />
                  ) : (
                    <FolderOpenIcon className="size-4" strokeWidth={1.75} />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[13px] font-medium text-foreground">
                      {previewContext.projectName}
                    </span>
                    {isCurrentWorkspace && (
                      <span className="shrink-0 rounded-full bg-foreground/[0.07] px-1.5 text-[10px] leading-4 font-medium text-muted-foreground">
                        Current
                      </span>
                    )}
                  </span>
                  <span
                    className="mt-0.5 block truncate font-mono text-[11px] text-muted-foreground/70"
                    title={shownPath}
                  >
                    {shownPath}
                  </span>
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-8 shrink-0 rounded-lg px-3 text-xs"
                  onClick={() => void browse()}
                >
                  Change
                </Button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void browse()}
                className="group flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-dashed border-border/80 p-3 text-left transition-colors duration-150 outline-none hover:border-foreground/25 hover:bg-foreground/[0.03] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 motion-reduce:transition-none"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.06] text-muted-foreground transition-colors group-hover:text-foreground motion-reduce:transition-none">
                  <FolderPlusIcon className="size-4" strokeWidth={1.75} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-foreground">
                    Choose a project folder
                  </span>
                  <span className="mt-0.5 block text-[11.5px] text-muted-foreground">
                    The agent reads and edits files there.
                  </span>
                </span>
                <span className="shrink-0 rounded-lg bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground">
                  Browse
                </span>
              </button>
            )}

            {recent.length > 0 && (
              <div>
                <p className="mb-1.5 px-1 text-[12px] text-muted-foreground">
                  Recent projects
                </p>
                <div className="space-y-0.5">
                  {recent.map((project) => {
                    const selected = samePath(project.path, shownPath)
                    return (
                      <button
                        key={project.path}
                        type="button"
                        aria-pressed={selected}
                        title={project.path}
                        onClick={() => setNewThreadModalPath(project.path)}
                        className={cn(
                          "flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors duration-100 outline-none hover:bg-foreground/[0.05] focus-visible:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring/40 motion-reduce:transition-none",
                          selected && "bg-foreground/[0.05]"
                        )}
                      >
                        {affectUI ? (
                          <FileGlyph
                            name={project.path}
                            folder
                            expanded={selected}
                            root
                          />
                        ) : (
                          <FolderIcon
                            className={cn(
                              "size-3.5 shrink-0",
                              selected
                                ? "text-foreground"
                                : "text-muted-foreground"
                            )}
                            strokeWidth={1.75}
                          />
                        )}
                        <span className="max-w-[45%] shrink-0 truncate text-[13px] text-foreground/90">
                          {project.name}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground/60">
                          {project.path}
                        </span>
                        {selected && (
                          <CheckIcon
                            className="size-3.5 shrink-0 text-primary"
                            strokeWidth={2.25}
                          />
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {requiresFolder && (
              <p className="flex items-center gap-1.5 px-1 text-[11.5px] text-warning">
                <InfoIcon className="size-3.5 shrink-0" strokeWidth={2} />
                Agent mode needs a project folder to start a chat.
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border/40 bg-foreground/[0.02] px-6 py-4">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-9 rounded-lg px-3.5 text-[13px]"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-9 gap-2 rounded-lg px-4 text-[13px]"
              disabled={requiresFolder}
            >
              <SquarePenIcon className="size-3.5" />
              Create Chat
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
