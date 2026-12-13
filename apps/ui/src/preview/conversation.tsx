import { lazy, Suspense, useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { AssistantResponse } from "@/components/chat/assistant-response"
import { AnswerMark, answerIdentity } from "@/components/chat/answer-heading"
import { StatusPing } from "./status-ping"
import { fleetTeam, useFleet } from "./fleet-data"
import {
  ArrowUpRight,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileDiff,
  Files,
  Globe,
  Layers,
  ListChecks,
  ListOrdered,
  Workflow,
  MessageSquare,
  Network,
  Play,
  RotateCcw,
  Search,
  SquareTerminal,
  type LucideIcon,
} from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Changes } from "./changes"
import { AnswerActions, ResearchAnswer } from "./answer"
import { SampleMenu } from "./sidebar"
import { ThinkingState } from "@/components/chat/thinking-state"
import {
  OrchestratorThread,
  OrchestratorName,
  OrchestratorLinks,
} from "./orchestrator"
import {
  addTurn,
  openFleetChat,
  markSampleStatus,
  replaySample,
  openPanel,
  showAgents,
  showDirectory,
  showOverlay,
  useDemo,
  useSampleId,
  type Example,
} from "./demo"

const FleetThread = lazy(() => import("./fleet-task"))

export function Title({ chat }: { chat: Example }) {
  const id = useSampleId()
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button className="demo-heading" type="button" aria-label="Chat menu">
          {chat.fleetTask ? <Network /> : <MessageSquare />}
          <span>{chat.title}</span>
          <ChevronDown />
        </button>
      </DropdownMenuTrigger>
      {id !== null && <SampleMenu id={id} />}
    </DropdownMenu>
  )
}

function Tools({ chat, again }: { chat: Example; again: () => void }) {
  const calls: [LucideIcon, string, string, string][] = [
    [
      Search,
      "Searched",
      "Project files",
      "Found " + chat.read + " and 3 related components in src/.",
    ],
    [
      Files,
      "Read",
      chat.read,
      "Checked how Pulse loads the current date range and model totals.",
    ],
    [Braces, "Edited", "2 files", ""],
    [
      SquareTerminal,
      "Ran",
      "npm test -- " + chat.test,
      "12 tests passed · 2 suites · 1.84s",
    ],
  ]
  return (
    <div className="demo-tools">
      <details open className="tool-group">
        <summary>
          <ListChecks />4 steps completed <ChevronDown />
        </summary>
        <div className="call-rows">
          {calls.map(([Icon, name, label, detail], i) => (
            <details key={name}>
              <summary>
                <Icon />
                <span>{name}</span>
                <code>{label}</code>
                <Check />
                <ChevronRight />
              </summary>
              {i === 2 ? <Changes chat={chat} /> : <p>{detail}</p>}
            </details>
          ))}
        </div>
      </details>
      <button
        className="replay"
        onClick={again}
        title="Replay demo"
        aria-label="Replay demo"
      >
        <RotateCcw />
      </button>
    </div>
  )
}
const phases = [
  "Thinking",
  "Exploring project files",
  "Applying edits",
  "Running tests",
]
function SampleDecision({ chat, id }: { chat: Example; id: number }) {
  const status = useDemo((s) => s.statuses[id])
  if (status !== "question" && status !== "approval") return null
  const question = status === "question"
  const message = question
    ? "Should I include the estimated API cost in each CSV row?"
    : chat.orchestrator
      ? "Allow the demo agent to deploy to staging?"
      : "Allow the demo agent to publish the onboarding preview?"
  const decide = (yes: boolean) => {
    markSampleStatus(id, "done")
    const choice = question
      ? yes
        ? "Include API costs"
        : "Keep tokens only"
      : yes
        ? "Approve demo"
        : "Decline"
    const result = question
      ? yes
        ? "The sample export now includes an estimated cost column."
        : "I kept the sample export limited to dates, models and tokens."
      : yes
        ? "Approved in this demo. Nothing was published externally."
        : "I’ll leave the preview unpublished."
    addTurn(choice, result)
  }
  return (
    <div className="sample-decision">
      <strong>
        {!question && <StatusPing status="approval" />}
        {question ? "Question" : "Approval needed"}
      </strong>
      <p>{message}</p>
      <div>
        <Button size="xs" onClick={() => decide(true)}>
          {question ? "Include API costs" : "Approve demo"}
        </Button>
        <Button size="xs" variant="outline" onClick={() => decide(false)}>
          {question ? "Keep tokens only" : "Decline"}
        </Button>
      </div>
    </div>
  )
}

export function Conversation({ chat }: { chat: Example }) {
  const id = useSampleId()
  const turns = useDemo((s) => (id === null ? undefined : s.turns[id]))
  const step = useDemo((s) =>
    id === null ? phases.length : (s.replays[id] ?? phases.length)
  )
  const startedAt = useDemo((s) =>
    id === null ? undefined : s.runningSince[id]
  )
  const pending = useDemo(
    (s) =>
      id !== null &&
      (s.statuses[id] === "question" || s.statuses[id] === "approval")
  )
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (
      (turns?.length || (pending && step === phases.length)) &&
      container.current
    )
      container.current.scrollTop = container.current.scrollHeight
  }, [turns, pending, step])
  return (
    <div
      ref={container}
      data-demo-transcript=""
      data-orchestrator={chat.orchestrator}
    >
      <div className="demo-feed">
        {chat.fleetTask ? (
          <Suspense fallback={null}>
            <FleetThread taskId={chat.fleetTask} />
          </Suspense>
        ) : chat.orchestrator ? (
          <OrchestratorThread chat={chat} />
        ) : chat.research ? (
          <ResearchAnswer chat={chat} />
        ) : (
          <>
            <div className="sample-question">{chat.prompt}</div>
            <article>
              <div className="answer-name">
                {chat.dialogue ? (
                  <AnswerMark
                    logo={answerIdentity({ providerKind: "codex" }).logo}
                  />
                ) : (
                  <Layers />
                )}
                {chat.dialogue ? "Codex" : "Agent"} <span>Demo</span>
                {!chat.draft && (
                  <button
                    onClick={() => showOverlay("Agents")}
                    aria-label="Agent overview"
                  >
                    <Clock3 />
                    3 agents · 13 tool calls <ArrowUpRight />
                  </button>
                )}
              </div>
              {!chat.draft && (
                <div className="demo-thinking">
                  <ThinkingState
                    active={step < phases.length}
                    startedAt={startedAt}
                    durationMs={step < phases.length ? 0 : chat.seconds * 1000}
                    steps={phases
                      .slice(1, step + 1)
                      .map((label, index) =>
                        index === 0 ? { label, detail: chat.note } : { label }
                      )}
                  />
                  {step < phases.length && (
                    <button
                      type="button"
                      onClick={() => id !== null && replaySample(id, 0)}
                    >
                      Skip
                    </button>
                  )}
                </div>
              )}
              {step >= phases.length && (
                <>
                  {!chat.draft && (
                    <Tools
                      chat={chat}
                      again={() =>
                        id !== null && replaySample(id, phases.length)
                      }
                    />
                  )}
                  {chat.dialogue ? (
                    <AssistantResponse providerKind="codex">
                      {chat.result}
                    </AssistantResponse>
                  ) : (
                    <p>{chat.result}</p>
                  )}
                  {!chat.draft && <Changes chat={chat} summary />}
                  <AnswerActions text={chat.result} />
                </>
              )}
            </article>
          </>
        )}
        {id !== null && step >= phases.length && (
          <SampleDecision chat={chat} id={id} />
        )}
        {turns?.map((t, index) => (
          <div className="extra-turn" key={index}>
            <div className="sample-question">{t.question}</div>
            <article>
              {chat.orchestrator ? (
                <OrchestratorName time="Now" />
              ) : (
                <div className="answer-name">
                  <Layers />
                  {chat.fleetTask ? chat.title : "Agent"}
                  <span>Demo</span>
                </div>
              )}
              <p>{t.answer}</p>
              <AnswerActions text={t.answer} />
            </article>
          </div>
        ))}
      </div>
    </div>
  )
}

function FleetLinks({ id }: { id: string }) {
  const lead = useFleet((s) => fleetTeam(s.agents, id))
  return (
    <div className="sample-replies">
      {lead && lead.id !== id && (
        <button
          onClick={() => openFleetChat(lead.id)}
          title="Open orchestrator chat"
        >
          <Layers /> {lead.name}
        </button>
      )}
      <button onClick={() => showDirectory("fleet")}>
        <Network /> Fleet overview
      </button>
    </div>
  )
}

export function QuickReplies({ chat }: { chat: Example }) {
  if (chat.fleetTask) return <FleetLinks id={chat.fleetTask} />
  if (chat.orchestrator) return <OrchestratorLinks />
  if (chat.research)
    return (
      <div className="sample-replies">
        <button onClick={() => showAgents("Activity")}>
          <Workflow />
          Activity
        </button>
        <button onClick={() => showAgents("Plan")}>
          <ListOrdered />
          Plan
        </button>
        <button onClick={() => showAgents("Queue")}>
          <ListChecks />
          Queue
        </button>
        <button onClick={() => showAgents("Loop")}>
          <RotateCcw />
          Agent loop
        </button>
      </div>
    )
  return (
    <div className="sample-replies">
      <button onClick={() => openPanel("Changes")}>
        <FileDiff />
        Review changes
      </button>
      <button
        onClick={() => {
          addTurn(
            "Run the tests",
            "All 12 sample tests passed across 2 suites. The terminal shows the output for npm test -- " +
              chat.test +
              "."
          )
          openPanel("Terminal")
        }}
      >
        <Play />
        Run tests
      </button>
      <button onClick={() => openPanel("Browser")}>
        <Globe />
        Open preview
      </button>
    </div>
  )
}
