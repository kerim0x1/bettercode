import { useEffect, useMemo, useState, type ReactNode } from "react"
import { Check, Copy, GitBranch, GitFork } from "lucide-react"
import { FileGlyph } from "./patch-ui"
import { StatusPing } from "./status-ping"
import { statusLabels, type CompactStatus } from "./compact-status"
import type { ChatThread } from "@betterc0de/schema"
import { ProviderIcon } from "@/components/provider-icon"
import { Button } from "@/components/ui/button"
import { builtinProviders } from "@/lib/builtin-providers"
import { copyText } from "@/lib/clipboard"
import { useChatStore } from "@/lib/chat-store"
import {
  formatContextTokens,
  formatPercent,
  latestContextActivity,
  readContextUsage,
} from "@/lib/context-usage"
import { getModelInfo } from "@/lib/get-model-info"
import { logoNeedsDarkInvert } from "@/lib/logo-invert"
import { prettyModelId } from "@/lib/model-display-name"
import { modelVendor } from "@/lib/model-vendor-logo"
import type { UiProvider } from "@/lib/provider-types"

/** Compact relative time without the trailing "ago". */
export function shortAgo(dateStr: string, now = Date.now()): string {
  const mins = Math.floor((now - Date.parse(dateStr)) / 60000)
  if (!Number.isFinite(mins)) return ""
  if (mins < 1) return "now"
  if (mins < 60) return `${mins}m`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h`
  const days = Math.floor(hrs / 24)
  if (days < 7) return `${days}d`
  return `${Math.floor(days / 7)}w`
}

// A router can serve several model families. Prefer the actual model's mark,
// and fall back to the session provider for Auto and unhydrated threads.
export function compactModel(
  modelId?: string,
  providerId?: string | null,
  label?: string
) {
  const provider = builtinProviders.find(
    (p) => p.id === providerId || (providerId && p.providerKind === providerId)
  )
  const info = getModelInfo(modelId)
  const name = label || info?.name || provider?.name || providerId || "Auto"
  const vendor = modelVendor({ id: modelId || providerId || "", name })
  const logo = vendor?.logo || info?.logo || provider?.logo || ""
  const icon: UiProvider = {
    id: provider?.id ?? "",
    name: vendor?.name || provider?.name || name,
    logo,
    invertDark: vendor?.invertDark ?? logoNeedsDarkInvert(logo),
    models: [],
  }
  const displayName =
    !label && name === modelId && /^gemini-/i.test(name)
      ? prettyModelId(name)
      : name
  return { name: displayName.replace(/^Claude (?=[A-Z])/, ""), icon }
}

export function CompactMarks() {
  return (
    <span aria-hidden="true" className="compact-marks">
      {["claude", "openai", "gemini"].map((id) => (
        <ProviderIcon
          key={id}
          provider={compactModel(id).icon}
          className="size-3"
        />
      ))}
    </span>
  )
}

const exact = new Intl.NumberFormat("en-US")
type Usage = { usedTokens: number; maxTokens?: number | null }
export type CompactWorkspace = Pick<
  ChatThread,
  "projectPath" | "worktreePath" | "projectName" | "branch"
> & { currentBranch?: boolean }

function contextLabel({ usedTokens, maxTokens }: Usage) {
  return maxTokens
    ? `${exact.format(usedTokens)} of ${exact.format(maxTokens)} context tokens · ${formatPercent((100 * usedTokens) / maxTokens)}`
    : `${exact.format(usedTokens)} context tokens`
}

export function CompactContext({ usage }: { usage: Usage }) {
  const { usedTokens: used, maxTokens: max } = usage
  const percent = max ? Math.min(100, (used / max) * 100) : null
  return (
    <span
      className="compact-context"
      role="img"
      aria-label={contextLabel(usage)}
    >
      {percent !== null && (
        <i
          aria-hidden="true"
          data-level={
            percent >= 90 ? "critical" : percent >= 75 ? "high" : "normal"
          }
          style={{
            backgroundImage: `conic-gradient(currentColor ${percent}%, var(--context-track) 0)`,
          }}
        />
      )}
      {formatContextTokens(used)}
      {max ? (
        <span className="compact-max">/ {formatContextTokens(max)}</span>
      ) : null}
    </span>
  )
}

/** Task cards spell out the state and give the title a full line. Compact
 * chats keep the timer and the status signal beside the title. */
export function TaskHeading({
  title,
  card,
  status,
  label = statusLabels[status],
  children,
}: {
  title: string
  card: boolean
  status: CompactStatus
  label?: string
  children: ReactNode
}) {
  const signal = <StatusPing status={status} label={label} />
  return (
    <>
      <span className="task-heading flex min-w-0 items-center gap-1.5">
        {card ? (
          <span className="task-state" data-task-state={status}>
            {signal}
            <span aria-hidden="true" className="truncate">
              {label}
            </span>
          </span>
        ) : (
          <span className="compact-title min-w-0 flex-1 truncate">{title}</span>
        )}
        <span className="task-indicators contents">
          {children}
          {!card && signal}
        </span>
      </span>
      {card && <span className="compact-title line-clamp-2">{title}</span>}
    </>
  )
}

// Worktree folder names and Git branches are independent. If the branch is
// unknown, show only the available folder rather than guessing a branch.
export function CompactMeta({
  name,
  usage,
  workspace,
  pr,
  cardProvider,
  showFolderIcon = true,
}: {
  name: string
  usage: Usage | null
  workspace: CompactWorkspace
  pr?: ReactNode
  cardProvider?: UiProvider
  showFolderIcon?: boolean
}) {
  const { projectPath, projectName, branch, worktreePath } = workspace
  const repo = projectName || projectPath?.split(/[/\\]/).filter(Boolean).at(-1)
  return (
    <>
      <span className="compact-meta col-start-2">
        {cardProvider && (
          <ProviderIcon provider={cardProvider} className="size-3.5 shrink-0" />
        )}
        <span className="compact-model">{name}</span>
        {typeof pr === "number" ? <span>#{pr}</span> : pr}
        {usage && <CompactContext usage={usage} />}
      </span>
      {(repo || branch || worktreePath) && (
        <span className="compact-repo col-start-2">
          {repo && (
            <span
              className="compact-location"
              aria-label={projectPath || repo}
              title={projectPath || repo}
            >
              {showFolderIcon && (
                <FileGlyph name={projectPath || repo} folder size={14} />
              )}
              <span>{repo}</span>
            </span>
          )}
          {branch && (
            <span
              aria-label={`${workspace.currentBranch ? "Current branch" : "Branch"} ${branch}`}
            >
              <GitBranch aria-hidden="true" />
              <span>{branch}</span>
            </span>
          )}
          {worktreePath && (
            <span
              className="compact-tree"
              aria-label={`Worktree ${worktreePath}`}
            >
              <GitFork aria-hidden="true" />
              <span>Worktree</span>
            </span>
          )}
        </span>
      )}
    </>
  )
}

export function useThreadContextUsage(thread: ChatThread) {
  const activities = useChatStore((s) => s.activitiesByThread[thread.id])
  return useMemo(
    () =>
      readContextUsage(latestContextActivity(activities)?.payload) ??
      readContextUsage(thread.usage),
    [activities, thread.usage]
  )
}

export function ThreadMeta({
  thread,
  workspace = thread,
  showFolderIcon,
  name,
  pr,
  cardProvider,
}: {
  thread: ChatThread
  workspace?: CompactWorkspace
  name: string
  pr?: ReactNode
  cardProvider?: UiProvider
  showFolderIcon?: boolean
}) {
  const usage = useThreadContextUsage(thread)
  return (
    <CompactMeta
      name={name}
      usage={usage}
      workspace={workspace}
      pr={pr}
      cardProvider={cardProvider}
      showFolderIcon={showFolderIcon}
    />
  )
}

function CopyWorkspaceValue({
  label,
  value,
}: {
  label: string
  value: string
}) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])
  const title = copied ? "Copied" : "Copy " + label
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      title={title}
      aria-label={title}
      className="shrink-0 text-muted-foreground hover:text-foreground"
      onClick={async () => setCopied(await copyText(value))}
    >
      {copied ? <Check /> : <Copy />}
    </Button>
  )
}

export function WorkspaceDetails({
  projectName,
  projectPath,
  branch,
  currentBranch,
  worktreePath,
  copyable,
}: CompactWorkspace & { copyable?: boolean }) {
  return (
    <dl>
      {(projectPath || projectName) && (
        <>
          <dt>
            <FileGlyph name={projectPath || projectName} folder size={14} />
            {branch || worktreePath ? "Repository" : "Folder"}
          </dt>
          <dd>
            <bdi>{projectPath || projectName}</bdi>
            {copyable && projectPath && (
              <CopyWorkspaceValue label="project path" value={projectPath} />
            )}
          </dd>
        </>
      )}
      {branch && (
        <>
          <dt>
            <GitBranch aria-hidden="true" />
            {currentBranch ? "Current branch" : "Branch"}
          </dt>
          <dd>
            <bdi>{branch}</bdi>
            {copyable && <CopyWorkspaceValue label="branch" value={branch} />}
          </dd>
        </>
      )}
      {worktreePath && (
        <>
          <dt>
            <GitFork aria-hidden="true" />
            Worktree
          </dt>
          <dd>
            <bdi>{worktreePath}</bdi>
            {copyable && (
              <CopyWorkspaceValue label="worktree path" value={worktreePath} />
            )}
          </dd>
        </>
      )}
    </dl>
  )
}

export function ContextUsageDetails({ usage }: { usage: Usage | null }) {
  if (!usage) return null
  return (
    <div className="compact-detail-usage">
      <span>{contextLabel(usage)}</span>
      {usage.maxTokens ? (
        <div>
          <i
            style={{
              width:
                Math.min(100, (100 * usage.usedTokens) / usage.maxTokens) + "%",
            }}
          />
        </div>
      ) : null}
    </div>
  )
}

export function ThreadContextDetails({ thread }: { thread: ChatThread }) {
  const usage = useThreadContextUsage(thread)
  return <ContextUsageDetails usage={usage} />
}

export function CompactDetails({
  title,
  model,
  workspace,
  usage,
  activity,
  children,
}: {
  title: string
  model: ReturnType<typeof compactModel>
  workspace: CompactWorkspace
  usage: Usage | null
  activity: ReactNode
  children?: ReactNode
}) {
  const { projectName, projectPath, branch, worktreePath } = workspace
  return (
    <div className="compact-details">
      <strong>{title}</strong>
      <div className="compact-detail-model">
        <ProviderIcon provider={model.icon} className="size-3.5" />
        {model.name}
        <span>{activity}</span>
      </div>
      <ContextUsageDetails usage={usage} />
      {(projectPath || projectName || branch || worktreePath || children) && (
        <WorkspaceDetails {...workspace} />
      )}
      {children}
    </div>
  )
}
