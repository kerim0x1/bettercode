/**
 * Codex-style overview card — default view of the right workspace panel.
 *
 *   Environment
 *     Changes            +925 -675   → Review tab
 *     Local / Worktree            ⌄
 *     <branch>                    ⌄  → Git tab
 *     Commit or push                 → Git tab
 *   Sources
 *     <attachments / touched files>
 *     Show all                       → Review tab
 *
 * Read-only glance surface: every row routes into the tab that owns the
 * real workflow. Git state polls at 8s (visibility-gated) like the other
 * workspace surfaces.
 */

import { useMemo, useState } from "react"
import type { ChatMessageAttachment, MessageDiff } from "@betterc0de/schema"
import { FileChangeItem } from "@/components/ai-elements/file-changes-bar"
import { MessageAttachments } from "@/components/chat/message-attachments"
import { Button } from "@/components/ui/button"
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  DiffIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GlobeIcon,
  MonitorIcon,
  PlusIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useChatStore } from "@/lib/chat-store"
import { attachmentDataOmitted } from "@/lib/chat/message-payloads"
import { useWorkspaceGit } from "@/lib/workspace-git-store"
import type { WorkspaceTab } from "@/lib/preferences-store"

interface RepoGlance {
  branch: string | null
  upstream: string | null
  additions: number
  deletions: number
}

function SectionHeader({
  label,
  onAdd,
  addLabel,
}: {
  label: string
  onAdd?: () => void
  addLabel?: string
}) {
  return (
    <div className="flex h-6 items-center justify-between px-2">
      <span className="text-[11px] text-muted-foreground/60">{label}</span>
      {onAdd && (
        <button
          type="button"
          aria-label={addLabel}
          onClick={onAdd}
          className="cursor-pointer text-muted-foreground/40 transition-colors hover:text-foreground"
        >
          <PlusIcon className="size-3.5" strokeWidth={2} />
        </button>
      )}
    </div>
  )
}

function OverviewRow({
  icon,
  label,
  right,
  onClick,
  labelClassName,
}: {
  icon: React.ReactNode
  label: React.ReactNode
  right?: React.ReactNode
  onClick?: () => void
  labelClassName?: string
}) {
  const content = (
    <>
      {icon}
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-left text-[12.5px] text-foreground/90",
          labelClassName
        )}
      >
        {label}
      </span>
      {right}
    </>
  )
  if (!onClick) {
    return (
      <div className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2">
        {content}
      </div>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 transition-colors duration-75 hover:bg-foreground/[0.06]"
    >
      {content}
    </button>
  )
}

const iconClass = "size-4 shrink-0 text-muted-foreground"

export function WorkspaceOverviewCard({
  projectPath,
  threadId,
  isWorktree,
  active = true,
  setWorkspaceTab,
}: {
  projectPath: string
  threadId: string | null
  isWorktree: boolean
  active?: boolean
  setWorkspaceTab: (tab: WorkspaceTab) => void
}) {
  const { isRepo, status, diffStats } = useWorkspaceGit(projectPath, {
    enabled: active,
    includeDiffStats: true,
  })
  const repo: RepoGlance | null = useMemo(() => {
    if (isRepo !== true || !status) return null
    return {
      branch: status.branch ?? null,
      upstream: status.upstream ?? null,
      additions: diffStats?.additions ?? 0,
      deletions: diffStats?.deletions ?? 0,
    }
  }, [isRepo, status, diffStats])

  const hasChanges = !!repo && repo.additions + repo.deletions > 0

  return (
    <div className="p-3">
      {/* Flush with the panel it lives in: same `bg-sidebar` fill as the
          surrounding panel (no lighter card tier) and a hairline
          `sidebar-border`, matching the Plan-tab cards. The old `bg-card/50`
          + drop-shadow read as a lighter card floating inside the panel —
          a card-inside-a-card that broke the flat two-tone theme. */}
      <div className="rounded-xl border border-sidebar-border/70 bg-sidebar p-2 pb-3">
        <SectionHeader
          label="Environment"
          onAdd={() => setWorkspaceTab("files")}
          addLabel="Open files"
        />

        {repo && (
          <OverviewRow
            icon={<DiffIcon className={iconClass} strokeWidth={1.75} />}
            label="Changes"
            onClick={() => setWorkspaceTab("diff")}
            right={
              hasChanges ? (
                <span className="shrink-0 text-[12px] tabular-nums">
                  <span className="text-success">+{repo.additions}</span>{" "}
                  <span className="text-destructive">-{repo.deletions}</span>
                </span>
              ) : (
                <span className="shrink-0 text-[11px] text-muted-foreground/50">
                  None
                </span>
              )
            }
          />
        )}

        <OverviewRow
          icon={<MonitorIcon className={iconClass} strokeWidth={1.75} />}
          label={isWorktree ? "Worktree" : "Local"}
          right={
            <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground/40" />
          }
        />

        <OverviewRow
          icon={<GlobeIcon className={iconClass} strokeWidth={1.75} />}
          label="Browser preview"
          onClick={() => setWorkspaceTab("browser")}
        />

        {repo?.branch && (
          <OverviewRow
            icon={<GitBranchIcon className={iconClass} strokeWidth={1.75} />}
            label={repo.branch}
            onClick={() => setWorkspaceTab("git")}
            right={
              <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground/40" />
            }
          />
        )}

        {repo && (
          <OverviewRow
            icon={
              <GitCommitHorizontalIcon
                className={iconClass}
                strokeWidth={1.75}
              />
            }
            label="Commit or push"
            onClick={() => setWorkspaceTab("git")}
          />
        )}

        {repo?.upstream && (
          <OverviewRow
            icon={<GitBranchIcon className={iconClass} strokeWidth={1.75} />}
            label="Compare branch"
            onClick={() => setWorkspaceTab("git")}
            right={
              <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground/40" />
            }
          />
        )}

        <WorkspaceSources
          key={threadId}
          projectPath={projectPath}
          threadId={threadId}
          setWorkspaceTab={setWorkspaceTab}
        />
      </div>
    </div>
  )
}

type WorkspaceSource = {
  key: string
  messageId: string
} & ({ diff: MessageDiff } | { attachment: ChatMessageAttachment })

export function WorkspaceSources({
  threadId,
  projectPath,
  openFile,
  setWorkspaceTab,
}: {
  threadId: string | null
  projectPath: string | null
  openFile?: (path: string) => void
  setWorkspaceTab: (tab: WorkspaceTab) => void
}) {
  const [limit, setLimit] = useState(4)
  const messages = useChatStore((s) =>
    threadId ? s.threads.find((t) => t.id === threadId)?.messages : undefined
  )
  // Prefer the latest recorded change per path. Retain the source message
  // so light transcript pages can hydrate an attachment or diff on demand.
  const sources = useMemo(() => {
    const out: WorkspaceSource[] = []
    const paths = new Set<string>()
    const urls = new Set<string>()
    if (!messages) return out
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i]!
      for (const diff of message.diffs ?? []) {
        if (paths.has(diff.path)) continue
        paths.add(diff.path)
        out.push({
          key: `diff:${message.id}:${diff.path}`,
          messageId: message.id,
          diff,
        })
      }
      for (const [index, attachment] of (message.attachments ?? []).entries()) {
        if (!attachmentDataOmitted(attachment)) {
          if (urls.has(attachment.url)) continue
          urls.add(attachment.url)
        }
        out.push({
          key: `att:${message.id}:${index}`,
          messageId: message.id,
          attachment,
        })
      }
    }
    return out
  }, [messages])

  if (!sources.length || !threadId) return null
  return (
    <section className="mt-4 min-w-0 space-y-1">
      <SectionHeader
        label="Sources"
        onAdd={projectPath ? () => setWorkspaceTab("files") : undefined}
        addLabel="Open files"
      />
      {sources.slice(0, limit).map((item) => {
        const source = { threadId, messageId: item.messageId }
        return "attachment" in item ? (
          <MessageAttachments
            key={item.key}
            attachments={[item.attachment]}
            source={source}
          />
        ) : (
          <FileChangeItem
            key={item.key}
            diff={item.diff}
            source={source}
            workspaceRoot={projectPath}
            onOpen={
              projectPath && openFile
                ? () => openFile(item.diff.path)
                : undefined
            }
          />
        )
      })}
      {sources.length > limit && (
        <Button size="xs" variant="ghost" onClick={() => setLimit(limit + 20)}>
          Show {Math.min(20, sources.length - limit)} more
        </Button>
      )}
    </section>
  )
}
