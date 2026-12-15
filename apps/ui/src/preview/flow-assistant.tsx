import { useEffect, useRef, useState } from "react"
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  History,
  Plug,
  Plus,
  SquarePen,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { DotMark } from "./marks"
import { showIntegrations } from "./studio-store"
import { flows, type FlowType, type NodeInfo } from "./flow-data"

export function ResolveHubSpot({
  skip,
  compact = false,
}: {
  skip: () => void
  compact?: boolean
}) {
  return (
    <div className="resolve-hub">
      <Button size="xs" onClick={() => showIntegrations("HubSpot")}>
        <Plug />
        {compact ? "Connect" : "Connect HubSpot"}
      </Button>
      <Button variant="outline" size="xs" onClick={skip}>
        {compact ? "Skip" : "Skip the pipeline"}
      </Button>
    </div>
  )
}

type AssistantProps = {
  page: FlowType
  items: NodeInfo[]
  blocked: boolean
  skipped: boolean
  status: string
  skip: () => void
  focus: (i: number) => void
  restart: () => void
  next: () => void
  open: boolean
  close: () => void
}
type Turn = { message: string; reply: string }
const models = ["Auto", "Claude", "Codex", "AGY · Gemini"]
export function FlowAssistant({
  page,
  items,
  blocked,
  skipped,
  skip,
  status,
  focus,
  restart,
  next,
  open,
  close,
}: AssistantProps) {
  const [messages, append] = useState<Turn[]>([])
  const [draft, write] = useState("")
  const [model, choose] = useState(models[0]!)
  const feed = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const board = page === "ai-chat-agents"
  useEffect(() => {
    const el = feed.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages])
  function send() {
    const message = draft.trim()
    if (!message) return
    const prompt = message.toLowerCase()
    const match = items.findIndex((n) => prompt.includes(n.name.toLowerCase()))
    let reply = ""
    if (blocked && prompt.includes("skip")) {
      skip()
      reply =
        "I’ll omit the pipeline and keep the forecast slide out of the report."
    } else if (blocked && prompt.includes("connect")) {
      showIntegrations("HubSpot")
      reply = "Choose Connect demo in Integrations to continue."
    } else if (/^(run|start|restart|replay)\b/.test(prompt)) {
      restart()
      reply = blocked
        ? "Research still needs access to HubSpot."
        : "I restarted the run using sample data."
    } else if (match !== -1) {
      focus(match)
      reply =
        "I opened " + items[match]!.name + ". " + items[match]!.detail + "."
    } else
      reply = blocked
        ? "Research is waiting for HubSpot. Connect it or type “skip” to leave out the forecast."
        : flows[page] +
          " · " +
          status +
          ". Ask me to open a step by name or type “run” to replay the demo."
    append((list) => [...list, { message, reply }])
    write("")
  }
  return (
    <aside className="flow-assistant" hidden={!open}>
      <header>
        <span className="node-glyph">
          <DotMark tone={2} />
        </span>
        Assistant
        <Button
          variant="ghost"
          size="icon-xs"
          title="Other example"
          aria-label="Other example"
          onClick={next}
        >
          <History />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          title="Clear follow-ups"
          aria-label="Clear follow-ups"
          onClick={() => {
            append([])
            write("")
            field.current?.focus()
          }}
        >
          <SquarePen />
        </Button>
        <Button
          className="assistant-dismiss"
          size="icon-xs"
          variant="ghost"
          aria-label="Close assistant"
          onClick={close}
        >
          <X />
        </Button>
      </header>
      <div ref={feed} className="flow-messages">
        <p className="flow-prompt">
          {board
            ? "Prepare the Q4 board report and send it to the board."
            : "Every Monday, turn the ideas from my Content calendar sheet into Instagram posts and schedule them across the week."}
        </p>
        {board ? (
          <>
            <p>
              On it. Research gathers the figures, Analyst builds charts, Writer
              drafts the slides and Publisher checks the report. I’ll flag
              anything that needs your input.
            </p>
            {blocked ? (
              <>
                <p>
                  Research needs the Q4 pipeline for the forecast slide. HubSpot
                  isn’t connected yet.
                </p>
                <div className="flow-notice">
                  <button onClick={() => focus(1)}>
                    <DotMark tone={2} /> Research <ArrowUpRight />
                  </button>
                  <strong>HubSpot isn’t connected</strong>
                  <ResolveHubSpot skip={skip} />
                </div>
              </>
            ) : (
              <p>
                {skipped
                  ? "I’ll leave out the forecast slide."
                  : "HubSpot is connected in this preview."}{" "}
                {status === "Done"
                  ? "The demo report is ready. Nothing was sent."
                  : "You can follow each agent on the canvas."}
              </p>
            )}
          </>
        ) : (
          <>
            <p>
              On it. <strong>Ingest</strong> reads the sheet every Monday. Rows
              missing a brief go to <strong>Follow-up</strong> for an email
              draft.
            </p>
            <p>
              <strong>Generate</strong> writes and checks each post. Approved
              posts go to <strong>Schedule</strong> with a date. Anything that
              fails goes to <strong>Review</strong> in Slack.
            </p>
            <p>
              Built seven steps. I’ll test with <strong>sample rows</strong> so
              the original sheet stays unchanged.
            </p>
          </>
        )}
        {messages.map((turn, i) => (
          <div key={i}>
            <p className="flow-prompt">{turn.message}</p>
            <p>{turn.reply}</p>
          </div>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <textarea
          ref={field}
          value={draft}
          aria-label="Ask the workflow assistant"
          rows={2}
          placeholder="Ask about a step or type “run”…"
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault()
              send()
            }
          }}
        />
        <div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label="Quick actions">
                <Plus />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="preview-menu">
              <DropdownMenuItem onSelect={() => showIntegrations()}>
                <Plug />
                Integrations
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={restart}>
                <History />
                Replay demo
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <small>Demo</small>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                aria-label="Workflow assistant model"
              >
                {model}
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="preview-menu">
              {models.map((m) => (
                <DropdownMenuItem key={m} onSelect={() => choose(m)}>
                  {m}
                  {model === m && <Check />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            size="icon-xs"
            type="submit"
            disabled={!draft.trim()}
            aria-label="Send to assistant"
          >
            <ArrowUp />
          </Button>
        </div>
      </form>
    </aside>
  )
}
