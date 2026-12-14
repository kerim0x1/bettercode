import {
  ArrowUpRightIcon,
  BotIcon,
  FolderIcon,
  GitBranchIcon,
  ForwardIcon,
  ReplyIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { modelVendor } from "@/lib/model-vendor-logo"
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

/** Relay messages carry the original sender in a single header. */
export function CrossChatMessageCard({
  message,
  workspaceRoot,
  timestamp,
  targetModel,
  onOpenThread,
}: {
  message: CrossChatMessageData
  workspaceRoot?: string | null
  timestamp?: string
  targetModel?: string
  onOpenThread?: (threadId: string) => void
}) {
  const logo =
    crossChatSenderLogo(message.fromProviderKind, message.fromProviderLabel) ??
    modelVendor({ id: message.fromModelId ?? "" })?.logo
  const providerName = crossChatProviderDisplayName(
    message.fromProviderKind,
    message.fromProviderLabel
  )
  const modelName = crossChatModelDisplayName(message.fromModelId)
  const { fromThreadId, fromTitle, fromBranch, fromProjectName } = message
  const kind = message.isReply ? "Agent reply" : "Agent relay"
  const Direction = message.isReply ? ReplyIcon : ForwardIcon
  const sender = modelName || providerName || kind
  const source = `${kind} from "${fromTitle}"`
  return (
    <div
      data-slot="cross-chat-message-card"
      className="not-prose w-full max-w-[min(100%,42rem)] min-w-0 rounded-2xl rounded-br-md border border-border/55 bg-muted/55 px-3.5 py-3 text-left"
    >
      <div className="flex min-w-0 items-center gap-2 text-xs leading-4 text-muted-foreground">
        <span
          className="inline-flex max-w-[48%] min-w-0 shrink-0 items-center gap-1.5 font-semibold text-foreground"
          title={[
            modelName,
            providerName,
            targetModel && `Sent to ${targetModel}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          {logo ? (
            <img
              src={logo}
              alt=""
              className={cn(
                "size-4 shrink-0 object-contain",
                logoNeedsDarkInvert(logo) && "dark:invert"
              )}
            />
          ) : (
            <BotIcon className="size-4 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">{sender}</span>
        </span>
        <span title={kind} className="shrink-0">
          <Direction className="size-3.5" aria-hidden="true" />
          <span className="sr-only">{kind} from</span>
        </span>
        {fromThreadId && onOpenThread ? (
          <button
            type="button"
            onClick={() => onOpenThread(fromThreadId)}
            title={`Open source chat "${fromTitle}"`}
            aria-label={`Open source chat "${fromTitle}"`}
            className="inline-flex min-w-0 cursor-pointer items-center gap-1 rounded-sm text-left transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none"
          >
            <span className="truncate">{fromTitle}</span>
            <ArrowUpRightIcon className="size-3 shrink-0" aria-hidden="true" />
          </button>
        ) : (
          <span className="min-w-0 truncate" title={source}>
            {fromTitle}
          </span>
        )}
        {timestamp && (
          <span className="ml-auto shrink-0 pl-1 text-[11px] tabular-nums">
            {timestamp}
          </span>
        )}
      </div>
      <div className="mt-2 text-[length:var(--message-font-size)] break-words text-foreground [&_.message-response>:first-child]:mt-0 [&_.message-response>:last-child]:mb-0">
        <MessageResponse workspaceRoot={workspaceRoot}>
          {message.body}
        </MessageResponse>
      </div>
      {(fromProjectName || fromBranch) && (
        <div className="mt-2.5 flex min-w-0 items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
          {fromProjectName && (
            <>
              <FolderIcon aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate" title={fromProjectName}>
                {fromProjectName}
              </span>
            </>
          )}
          {fromBranch && (
            <>
              <GitBranchIcon
                aria-hidden="true"
                className="ml-1 size-3 shrink-0"
              />
              <span className="truncate" title={fromBranch}>
                {fromBranch}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  )
}
