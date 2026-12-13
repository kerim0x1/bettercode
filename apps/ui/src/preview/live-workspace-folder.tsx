import { useId, useMemo, useState } from "react"
import { ArrowUpRight, ChevronRight, GitBranch } from "lucide-react"
import type { ChatThread, OrchestratorSession } from "@betterc0de/schema"
import { ProviderIcon } from "@/components/provider-icon"
import { Button } from "@/components/ui/button"
import { checkoutKey } from "@/lib/checkout-path"
import type { UiProvider } from "@/lib/provider-types"
import { useWorkspaceGit } from "@/lib/workspace-git-store"
import { CompactContext, WorkspaceDetails } from "./compact-info"
import { chatFolderPath } from "./live-chat-folders"
import {
  openFleetThread,
  useLiveChatBranches,
  type LiveChat,
} from "./live-fleet-data"
import { FleetTime } from "./live-fleet-row"
import { closeLivePage } from "./live-navigation"

function FolderChat({
  chat,
  providers,
  currentBranch,
}: {
  chat: LiveChat
  providers: UiProvider[]
  currentBranch?: string
}) {
  const branch = chat.thread?.branch?.trim() || currentBranch
  return (
    <button
      type="button"
      className="folder-chat"
      title={chat.name}
      onClick={() => openFleetThread(chat, providers, closeLivePage)}
    >
      <ProviderIcon provider={chat.icon} className="size-4" />
      <strong className="truncate">{chat.name}</strong>
      <span className="folder-chat-state">
        <span data-chat-ping={chat.signal} aria-hidden="true" />
        {chat.status}
      </span>
      <span className="folder-chat-meta">
        <span className="truncate" title={chat.model}>
          {chat.model}
        </span>
        {branch && (
          <span
            title={
              (chat.thread?.branch?.trim() ? "Branch " : "Current branch ") +
              branch
            }
          >
            <GitBranch aria-hidden="true" />
            <span className="truncate">{branch}</span>
          </span>
        )}
        <FleetTime chat={chat} />
      </span>
      {chat.usage && <CompactContext usage={chat.usage} />}
    </button>
  )
}

// Use the same activity, visibility and provider data as the Agents page.
// The active chat and its delegated tasks already have lanes immediately above.
export function WorkspaceFolder({
  cwd,
  thread,
  session,
  providers,
  showFiles,
}: {
  cwd: string
  thread: ChatThread
  session: OrchestratorSession | null
  providers: UiProvider[]
  showFiles: () => void
}) {
  const [limit, setLimit] = useState(3)
  const [open, setOpen] = useState(true)
  const id = useId()
  const branches = useLiveChatBranches(providers)
  const folderKey = checkoutKey(cwd)
  const related = useMemo(() => {
    const visible = new Set([thread.id])
    if (session?.threadId === thread.id) {
      for (const job of session.jobs) visible.add(job.threadId)
    } else if (session) visible.add(session.threadId)
    return branches
      .flatMap((lead) => [lead, ...lead.children])
      .filter(
        (chat) =>
          !visible.has(chat.id) &&
          checkoutKey(chatFolderPath(chat)) === folderKey
      )
  }, [branches, folderKey, session, thread.id])
  // Subscribe only to the focused checkout, shared with the Changes panel.
  const git = useWorkspaceGit(cwd)
  const name = git.isRepo && !git.error ? git.status?.branch?.trim() : undefined
  const currentBranch = name && name !== "HEAD" ? name : undefined
  return (
    <section className="workspace-folder" aria-label="Working folder">
      <div className="desk-heading">
        <h3>Working folder</h3>
        <Button size="xs" variant="ghost" onClick={showFiles}>
          Files <ArrowUpRight />
        </Button>
      </div>
      <div className="compact-details">
        <WorkspaceDetails
          projectPath={thread.projectPath}
          projectName={thread.projectName}
          worktreePath={thread.worktreePath}
          branch={thread.branch?.trim() || currentBranch}
          currentBranch={!thread.branch?.trim()}
          copyable
        />
      </div>
      {!!related.length && (
        <>
          <button
            className="folder-chats-toggle"
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen((value) => !value)}
          >
            <ChevronRight aria-hidden="true" />
            Also in this folder <small>{related.length}</small>
          </button>
          <div id={id} hidden={!open}>
            {related.slice(0, limit).map((chat) => (
              <FolderChat
                key={chat.id}
                chat={chat}
                providers={providers}
                currentBranch={currentBranch}
              />
            ))}
            {related.length > limit && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setLimit((n) => n + 6)}
              >
                Show {Math.min(related.length - limit, 6)} more{" "}
                {related.length - limit === 1 ? "chat" : "chats"}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
