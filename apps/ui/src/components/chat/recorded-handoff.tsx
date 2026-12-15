import { useState } from "react"
import {
  BrainIcon,
  ChevronDownIcon,
  FileDiffIcon,
  FolderIcon,
  HistoryIcon,
  InfoIcon,
  UserRoundIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { formatTime } from "@/lib/format"
import type { RecordedHandoff, RecordedMessage } from "@/lib/recorded-handoff"
import type { ToolCallData } from "./tool-call-item"
import { ToolCallGroup } from "./tool-call-group"

function recordedCall(line: string, index: number): ToolCallData {
  // An excerpt is display data. Never take a fetchable output reference,
  // session ID or parent ID from the transcript.
  const id = "recorded-" + index
  try {
    const value = JSON.parse(line) as Record<string, unknown> | null
    if (value && typeof value.name === "string" && value.name.trim()) {
      return {
        id,
        name: value.name,
        input: value.input,
        output: value.output,
        state: typeof value.state === "string" ? value.state : undefined,
        error: typeof value.error === "string" ? value.error : undefined,
        durationMs:
          typeof value.durationMs === "number" ? value.durationMs : undefined,
      }
    }
  } catch {
    // Older checkpoints trim calls at a character limit, even mid-JSON.
  }
  return { id, name: "tool_call", input: line }
}

function MessageDetails({ message }: { message: RecordedMessage }) {
  const calls = message.calls.filter(
    (line) => !/^\[\d+ more tool calls omitted\]$/.test(line)
  )
  return (
    <>
      {message.reasoning && (
        <Collapsible>
          <CollapsibleTrigger className="handoff-detail">
            <BrainIcon />
            Reasoning
            <ChevronDownIcon />
          </CollapsibleTrigger>
          <div className="handoff-detail-body">
            <CollapsibleContent>{message.reasoning}</CollapsibleContent>
          </div>
        </Collapsible>
      )}
      {calls.length > 0 && (
        <ToolCallGroup tools={calls.map(recordedCall)} showGenericOutput />
      )}
      {message.calls.length > calls.length && (
        <span className="handoff-note">
          {message.calls.at(-1)?.slice(1, -1)}
        </span>
      )}
      {message.changes.length > 0 && (
        <Collapsible>
          <CollapsibleTrigger className="handoff-detail">
            <FileDiffIcon />
            File changes
            <ChevronDownIcon />
          </CollapsibleTrigger>
          <CollapsibleContent className="handoff-detail-body font-mono">
            {message.changes.join("\n")}
          </CollapsibleContent>
        </Collapsible>
      )}
    </>
  )
}

function ExcerptMessage({ message }: { message: RecordedMessage }) {
  const [whole, setWhole] = useState(false)
  const { role, timestamp, text } = message
  // A handoff can include replies from earlier providers. The excerpt
  // records the speaker's role, not the provider of each individual reply.
  const label = role === "USER" ? "You" : role[0] + role.slice(1).toLowerCase()
  const short = text.split("\n").slice(0, 5).join("\n").slice(0, 360).trimEnd()
  const validTime = timestamp && Number.isFinite(Date.parse(timestamp))
  return (
    <li className="handoff-entry">
      <span className="handoff-tick" aria-hidden="true">
        {role === "USER" ? <UserRoundIcon /> : <span />}
      </span>
      <div className="min-w-0">
        <div className="handoff-speaker">
          {label}
          {validTime && (
            <time
              dateTime={timestamp}
              title={new Date(timestamp).toLocaleString()}
            >
              {formatTime(timestamp)}
            </time>
          )}
        </div>
        {text && (
          <div dir="auto" className="handoff-entry-text">
            {whole || short === text ? text : short + "…"}
            {short !== text && (
              <Button
                variant="link"
                size="xs"
                aria-expanded={whole}
                onClick={() => setWhole(!whole)}
              >
                {whole ? "Show less" : "Read more"}
              </Button>
            )}
          </div>
        )}
        <MessageDetails message={message} />
      </div>
    </li>
  )
}

export function RecordedHandoffView({
  record,
  source,
}: {
  record: RecordedHandoff
  source: string
}) {
  const [all, setAll] = useState(false)
  const { messages, workspace, title, partial } = record
  const earlier = Math.max(0, messages.length - 3)
  const start = all ? 0 : earlier
  const folder = workspace?.split(/[\\/]/).filter(Boolean).at(-1)
  return (
    <>
      {(folder || title) && (
        <div className="handoff-project">
          {title && (
            <span dir="auto" title={title}>
              {title}
            </span>
          )}
          {folder && (
            <span title={workspace} aria-label={workspace}>
              <FolderIcon aria-hidden="true" />
              <span dir="auto">{folder}</span>
            </span>
          )}
        </div>
      )}
      <div className="handoff-note">
        <InfoIcon aria-hidden="true" />
        <span>
          {source} couldn’t summarize this chat.{" "}
          {partial
            ? "Only part of the conversation was saved here."
            : "The saved messages were used instead."}
        </span>
      </div>
      {earlier > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="handoff-earlier"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          <HistoryIcon aria-hidden="true" />
          {all
            ? "Hide earlier messages"
            : "Show " +
              earlier +
              " earlier " +
              (earlier === 1 ? "message" : "messages")}
        </Button>
      )}
      {!!messages.length && (
        <ol className="handoff-timeline">
          {messages.slice(start).map((message, i) => (
            <ExcerptMessage key={start + i} message={message} />
          ))}
        </ol>
      )}
      {!messages.length && (
        <span className="handoff-note">
          View the original to read the remaining excerpt.
        </span>
      )}
    </>
  )
}
