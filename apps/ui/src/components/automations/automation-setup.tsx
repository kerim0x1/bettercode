import { useEffect, useId, useMemo, useRef, useState } from "react"
import {
  ArrowUpLeftIcon,
  CalendarDaysIcon,
  CheckIcon,
  ChevronDownIcon,
  GitPullRequestIcon,
  LoaderCircleIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  SparklesIcon,
  WebhookIcon,
  XIcon,
} from "lucide-react"
import {
  AUTOMATION_LIMITS,
  type AutomationProposal,
  type ChatThread,
} from "@betterc0de/schema"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Textarea } from "@/components/ui/textarea"
import { useChatStore } from "@/lib/chat-store"
import { projectFolderName } from "@/lib/automations"
import { generateAutomationDraft } from "@/services/backend/automations-api"

type ContextChat = Pick<
  ChatThread,
  "id" | "title" | "projectName" | "projectPath"
>
export interface AutomationBrief {
  request: string
  chat: ContextChat | null
}

const examples = [
  {
    icon: CalendarDaysIcon,
    text: "Summarize yesterday’s commits every weekday at 9 AM.",
  },
  {
    icon: GitPullRequestIcon,
    text: "Every Friday at 3 PM, list open pull requests that need a review.",
  },
  {
    icon: WebhookIcon,
    text: "When a GitHub issue arrives by webhook, suggest labels and next steps.",
  },
]

function ChatPicker({
  chat,
  disabled,
  onChange,
}: {
  chat: ContextChat | null
  disabled: boolean
  onChange: (chat: ContextChat | null) => void
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState("")
  const threads = useChatStore((state) => state.threads)
  const choices = useMemo(() => {
    if (!open) return []
    const query = search.trim().toLowerCase()
    return threads
      .filter(
        (thread) =>
          (thread.messages.length ||
            thread.messageCount ||
            thread.lastMessage) &&
          [thread.title, thread.projectName, thread.projectPath].some((value) =>
            value.toLowerCase().includes(query)
          )
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 50)
  }, [threads, search, open])

  return (
    <div className="flex max-w-full min-w-0 items-center">
      <Popover
        open={open}
        onOpenChange={(value) => {
          setOpen(value)
          setSearch("")
        }}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            disabled={disabled}
            size="sm"
            variant={chat ? "secondary" : "ghost"}
            className="h-8 min-w-0 shrink gap-1.5 rounded-lg px-2 text-xs"
            title={chat?.title ?? "Choose a chat for context (optional)"}
          >
            {chat ? (
              <MessageSquareIcon aria-hidden="true" />
            ) : (
              <MessageSquarePlusIcon aria-hidden="true" />
            )}
            <span className="truncate">
              {chat ? chat.title || "Untitled chat" : "Add chat context"}
            </span>
            <ChevronDownIcon
              aria-hidden="true"
              className="size-3 text-muted-foreground"
            />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={7}
          collisionPadding={12}
          className="w-[min(22rem,calc(100vw-24px))] rounded-xl p-0"
          aria-label="Chat context"
        >
          <Command
            shouldFilter={false}
            className="rounded-xl"
            label="Choose a chat"
          >
            <CommandInput
              value={search}
              onValueChange={setSearch}
              placeholder="Search chats or projects…"
            />
            <CommandList className="mt-1 max-h-[min(18rem,40vh)]">
              <CommandEmpty>
                {search ? "No matching chats" : "No saved chats yet"}
              </CommandEmpty>
              {choices.map(({ id, title, projectName, projectPath }) => (
                <CommandItem
                  key={id}
                  value={id}
                  className="rounded-lg px-2"
                  onSelect={() => {
                    onChange({ id, title, projectName, projectPath })
                    setOpen(false)
                    setSearch("")
                  }}
                >
                  <MessageSquareIcon
                    aria-hidden="true"
                    className="text-muted-foreground"
                  />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate text-[13px]">
                      {title || "Untitled chat"}
                    </span>
                    <span className="truncate text-xs font-normal text-muted-foreground">
                      {projectName || projectFolderName(projectPath)}
                    </span>
                  </span>
                  {chat?.id === id && <CheckIcon aria-hidden="true" />}
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {chat && (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Remove chat context"
          disabled={disabled}
          onClick={() => onChange(null)}
        >
          <XIcon aria-hidden="true" />
        </Button>
      )}
    </div>
  )
}

export function AutomationSetup({
  previous,
  onContinue,
  onCancel,
}: {
  previous: AutomationBrief | null
  onContinue: (brief: AutomationBrief, proposal?: AutomationProposal) => void
  onCancel: () => void
}) {
  const [request, setRequest] = useState(previous?.request ?? "")
  const [chat, setChat] = useState(previous?.chat ?? null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const heading = useId()
  const hint = useId()
  const ready = !!request.trim() && !busy

  useEffect(() => {
    input.current?.focus()
    return () => pending.current?.abort()
  }, [])

  const generate = async () => {
    if (!ready || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError(null)
    try {
      const proposal = await generateAutomationDraft(
        {
          request: request.trim(),
          ...(chat ? { threadId: chat.id } : {}),
        },
        controller.signal
      )
      if (!controller.signal.aborted) onContinue({ request, chat }, proposal)
    } catch (reason) {
      if (!controller.signal.aborted)
        setError(
          reason instanceof Error
            ? reason.message
            : "Could not generate a draft. Try again."
        )
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null
        setBusy(false)
      }
    }
  }

  return (
    <form
      aria-labelledby={heading}
      className="mx-auto flex w-full max-w-[650px] flex-col gap-5 pt-[clamp(1rem,9vh,7rem)]"
      onSubmit={(event) => {
        event.preventDefault()
        void generate()
      }}
    >
      <header>
        <p className="mb-3 flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <span aria-current="step" className="text-foreground">
            1. Describe
          </span>
          <span aria-hidden="true" className="h-px w-6 bg-border" />
          2. Review
        </p>
        <h2 id={heading} className="text-2xl font-semibold tracking-tight">
          What do you want to automate?
        </h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {previous
            ? "Generate a new draft to replace your edits, or return to your current draft."
            : "Describe the task and when it should run. You’ll review the agent’s draft before saving."}
        </p>
      </header>

      <div>
        <div
          data-automation-composer=""
          className="rounded-2xl border border-border bg-card shadow-sm has-[textarea:focus-visible]:border-ring has-[textarea:focus-visible]:ring-2 has-[textarea:focus-visible]:ring-ring/15"
        >
          <Textarea
            ref={input}
            aria-labelledby={heading}
            aria-describedby={hint}
            placeholder="Every morning, check for failed builds and summarize what broke…"
            className="max-h-64 min-h-28 resize-none rounded-2xl border-0 bg-transparent px-4 py-4 text-sm leading-relaxed shadow-none focus-visible:ring-0 dark:bg-transparent"
            value={request}
            readOnly={busy}
            maxLength={AUTOMATION_LIMITS.maxRequestChars}
            onChange={(event) => {
              setRequest(event.target.value)
              setError(null)
            }}
            onKeyDown={(event) => {
              if (
                (event.metaKey || event.ctrlKey) &&
                event.key === "Enter" &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault()
                void generate()
              }
            }}
          />
          <div className="flex flex-col gap-2 p-2.5 pt-1 @[480px]/automation:flex-row @[480px]/automation:items-center @[480px]/automation:justify-between">
            <ChatPicker
              chat={chat}
              disabled={busy}
              onChange={(value) => {
                setChat(value)
                setError(null)
              }}
            />
            <Button
              type="submit"
              className="h-8 shrink-0 gap-1.5 rounded-lg px-3 text-xs"
              disabled={!ready}
              aria-busy={busy}
            >
              {busy ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="motion-safe:animate-spin"
                />
              ) : (
                <SparklesIcon aria-hidden="true" />
              )}
              {busy
                ? "Drafting…"
                : previous
                  ? "Generate new draft"
                  : "Generate draft"}
            </Button>
          </div>
        </div>
        <p
          role="status"
          id={hint}
          className="mt-2 px-1 text-xs leading-relaxed text-muted-foreground"
        >
          {busy
            ? "The agent is drafting the task and trigger…"
            : chat
              ? "Your model uses recent messages to draft the task. Each run starts in a fresh chat."
              : "Optionally add a chat to give the agent context."}
        </p>
        {error && (
          <p role="alert" className="mt-2 px-1 text-[13px] text-destructive">
            {error}
          </p>
        )}
      </div>

      {!request.trim() && (
        <div className="flex flex-col">
          <p className="mb-1 px-1 text-xs font-medium text-muted-foreground">
            Try an example
          </p>
          {examples.map(({ icon: Icon, text }) => (
            <Button
              key={text}
              type="button"
              variant="ghost"
              className="group h-auto w-full justify-start gap-2.5 rounded-lg px-1 py-2 text-left text-[13px] leading-5 font-normal whitespace-normal"
              onClick={() => {
                setRequest(text)
                setError(null)
                input.current?.focus()
              }}
            >
              <Icon
                aria-hidden="true"
                className="size-4 text-muted-foreground"
              />
              <span>{text}</span>
              <ArrowUpLeftIcon
                aria-hidden="true"
                className="ml-auto size-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
              />
            </Button>
          ))}
        </div>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-xs text-muted-foreground"
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-xs"
          disabled={busy}
          onClick={() => onContinue({ request, chat })}
        >
          {previous ? "Return to draft" : "Set up manually"}
        </Button>
      </footer>
    </form>
  )
}
