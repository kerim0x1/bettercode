import { memo, type KeyboardEvent } from "react"
import { useLiveElapsedMs } from "@/components/chat/live-elapsed-time"
import { ProviderIcon } from "@/components/provider-icon"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { MENU_PANEL, MENU_WIDTH_MD } from "@/components/ui/menu-chrome"
import { useChatStore } from "@/lib/chat-store"
import { formatRunningElapsed } from "@/lib/chat/running-selectors"
import { formatDuration } from "@/lib/format-duration"
import {
  openNativeSubagent,
  useSubagentFocusStore,
  type NativeSubagent,
} from "@/lib/native-subagents"
import { cn } from "@/lib/utils"
import { compactModel, shortAgo, TaskHeading } from "@/preview/compact-info"
import { ROW_FOCUS_CLASS } from "./chat-row-behavior"

export interface NativeSubagentRowProps {
  subagent: NativeSubagent
  variant: "compact" | "folders"
  guided?: boolean
  fallbackProviderKind?: string | null
  fallbackModelId?: string | null
}

/**
 * Renders a native CLI subagent (e.g. Claude `Agent`/`Task`, Codex `spawnAgent`,
 * ACP `invoke_subagent`) nested under its parent chat card with the exact same
 * visual structure, status ping, and theme tokens as an Orchestrator worker row.
 */
export const NativeSubagentRow = memo(function NativeSubagentRow({
  subagent,
  variant,
  guided = false,
  fallbackProviderKind,
  fallbackModelId,
}: NativeSubagentRowProps) {
  const model = compactModel(
    subagent.modelId ?? fallbackModelId ?? undefined,
    subagent.providerKind ?? fallbackProviderKind
  )
  const elapsed = useLiveElapsedMs(
    subagent.startedAt ?? null,
    subagent.signal === "working",
    1000
  )
  const focused = useSubagentFocusStore(
    (s) =>
      s.target?.threadId === subagent.parentThreadId &&
      ((!!subagent.toolId && s.target.toolId === subagent.toolId) ||
        (!!subagent.agentId && s.target.agentId === subagent.agentId))
  )
  // Only the focused row asks for the open chat. Otherwise every row of a chat
  // is drawn again whenever that chat is opened or left.
  const highlighted = useChatStore(
    (s) => focused && s.activeThreadId === subagent.parentThreadId
  )

  const timeText =
    elapsed !== null
      ? formatRunningElapsed(0, elapsed)
      : subagent.durationMs !== null && subagent.durationMs > 0
        ? formatDuration(subagent.durationMs)
        : shortAgo(subagent.updatedAt)

  const modelLabel = subagent.modelId
    ? model.name
    : subagent.role &&
        subagent.role.toLowerCase() !== subagent.title.toLowerCase()
      ? subagent.role
      : model.name

  const metaDetail =
    subagent.detail ||
    (subagent.nestedTools.length > 0
      ? `${subagent.nestedTools.length} ${subagent.nestedTools.length === 1 ? "step" : "steps"}`
      : "")

  const activate = () => openNativeSubagent(subagent)
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      activate()
    }
  }

  const metadata = (
    <>
      <span className="compact-meta col-start-2 flex min-w-0 items-center gap-1.5">
        <span className="compact-model truncate">{modelLabel}</span>
      </span>
      {metaDetail && (
        <span className="compact-repo col-start-2 min-w-0 truncate">
          <span className="truncate">{metaDetail}</span>
        </span>
      )}
    </>
  )

  return (
    <HoverCard openDelay={450} closeDelay={80}>
      <HoverCardTrigger asChild>
        <div
          role="button"
          tabIndex={0}
          data-chat-row=""
          data-task-entry={variant === "folders" ? undefined : "compact"}
          data-sidebar-chat={variant}
          data-sub-agent={variant === "compact" ? "" : undefined}
          data-native-subagent={subagent.key}
          aria-current={highlighted ? "true" : undefined}
          onClick={activate}
          onKeyDown={handleKeyDown}
          className={cn(
            "group relative grid min-w-0 shrink-0 cursor-pointer grid-cols-[14px_minmax(0,1fr)] gap-x-2 gap-y-0.5 rounded-md py-1 pr-1.5 pl-2 motion-safe:transition-colors motion-safe:duration-100",
            ROW_FOCUS_CLASS,
            highlighted
              ? "bg-sidebar-foreground/[0.075]"
              : "hover:bg-sidebar-foreground/[0.045]"
          )}
        >
          <span
            className={cn(
              "flex h-4 items-center",
              guided && "relative bg-sidebar"
            )}
          >
            <ProviderIcon provider={model.icon} className="size-3.5" />
          </span>
          <TaskHeading
            title={subagent.title}
            card={false}
            status={subagent.signal}
            label={subagent.statusLabel}
          >
            <time
              className={cn(
                "min-w-5 text-right text-[10.5px] leading-4 whitespace-nowrap tabular-nums",
                subagent.signal === "working"
                  ? "compact-elapsed text-[var(--ping-running)]"
                  : "text-sidebar-foreground/70"
              )}
              dateTime={elapsed !== null ? undefined : subagent.updatedAt}
            >
              {timeText}
            </time>
          </TaskHeading>
          {variant === "compact" ? (
            <span className="sub-agent-meta">{metadata}</span>
          ) : (
            metadata
          )}
        </div>
      </HoverCardTrigger>
      <HoverCardContent
        side="right"
        align="start"
        sideOffset={10}
        collisionPadding={12}
        className={cn(MENU_PANEL, MENU_WIDTH_MD)}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="space-y-1.5 text-xs">
          <div className="flex items-start gap-2">
            <span className="mt-0.5 shrink-0">
              <ProviderIcon provider={model.icon} className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-medium break-words text-foreground">
                {subagent.title}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {subagent.role}
                {model.name ? ` · ${model.name}` : ""}
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-1.5 text-[11px] text-muted-foreground">
            <span>
              {subagent.statusLabel}
              {timeText ? ` · ${timeText}` : ""}
            </span>
            {subagent.nestedTools.length > 0 && (
              <span className="tabular-nums">
                {subagent.nestedTools.length}{" "}
                {subagent.nestedTools.length === 1 ? "tool call" : "tool calls"}
              </span>
            )}
          </div>
          {subagent.error ? (
            <p className="line-clamp-3 text-[11px] break-words text-destructive">
              {subagent.error}
            </p>
          ) : subagent.detail || subagent.prompt ? (
            <p className="line-clamp-3 text-[11px] break-words text-muted-foreground">
              {subagent.detail || subagent.prompt}
            </p>
          ) : null}
        </div>
      </HoverCardContent>
    </HoverCard>
  )
})
