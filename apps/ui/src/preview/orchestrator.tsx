import { useEffect, useState } from "react"
import { FileGlyph } from "./patch-ui"
import {
  Check,
  ChevronRight,
  CircleDashed,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Network,
  Pause,
  Play,
  RotateCcw,
  Search,
  Server,
  UsersRound,
  Workflow,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { CodeBlock } from "./affect/code-block-clean"
import { ThinkingLoader } from "./affect/thinking-loader"
import { DotMark } from "./marks"
import { showStudio } from "./studio-store"
import { markSampleStatus, useDemo, useSampleId, type Example } from "./demo"

type Tool = { name: string; icon: LucideIcon; seconds: string; output: string }

const planning: Tool[] = [
  {
    name: "Read the Northwind brief",
    icon: FileText,
    seconds: "0.6",
    output: "Prioritize ingest, the client dashboard and the weekly update.",
  },
  {
    name: "Checked agent availability",
    icon: UsersRound,
    seconds: "0.7",
    output: "Builder, Reviewer, Writer and Ops are available.",
  },
  {
    name: "Assigned four tasks",
    icon: Workflow,
    seconds: "0.8",
    output:
      "The API migration can proceed alongside the three Northwind tasks.",
  },
]
const testing: Tool[] = [
  {
    name: "Read load-test-results.csv",
    icon: FileSpreadsheet,
    seconds: "0.4",
    output:
      "The first two loads passed. At 30,000 events per minute, latency exceeded the target.",
  },
  {
    name: "Compared the target latency",
    icon: Search,
    seconds: "0.7",
    output:
      "The target was 100 ms at the 95th percentile. The 20,000-event run measured 94 ms.",
  },
]
const staging: Tool[] = [
  {
    name: "Read ingest-design.md",
    icon: FileText,
    seconds: "1.2",
    output: "Each event needs a unique key so a retry never writes it twice.",
  },
  {
    name: "Checked the staging cluster",
    icon: Server,
    seconds: "1.3",
    output: "The sample cluster has enough capacity for a 20,000-event run.",
  },
  {
    name: "Compared Kafka, SQS and a Postgres queue",
    icon: Database,
    seconds: "1.3",
    output:
      "The existing Postgres queue met the target. No extra service is needed for this test.",
  },
]
const tasks = [
  {
    title: "Client dashboard",
    steps: [
      "Drawing the empty states",
      "Wiring the activity chart",
      "Checking the mobile layout",
    ],
  },
  {
    title: "API migration",
    steps: [
      "Moving our own apps",
      "Updating client examples",
      "Comparing response times",
      "Retiring the old endpoint",
    ],
  },
]
const files = [
  {
    name: "load-test-results.csv",
    title: "Load test results",
    content:
      "events_per_minute,p95_ms,error_rate_pct\n10000,61,0.01\n20000,94,0.02\n30000,163,0.12",
  },
  {
    name: "ingest-design.md",
    title: "Ingest pipeline",
    content:
      "# Ingest pipeline\n\n1. Accept events with a unique key.\n2. Add each new event to the Postgres queue.\n3. Retry failed writes using the same key.\n\n## Staging target\n\nKeep p95 latency below 100 ms at 20,000 events per minute.",
  },
]
const activeLabels = ["Running 3 tools in parallel"]
export function OrchestratorName({ time }: { time: string }) {
  return (
    <header className="orchestrator-name">
      <DotMark />
      Orchestrator <time>{time}</time>
    </header>
  )
}

function ToolList({
  tools,
  completed = tools.length,
}: {
  tools: Tool[]
  completed?: number
}) {
  return (
    <div className="orchestrator-tools">
      {tools.map(({ name, icon: Icon, seconds, output }, i) => {
        const done = i < completed
        return (
          <details key={name}>
            <summary data-done={done}>
              {done ? <Check /> : <CircleDashed />}
              <Icon />
              <span>{name}</span>
              <small>{seconds}s</small>
            </summary>
            <p>{done ? output : "Waiting for the sample result."}</p>
          </details>
        )
      })}
    </div>
  )
}

function FinishedCalls({ tools, time }: { tools: Tool[]; time: string }) {
  return (
    <details className="orchestrator-finished">
      <summary>
        <Check />
        Ran {tools.length} tools · {time}s <ChevronRight />
      </summary>
      <ToolList tools={tools} />
    </details>
  )
}

function Tasks() {
  return (
    <div className="orchestrator-tasks">
      {tasks.map(({ title, steps }) => (
        <details key={title}>
          <summary>
            <span
              className="task-meter"
              style={
                {
                  "--complete": 100 / steps.length + "%",
                } as React.CSSProperties
              }
            />
            <span>
              {title}
              <small>{steps[0]}</small>
            </span>
            <small>1/{steps.length}</small>
            <b />
          </summary>
          <ol>
            {steps.map((step, i) => (
              <li key={step}>
                {i === 0 ? <Check /> : <CircleDashed />}
                {step}
              </li>
            ))}
          </ol>
          <button onClick={() => showStudio("agents")}>
            View agents <ChevronRight />
          </button>
        </details>
      ))}
    </div>
  )
}

function OutputFiles() {
  const [file, preview] = useState<(typeof files)[number]>()
  return (
    <div className="orchestrator-files">
      {files.map((item) => (
        <button key={item.name} onClick={() => preview(item)}>
          <FileGlyph name={item.name} />
          {item.name}
        </button>
      ))}
      <Dialog
        open={!!file}
        onOpenChange={(open) => {
          if (!open) preview(undefined)
        }}
      >
        {file && (
          <DialogContent className="preview-dialog orchestrator-file">
            <DialogTitle>{file.title}</DialogTitle>
            <DialogDescription>Northwind · Sample file</DialogDescription>
            <CodeBlock
              filename={file.name}
              code={file.content}
              maxHeight="45vh"
              wrap
            />
            <Button size="sm" asChild>
              <a
                download={file.name}
                href={
                  "data:text/plain;charset=utf-8," +
                  encodeURIComponent(file.content)
                }
              >
                <Download />
                Download
              </a>
            </Button>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}

function ParallelCalls() {
  const chatId = useSampleId()
  const status = useDemo((s) =>
    chatId === null ? undefined : s.statuses[chatId]
  )
  const [completed, advance] = useState(() =>
    status === "approval" || status === "done" ? staging.length : 1
  )
  const paused = status === "paused"
  const done = completed === staging.length
  useEffect(() => {
    if (done || paused) return
    const timeout = setTimeout(
      () => {
        advance(completed + 1)
        if (chatId !== null && completed + 1 === staging.length)
          markSampleStatus(chatId, "approval")
      },
      completed === 1 ? 5500 : 2200
    )
    return () => clearTimeout(timeout)
  }, [completed, paused, done, chatId])
  const action = done
    ? "Replay parallel tools"
    : paused
      ? "Resume parallel tools"
      : "Pause parallel tools"
  return (
    <>
      <div className="parallel-progress" data-paused={paused}>
        {paused ? (
          <span role="status">Paused · {completed} of 3 tools finished</span>
        ) : (
          <ThinkingLoader
            phases={activeLabels}
            phase={0}
            size="sm"
            variant="plain"
            done={done}
            doneLabel="Ran 3 tools in parallel · 1.3s"
          />
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={action}
          title={action}
          onClick={() => {
            if (done) advance(0)
            if (chatId !== null)
              markSampleStatus(chatId, done || paused ? "working" : "paused")
          }}
        >
          {done ? <RotateCcw /> : paused ? <Play /> : <Pause />}
        </Button>
      </div>
      <ToolList tools={staging} completed={completed} />
      {done && (
        <p role="status">
          The staging checks passed. The current queue can handle the test load.
          {status === "approval" &&
            "I’ll need your approval before a deployment."}
        </p>
      )}
    </>
  )
}

export function OrchestratorThread({ chat }: { chat: Example }) {
  return (
    <>
      <div className="sample-question">{chat.prompt}</div>
      <article>
        <OrchestratorName time="2:06 AM" />
        <FinishedCalls tools={planning} time="2.1" />
        <p>{chat.result}</p>
        <Tasks />
      </article>
      <div className="sample-question">How did the ingest load test go?</div>
      <article>
        <OrchestratorName time="4:46 AM" />
        <FinishedCalls tools={testing} time="1.1" />
        <p>
          It passed. At 20k events a minute, p95 stayed under 100 ms and errors
          were at 0.02%. At 30k it starts to fall behind, well above Northwind’s
          usual peaks.
        </p>
        <OutputFiles />
      </article>
      <div className="sample-question">
        Good. Get ingest onto staging today and tell me what you need from me.
      </div>
      <article>
        <OrchestratorName time="5:55 AM" />
        <ParallelCalls />
      </article>
    </>
  )
}

export function OrchestratorLinks() {
  return (
    <div className="sample-replies">
      <button onClick={() => showStudio("agent-orchestration")}>
        <Network />
        Orchestration
      </button>
      <button onClick={() => showStudio("agents")}>
        <UsersRound />
        All agents
      </button>
      <button onClick={() => showStudio("ai-chat-workflow")}>
        <Workflow />
        Workflow chat
      </button>
    </div>
  )
}
