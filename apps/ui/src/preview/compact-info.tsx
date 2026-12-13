import { useEffect, useMemo, useState, type ReactNode } from "react"
import { Check, Copy, Folder, GitBranch, GitFork } from "lucide-react"
import { FileGlyph } from "./patch-ui"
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
import { modelVendor } from "@/lib/model-vendor-logo"
import type { UiProvider } from "@/lib/provider-types"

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
  return { name: name.replace(/^Claude (?=[A-Z])/, ""), icon }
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
type Workspace = Pick<
  ChatThread,
  "projectPath" | "worktreePath" | "projectName" | "branch"
>

function contextLabel({ usedTokens, maxTokens }: Usage) {
  return maxTokens
    ? `${exact.format(usedTokens)} of ${exact.format(maxTokens)} context tokens · ${formatPercent((100 * usedTokens) / maxTokens)}`
    : `${exact.format(usedTokens)} context tokens`
}

function CompactContext({ usage }: { usage: Usage }) {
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

// Worktree folder names and Git branches are independent. If the branch is
// unknown, show only the available folder rather than guessing a branch.
export function CompactMeta({
  name,
  usage,
  workspace,
  pr,
}: {
  name: string
  usage: Usage | null
  workspace: Workspace
  pr?: number
}) {
  const { projectPath, projectName, branch, worktreePath } = workspace
  const repo = projectName || projectPath?.split(/[/\\]/).filter(Boolean).at(-1)
  return (
    <>
      <span className="compact-meta col-start-2">
        <span className="compact-model">{name}</span>
        {pr ? <span>#{pr}</span> : null}
        {usage && <CompactContext usage={usage} />}
      </span>
      {(repo || branch || worktreePath) && (
        <span className="compact-repo col-start-2">
          {repo && (
            <span aria-label={projectPath || repo}>
              <FileGlyph name={projectPath || repo} root size={14} />
              <span>{repo}</span>
            </span>
          )}
          {branch && (
            <span aria-label={`Branch ${branch}`}>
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
  name,
  pr,
}: {
  thread: ChatThread
  name: string
  pr?: number
}) {
  const usage = useThreadContextUsage(thread)
  return <CompactMeta name={name} usage={usage} workspace={thread} pr={pr} />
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
}: Workspace & { copyable?: boolean; currentBranch?: boolean }) {
  return (
    <dl>
      {(projectPath || projectName) && (
        <>
          <dt>
            <Folder aria-hidden="true" />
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

function ContextUsageDetails({ usage }: { usage: Usage | null }) {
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
  workspace: Workspace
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
