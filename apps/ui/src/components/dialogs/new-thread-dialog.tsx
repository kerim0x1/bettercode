import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CheckIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  GitBranchIcon,
  GitForkIcon,
  InfoIcon,
  SquarePenIcon,
} from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { ActionHeading } from "./action-heading"
import { useProjectFolderPicker } from "@/hooks/use-project-folder-picker"
import { useChatStore } from "@/lib/chat-store"
import { checkoutKey } from "@/lib/checkout-path"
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
  const seen = new Set<string>()
  return rows
    .map((row) => ({
      name: typeof row?.name === "string" ? row.name : "",
      path: typeof row?.path === "string" ? row.path.trim() : "",
      updatedAt: typeof row?.updatedAt === "string" ? row.updatedAt : "",
    }))
    .filter((row) => row.name && row.path)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .filter(({ path }) => {
      const key = checkoutKey(path)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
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

  const { browse, picking, browser } = useProjectFolderPicker(
    setNewThreadModalPath,
    open,
    shownPath || undefined
  )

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
      <DialogContent data-action-dialog="neutral" data-workspace-dialog="chat">
        <form onSubmit={createChat}>
          <div data-action-body="">
            <ActionHeading icon={SquarePenIcon}>
              <DialogTitle>New chat</DialogTitle>
              <DialogDescription>
                {previewContext.options?.worktreePath
                  ? "This chat will use your current Git worktree."
                  : appMode === "agent"
                    ? "Choose where the agent can read and edit files."
                    : "Choose a project folder for this chat if needed."}
              </DialogDescription>
            </ActionHeading>

            {shownPath ? (
              <div data-chat-workspace="" aria-live="polite">
                <div className="flex items-center gap-2">
                  {affectUI ? (
                    <FileGlyph
                      name={shownPath}
                      folder
                      expanded
                      root
                      size={18}
                    />
                  ) : (
                    <FolderOpenIcon
                      aria-hidden="true"
                      className="size-4 shrink-0"
                    />
                  )}
                  <strong className="text-sm font-medium">
                    {previewContext.projectName}
                  </strong>
                  {isCurrentWorkspace && (
                    <span className="text-xs text-muted-foreground">
                      Current
                    </span>
                  )}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={browse}
                  disabled={picking}
                >
                  Change
                </Button>
                <div className="col-span-full grid gap-2 text-xs">
                  {previewContext.projectPath && (
                    <span className="font-mono select-text">
                      {previewContext.projectPath}
                    </span>
                  )}
                  {previewContext.options?.worktreePath && (
                    <div className="grid gap-1">
                      <span className="flex items-center gap-1.5 font-medium">
                        <GitForkIcon className="size-3.5" aria-hidden="true" />
                        Worktree
                      </span>
                      <span className="font-mono select-text">
                        {previewContext.options.worktreePath}
                      </span>
                    </div>
                  )}
                  {previewContext.options?.branch && (
                    <span className="flex items-center gap-1.5">
                      <GitBranchIcon
                        className="size-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="sr-only">Branch</span>
                      <span className="font-mono select-text">
                        {previewContext.options.branch}
                      </span>
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                className="h-auto justify-start gap-3 border-dashed py-4 text-left whitespace-normal"
                onClick={browse}
                disabled={picking}
              >
                <FolderPlusIcon aria-hidden="true" />
                Choose a project folder
              </Button>
            )}

            {recent.length > 0 && (
              <div role="group" aria-label="Recent projects">
                <p className="mb-1 text-xs font-medium text-muted-foreground">
                  Recent projects
                </p>
                {recent.map((project) => {
                  const selected =
                    checkoutKey(project.path) ===
                    checkoutKey(previewRuntimePath)
                  return (
                    <Button
                      key={project.path}
                      variant="ghost"
                      type="button"
                      aria-pressed={selected}
                      title={project.path}
                      onClick={() => setNewThreadModalPath(project.path)}
                      className="h-auto w-full justify-start gap-2.5 px-2.5 py-2 aria-pressed:bg-accent aria-pressed:text-accent-foreground"
                    >
                      {affectUI ? (
                        <FileGlyph
                          name={project.path}
                          folder
                          expanded={selected}
                          root
                        />
                      ) : (
                        <FolderIcon aria-hidden="true" className="size-4" />
                      )}
                      <span className="grid min-w-0 flex-1 gap-0.5 text-left">
                        <span className="truncate">{project.name}</span>
                        <span className="truncate font-mono text-[11px] font-normal text-muted-foreground">
                          {project.path}
                        </span>
                      </span>
                      {selected && <CheckIcon aria-hidden="true" />}
                    </Button>
                  )
                })}
              </div>
            )}
            {requiresFolder && (
              <p data-action-hint="" className="flex items-start gap-2 text-xs">
                <InfoIcon aria-hidden="true" className="size-4 shrink-0" />
                Agent mode needs a project folder to start a chat.
              </p>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={requiresFolder || picking}>
              <SquarePenIcon aria-hidden="true" className="size-3.5" />
              Create chat
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      {browser}
    </Dialog>
  )
}
