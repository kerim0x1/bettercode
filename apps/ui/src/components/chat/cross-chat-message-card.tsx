import {
  ArrowUpRightIcon,
  BotIcon,
  FolderIcon,
  GitBranchIcon,
  MessageSquareReplyIcon,
  RadioIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { affectUI } from "@/lib/ui-preview"
import { FileGlyph } from "@/preview/patch-ui"
import type { CrossChatMessageData } from "@/lib/cross-chat-message"
import { builtinProviders } from "@/lib/builtin-providers"
import { getModelInfo } from "@/lib/get-model-info"
import { logoNeedsDarkInvert } from "@/lib/logo-invert"
import { formatProviderActivityLabel } from "@/lib/provider-label"
import { MessageResponse } from "@/components/ai-elements/message"

export function crossChatSenderLogo(
  providerKind: string | null,
  providerLabel: string | null
): string | undefined {
  const normalizedKind = providerKind?.trim().toLowerCase()
  if (normalizedKind) {
    const byKind = builtinProviders.find(
      (provider) => provider.providerKind?.toLowerCase() === normalizedKind
    )
    if (byKind?.logo) return byKind.logo
  }
  const normalizedLabel = providerLabel?.trim().toLowerCase()
  if (normalizedLabel) {
    const byLabel = builtinProviders.find((provider) => {
      const label = formatProviderActivityLabel({
        providerKind: provider.providerKind,
      }).toLowerCase()
      return (
        label === normalizedLabel ||
        provider.name.toLowerCase() === normalizedLabel
      )
    })
    if (byLabel?.logo) return byLabel.logo
  }
  return undefined
}

export function crossChatModelDisplayName(
  modelId: string | null
): string | null {
  if (!modelId) return null
  const info = getModelInfo(modelId)
  return info?.name || modelId
}

export function crossChatProviderDisplayName(
  providerKind: string | null,
  providerLabel: string | null
): string | null {
  if (providerLabel?.trim()) return providerLabel.trim()
  if (providerKind?.trim()) {
    return formatProviderActivityLabel({ providerKind })
  }
  return null
}

/**
 * Renders an incoming agent-to-agent cross-chat relay or reply card.
 * Uses only semantic theme tokens (`bg-card`, `border-border`, `bg-muted`,
 * `text-foreground`, `text-muted-foreground`, `text-primary`) so it holds
 * contrast across Default Dark, Grey, Midnight, White, and imported VS Code
 * themes.
 */
export function CrossChatMessageCard({
  message,
  workspaceRoot,
  onOpenThread,
}: {
  message: CrossChatMessageData
  workspaceRoot?: string | null
  onOpenThread?: (threadId: string) => void
}) {
  const logo = crossChatSenderLogo(
    message.fromProviderKind,
    message.fromProviderLabel
  )
  const providerName = crossChatProviderDisplayName(
    message.fromProviderKind,
    message.fromProviderLabel
  )
  const modelName = crossChatModelDisplayName(message.fromModelId)
  const canOpenThread = Boolean(message.fromThreadId && onOpenThread)

  return (
    <div
      data-slot="cross-chat-message-card"
      className="not-prose w-full max-w-[min(100%,42rem)] overflow-hidden rounded-xl border border-border/70 bg-card/85 text-left shadow-xs"
    >
      {/* Agent identity & source chat strip */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border/50 bg-muted/35 px-3 py-2">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
          {message.isReply ? (
            <MessageSquareReplyIcon
              className="size-3 shrink-0"
              aria-hidden="true"
            />
          ) : (
            <RadioIcon className="size-3 shrink-0" aria-hidden="true" />
          )}
          {message.isReply ? "Agent reply" : "Agent relay"}
        </span>

        {(providerName || modelName) && (
          <span className="inline-flex min-w-0 items-center gap-1.5 rounded-md border border-border/55 bg-background/70 px-2 py-0.5 text-[11px] font-medium text-foreground/90">
            {logo ? (
              <img
                src={logo}
                alt=""
                className={cn(
                  "size-3.5 shrink-0 object-contain",
                  logoNeedsDarkInvert(logo) && "dark:invert"
                )}
              />
            ) : (
              <BotIcon
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            )}
            {modelName ? (
              <span className="truncate font-semibold">{modelName}</span>
            ) : null}
            {providerName && modelName ? (
              <span className="text-muted-foreground/45" aria-hidden="true">
                ·
              </span>
            ) : null}
            {providerName ? (
              <span className="shrink-0 text-[10.5px] text-muted-foreground">
                {providerName}
              </span>
            ) : null}
          </span>
        )}

        {canOpenThread ? (
          <button
            type="button"
            onClick={() => onOpenThread?.(message.fromThreadId!)}
            title={`Open source chat "${message.fromTitle}"`}
            className="inline-flex max-w-[240px] min-w-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-[color,background-color,transform] duration-150 hover:bg-muted/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none active:scale-[0.96] motion-reduce:transition-none"
          >
            <span className="truncate">From: {message.fromTitle}</span>
            <ArrowUpRightIcon
              className="size-3 shrink-0 opacity-70"
              aria-hidden="true"
            />
          </button>
        ) : (
          <span className="max-w-[240px] min-w-0 truncate text-[11px] font-medium text-muted-foreground">
            From: {message.fromTitle}
          </span>
        )}

        {message.fromProjectName ? (
          <span className="ml-auto inline-flex max-w-[180px] min-w-0 items-center gap-1 text-[10.5px] text-muted-foreground/75">
            {affectUI ? (
              <FileGlyph name={message.fromProjectName} root size={14} />
            ) : (
              <FolderIcon
                className="size-3 shrink-0 opacity-70"
                aria-hidden="true"
              />
            )}
            <span className="truncate">{message.fromProjectName}</span>
            {message.fromBranch ? (
              <>
                <GitBranchIcon
                  className="ml-1 size-2.5 shrink-0 opacity-60"
                  aria-hidden="true"
                />
                <span className="truncate font-mono text-[10px]">
                  {message.fromBranch}
                </span>
              </>
            ) : null}
          </span>
        ) : null}
      </div>

      {/* Relayed message body */}
      <div className="px-3.5 py-2.5 text-[length:var(--message-font-size)] text-foreground">
        <MessageResponse workspaceRoot={workspaceRoot}>
          {message.body}
        </MessageResponse>
      </div>
    </div>
  )
}
