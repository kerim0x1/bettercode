import { useMemo } from "react"
import { affectUI } from "@/lib/ui-preview"
import { FileGlyph } from "@/preview/patch-ui"
import {
  ArrowUpRightIcon,
  BotIcon,
  CheckIcon,
  FolderIcon,
  GitBranchIcon,
  InboxIcon,
  Loader2Icon,
  MessageSquareReplyIcon,
  MessagesSquareIcon,
  RadioIcon,
  SearchIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useChatStore } from "@/lib/chat-store"
import { logoNeedsDarkInvert } from "@/lib/logo-invert"
import {
  crossChatModelDisplayName,
  crossChatProviderDisplayName,
  crossChatSenderLogo,
} from "@/components/chat/cross-chat-message-card"

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function parseJsonRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null
    try {
      return asRecord(JSON.parse(trimmed))
    } catch {
      return null
    }
  }
  const direct = asRecord(value)
  if (!direct) return null
  if (typeof direct.text === "string") {
    const nested = parseJsonRecord(direct.text)
    if (nested) return nested
  }
  if (Array.isArray(direct.content)) {
    for (const entry of direct.content) {
      const rec = asRecord(entry)
      if (typeof rec?.text === "string") {
        const nested = parseJsonRecord(rec.text)
        if (nested) return nested
      }
    }
  }
  return direct
}

function str(
  record: Record<string, unknown> | null,
  ...keys: string[]
): string | null {
  if (!record) return null
  for (const key of keys) {
    const value = record[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return null
}

function extractChatBridgeToolKind(toolName: string): string {
  const lower = toolName.toLowerCase()
  const match = lower.match(
    /^mcp__betterc0de_chats__([a-z0-9_]+?)(?:_[0-9a-f]{10})?$/
  )
  return match?.[1] ?? lower
}

/**
 * Resolves a human-readable target label for a cross-chat tool row header so
 * `send_to_chat` / `read_chat` show the actual chat title (`→ Northshore`)
 * instead of a raw UUID.
 */
export function useCrossChatToolHeaderDetail({
  toolName,
  input,
  output,
}: {
  toolName: string
  input: unknown
  output: unknown
}): { targetTitle: string | null; preview: string | null } {
  const inp = asRecord(input)
  const out = useMemo(() => parseJsonRecord(output), [output])
  const threadId =
    str(inp, "targetThreadId", "threadId") ??
    str(out, "targetThreadId", "threadId")
  const storeTitle = useChatStore((state) =>
    threadId
      ? (state.threads.find((t) => t.id === threadId)?.title ?? null)
      : null
  )
  const kind = extractChatBridgeToolKind(toolName)
  const targetTitle = str(out, "targetTitle", "title") ?? storeTitle ?? null

  if (kind === "send_to_chat") {
    const msg = str(inp, "message")
    return {
      targetTitle,
      preview: msg ? (msg.length > 48 ? `${msg.slice(0, 47)}…` : msg) : null,
    }
  }
  if (kind === "read_chat") {
    return { targetTitle, preview: null }
  }
  if (kind === "search_chats" || kind === "list_chats") {
    const q = str(inp, "query")
    return { targetTitle: null, preview: q }
  }
  return { targetTitle: null, preview: null }
}

function DeliveryPill({
  delivery,
  streaming,
  isDone,
  isReply,
}: {
  delivery: string | null
  streaming: boolean
  isDone: boolean
  isReply: boolean
}) {
  if (streaming && !isDone) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
        <Loader2Icon className="size-2.5 animate-spin motion-reduce:animate-none" />
        <span>{isReply ? "Sending reply…" : "Waking agent…"}</span>
      </span>
    )
  }
  if (delivery === "replied") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-success/10 px-1.5 py-0.5 text-[10px] font-medium text-success">
        <CheckIcon className="size-2.5" />
        <span>Replied</span>
      </span>
    )
  }
  if (delivery === "triggered" || delivery === "triggered_still_running") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
        <RadioIcon className="size-2.5" />
        <span>
          {delivery === "triggered_still_running"
            ? "Agent working"
            : "Agent woken"}
        </span>
      </span>
    )
  }
  if (delivery === "queued_in_inbox") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
        <InboxIcon className="size-2.5" />
        <span>Queued in inbox</span>
      </span>
    )
  }
  if (delivery === "inbox_note") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-success/10 px-1.5 py-0.5 text-[10px] font-medium text-success">
        <CheckIcon className="size-2.5" />
        <span>{isReply ? "Reply delivered" : "Saved to inbox"}</span>
      </span>
    )
  }
  return null
}

/**
 * Rich, theme-compatible visual card for `betterc0de_chats` MCP tool calls
 * (`send_to_chat`, `list_chats`, `search_chats`, `read_chat`, `chat_inbox`)
 * so users see clickable chat titles, AI models, delivery status, and message
 * previews instead of raw JSON + UUIDs.
 */
export function CrossChatToolPreview({
  toolName,
  input,
  output,
  streaming = false,
  isDone = false,
}: {
  toolName: string
  input: unknown
  output: unknown
  streaming?: boolean
  isDone?: boolean
}) {
  const inp = asRecord(input)
  const out = useMemo(() => parseJsonRecord(output), [output])
  const kind = extractChatBridgeToolKind(toolName)

  if (kind === "send_to_chat") {
    return (
      <SendToChatToolCard
        inp={inp}
        out={out}
        streaming={streaming}
        isDone={isDone}
      />
    )
  }
  // Without a readable result these cards would claim an empty one.
  if (kind && !out) {
    return (
      <div
        data-slot="cross-chat-tool-preview"
        className="mt-1 mb-1.5 ml-[22px] rounded-xl border border-border/60 bg-card/80 px-3 py-2 text-[11px] text-muted-foreground shadow-xs"
      >
        {streaming && !isDone ? "Reading…" : "The result is not available."}
      </div>
    )
  }
  if (kind === "list_chats" || kind === "search_chats") {
    return <ChatListToolCard kind={kind} inp={inp} out={out} />
  }
  if (kind === "read_chat") {
    return <ReadChatToolCard inp={inp} out={out} />
  }
  if (kind === "chat_inbox") {
    return <ChatInboxToolCard out={out} />
  }
  return null
}

function SendToChatToolCard({
  inp,
  out,
  streaming,
  isDone,
}: {
  inp: Record<string, unknown> | null
  out: Record<string, unknown> | null
  streaming: boolean
  isDone: boolean
}) {
  const threads = useChatStore((state) => state.threads)
  const openThread = (threadId: string) => {
    useChatStore.getState().setActiveThread(threadId)
  }
  const targetThreadId =
    str(out, "targetThreadId") ?? str(inp, "targetThreadId")
  const thread = targetThreadId
    ? threads.find((candidate) => candidate.id === targetThreadId)
    : undefined
  const targetTitle = str(out, "targetTitle") ?? thread?.title ?? "Target chat"
  const message = str(inp, "message") ?? ""
  const isReply = inp?.isReply === true
  const delivery = str(out, "delivery")
  const reply = str(out, "reply")
  const targetProviderKind = str(out, "targetProviderKind")
  const targetProviderLabel = crossChatProviderDisplayName(
    targetProviderKind,
    str(out, "targetProviderLabel")
  )
  const targetModelName = crossChatModelDisplayName(str(out, "targetModelId"))
  const logo = crossChatSenderLogo(targetProviderKind, targetProviderLabel)

  return (
    <div
      data-slot="cross-chat-tool-preview"
      className="mt-1 mb-1.5 ml-[22px] overflow-hidden rounded-xl border border-border/60 bg-card/80 text-xs shadow-xs"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border/45 bg-muted/30 px-3 py-1.5">
        <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-muted-foreground">
          {isReply ? (
            <MessageSquareReplyIcon className="size-3 text-success" />
          ) : (
            <MessagesSquareIcon className="size-3 text-primary" />
          )}
          <span>{isReply ? "Reply to" : "To"}</span>
        </span>

        {targetThreadId ? (
          <button
            type="button"
            onClick={() => openThread(targetThreadId)}
            title={`Open "${targetTitle}"`}
            className="inline-flex max-w-[260px] min-w-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-foreground transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="truncate">{targetTitle}</span>
            <ArrowUpRightIcon className="size-3 shrink-0 opacity-65" />
          </button>
        ) : (
          <span className="truncate font-semibold text-foreground">
            {targetTitle}
          </span>
        )}

        {(targetModelName || targetProviderLabel) && (
          <span className="inline-flex items-center gap-1 rounded-md border border-border/50 bg-background/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {logo ? (
              <img
                src={logo}
                alt=""
                className={cn(
                  "size-3 shrink-0 object-contain",
                  logoNeedsDarkInvert(logo) && "dark:invert"
                )}
              />
            ) : (
              <BotIcon className="size-3 shrink-0 opacity-70" />
            )}
            {targetModelName && (
              <span className="font-medium text-foreground/85">
                {targetModelName}
              </span>
            )}
            {targetModelName && targetProviderLabel && (
              <span className="opacity-45" aria-hidden="true">
                ·
              </span>
            )}
            {targetProviderLabel && <span>{targetProviderLabel}</span>}
          </span>
        )}

        {thread?.projectName && (
          <span className="hidden items-center gap-1 text-[10px] text-muted-foreground/70 sm:inline-flex">
            {affectUI ? (
              <FileGlyph
                name={thread.projectPath || thread.projectName}
                root
                size={14}
              />
            ) : (
              <FolderIcon className="size-2.5 opacity-70" />
            )}
            <span className="max-w-[110px] truncate">{thread.projectName}</span>
            {thread.branch && (
              <>
                <GitBranchIcon className="ml-0.5 size-2.5 opacity-60" />
                <span className="max-w-[100px] truncate font-mono text-[9.5px]">
                  {thread.branch}
                </span>
              </>
            )}
          </span>
        )}

        <div className="ml-auto">
          <DeliveryPill
            delivery={delivery}
            streaming={streaming}
            isDone={isDone}
            isReply={isReply}
          />
        </div>
      </div>

      <div className="flex flex-col gap-2 px-3 py-2">
        {message && (
          <p className="border-l-2 border-primary/40 pl-2.5 text-[12px] leading-relaxed whitespace-pre-wrap text-foreground/90">
            {message}
          </p>
        )}
        {reply && (
          <div className="rounded-lg border border-border/50 bg-muted/35 px-2.5 py-2">
            <div className="mb-1 flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
              <MessageSquareReplyIcon className="size-3 text-success" />
              <span>Reply from {targetTitle}</span>
            </div>
            <p className="line-clamp-6 text-[11.5px] leading-relaxed whitespace-pre-wrap text-foreground/85">
              {reply}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

function ChatListToolCard({
  kind,
  inp,
  out,
}: {
  kind: "list_chats" | "search_chats"
  inp: Record<string, unknown> | null
  out: Record<string, unknown> | null
}) {
  const openThread = (threadId: string) => {
    useChatStore.getState().setActiveThread(threadId)
  }
  const items =
    (Array.isArray(out?.chats) ? out.chats : null) ??
    (Array.isArray(out?.hits) ? out.hits : null) ??
    []
  const query = str(inp, "query") ?? str(out, "query")
  return (
    <div
      data-slot="cross-chat-tool-preview"
      className="mt-1 mb-1.5 ml-[22px] overflow-hidden rounded-xl border border-border/60 bg-card/80 text-xs shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/45 bg-muted/30 px-3 py-1.5 text-[10.5px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 font-medium">
          {kind === "search_chats" ? (
            <SearchIcon className="size-3" />
          ) : (
            <MessagesSquareIcon className="size-3" />
          )}
          <span>
            {kind === "search_chats" ? "Matching chats" : "BetterC0de chats"}
          </span>
          {query && (
            <code className="rounded bg-muted px-1 py-px font-mono text-[10px] text-foreground/80">
              {query}
            </code>
          )}
        </span>
        <span className="tabular-nums">
          {items.length} {items.length === 1 ? "result" : "results"}
        </span>
      </div>
      {items.length === 0 ? (
        <div className="px-3 py-2 text-[11px] text-muted-foreground">
          No matching chats found.
        </div>
      ) : (
        <ul className="divide-y divide-border/35">
          {items.slice(0, 6).map((raw, idx) => {
            const item = asRecord(raw)
            if (!item) return null
            const id = str(item, "threadId")
            const title = str(item, "title") ?? "Untitled chat"
            const project = str(item, "projectName")
            const model = crossChatModelDisplayName(str(item, "modelId"))
            const providerKind = str(item, "providerKind")
            const logo = crossChatSenderLogo(providerKind, null)
            const snippet = str(item, "snippet", "lastMessagePreview")
            return (
              <li
                key={`${id ?? idx}:${idx}`}
                className="flex flex-col gap-0.5 px-3 py-1.5 transition-colors hover:bg-muted/25"
              >
                <div className="flex items-center gap-1.5">
                  {logo ? (
                    <img
                      src={logo}
                      alt=""
                      className={cn(
                        "size-3 shrink-0 object-contain",
                        logoNeedsDarkInvert(logo) && "dark:invert"
                      )}
                    />
                  ) : (
                    <MessagesSquareIcon className="size-3 shrink-0 text-muted-foreground/60" />
                  )}
                  {id ? (
                    <button
                      type="button"
                      onClick={() => openThread(id)}
                      className="inline-flex min-w-0 items-center gap-1 truncate font-medium text-foreground hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                    >
                      <span className="truncate">{title}</span>
                      <ArrowUpRightIcon className="size-2.5 shrink-0 opacity-60" />
                    </button>
                  ) : (
                    <span className="truncate font-medium text-foreground">
                      {title}
                    </span>
                  )}
                  {model && (
                    <span className="shrink-0 rounded bg-muted/70 px-1 py-px text-[9.5px] text-muted-foreground">
                      {model}
                    </span>
                  )}
                  {project && (
                    <span className="ml-auto shrink-0 truncate text-[10px] text-muted-foreground/70">
                      {project}
                    </span>
                  )}
                </div>
                {snippet && (
                  <p className="line-clamp-1 pl-4.5 text-[10.5px] text-muted-foreground">
                    {snippet}
                  </p>
                )}
              </li>
            )
          })}
          {items.length > 6 && (
            <li className="px-3 py-1 text-[10px] text-muted-foreground">
              +{items.length - 6} more chats
            </li>
          )}
        </ul>
      )}
    </div>
  )
}

function ReadChatToolCard({
  inp,
  out,
}: {
  inp: Record<string, unknown> | null
  out: Record<string, unknown> | null
}) {
  const threads = useChatStore((state) => state.threads)
  const openThread = (threadId: string) => {
    useChatStore.getState().setActiveThread(threadId)
  }
  const threadId = str(out, "threadId") ?? str(inp, "threadId")
  const thread = threadId ? threads.find((t) => t.id === threadId) : undefined
  const title = str(out, "title") ?? thread?.title ?? "Chat transcript"
  const messages = Array.isArray(out?.messages) ? out.messages : []
  const model = crossChatModelDisplayName(str(out, "modelId"))
  const providerLabel = crossChatProviderDisplayName(
    str(out, "providerKind"),
    null
  )
  const logo = crossChatSenderLogo(str(out, "providerKind"), providerLabel)
  const lastMsg =
    messages.length > 0 ? asRecord(messages[messages.length - 1]) : null
  const lastText = str(lastMsg, "text")

  return (
    <div
      data-slot="cross-chat-tool-preview"
      className="mt-1 mb-1.5 ml-[22px] overflow-hidden rounded-xl border border-border/60 bg-card/80 text-xs shadow-xs"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border/45 bg-muted/30 px-3 py-1.5">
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
          <MessagesSquareIcon className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        {threadId ? (
          <button
            type="button"
            onClick={() => openThread(threadId)}
            className="inline-flex max-w-[260px] min-w-0 cursor-pointer items-center gap-1 font-semibold text-foreground hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="truncate">{title}</span>
            <ArrowUpRightIcon className="size-3 shrink-0 opacity-65" />
          </button>
        ) : (
          <span className="truncate font-semibold text-foreground">
            {title}
          </span>
        )}
        {model && (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {model}
          </span>
        )}
        <span className="ml-auto text-[10px] text-muted-foreground tabular-nums">
          {messages.length}{" "}
          {messages.length === 1 ? "message read" : "messages read"}
        </span>
      </div>
      {lastText && (
        <p className="line-clamp-3 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
          {lastText}
        </p>
      )}
    </div>
  )
}

function ChatInboxToolCard({ out }: { out: Record<string, unknown> | null }) {
  const items = Array.isArray(out?.items) ? out.items : []
  return (
    <div
      data-slot="cross-chat-tool-preview"
      className="mt-1 mb-1.5 ml-[22px] overflow-hidden rounded-xl border border-border/60 bg-card/80 text-xs shadow-xs"
    >
      <div className="flex items-center justify-between border-b border-border/45 bg-muted/30 px-3 py-1.5 text-[10.5px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <InboxIcon className="size-3" />
          <span>Cross-chat inbox</span>
        </span>
        <span className="tabular-nums">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <div className="px-3 py-2 text-[11px] text-muted-foreground">
          No unread cross-chat messages.
        </div>
      ) : (
        <ul className="divide-y divide-border/35">
          {items.slice(0, 5).map((raw, idx) => {
            const item = asRecord(raw)
            if (!item) return null
            return (
              <li key={idx} className="px-3 py-1.5 text-[11px]">
                <span className="font-medium text-foreground">
                  {str(item, "fromTitle") ?? "Another chat"}:
                </span>{" "}
                <span className="text-muted-foreground">
                  {str(item, "content") ?? ""}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
