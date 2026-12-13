import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleCheck,
  Clock3,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Minus,
  PencilLine,
  Plus,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Delta, FileGlyph } from "./changes"
import {
  openPanel,
  reviewFile,
  showOverlay,
  showProjectPlan,
  stageFiles,
  useDemo,
  type Example,
} from "./demo"
import { changesFor, type Patch } from "./patches"
import { projectSteps } from "./workspace-data"

export function WorkspacePlan({ chat }: { chat: Example }) {
  const steps = projectSteps(chat)
  return (
    <>
      <div className="desk-heading">
        <h3>Implementation plan</h3>
        <button onClick={() => showProjectPlan(chat)}>
          <PencilLine /> Edit plan
        </button>
      </div>
      <div className="project-slab">
        <header className="plan-status">
          <div>
            <CircleCheck />
            Completed{" "}
            <span>
              <Clock3 />
              {chat.seconds}s
            </span>
          </div>
          <strong>{chat.title}</strong>
          <div className="step-count">
            {steps.map((step) => (
              <i key={step.id} />
            ))}
            <span>
              {steps.length} / {steps.length}
            </span>
          </div>
        </header>
        <div className="step-list">
          {steps.map((step) => (
            <button
              key={step.id}
              onClick={() =>
                openPanel(
                  step.view,
                  step.view === "Terminal"
                    ? undefined
                    : step.detail.split("/").pop()
                )
              }
            >
              <span>
                <Check />
              </span>
              <div>
                <small>
                  Step {step.id} <code>{step.tool}</code>
                </small>
                <strong>{step.label}</strong>
                <span>
                  {step.view === "Files"
                    ? "Read src/" + chat.read
                    : step.view === "Changes"
                      ? "Review changes in " + step.detail
                      : step.detail}
                </span>
              </div>
              <ChevronRight />
            </button>
          ))}
        </div>
      </div>
      <div className="desk-heading">
        <h3>Results</h3>
      </div>
      <div className="plan-results">
        <button onClick={() => openPanel("Changes")}>
          <FileDiff />2 files changed{" "}
          <Delta added={chat.additions} removed={chat.removed} />
          <ChevronRight />
        </button>
        <button onClick={() => openPanel("Terminal")}>
          <CircleCheck />
          12 tests passed <small>1.84s</small>
          <ChevronRight />
        </button>
      </div>
    </>
  )
}

function StageGroup({ items, staged }: { items: Patch[]; staged: boolean }) {
  const action = staged ? "Unstage" : "Stage"
  const Icon = staged ? Minus : Plus
  if (!items.length) return null
  return (
    <section>
      <div className="desk-heading">
        <h3>
          {staged ? "Staged" : "Changes"} <small>{items.length}</small>
        </h3>
        <button
          onClick={() =>
            stageFiles(
              items.map((f) => f.path),
              !staged
            )
          }
        >
          <Icon />
          {action} all
        </button>
      </div>
      <div className="stage-files">
        {items.map((file) => (
          <div key={file.path}>
            <button onClick={() => reviewFile(file.name)}>
              <FileGlyph name={file.path} />
              <span className="patch-name">{file.name}</span>
              <Delta {...file} />
            </button>
            <Button
              size="icon-xs"
              variant="ghost"
              title={action + " " + file.name}
              aria-label={action + " " + file.name}
              onClick={() => stageFiles([file.path], !staged)}
            >
              <Icon />
            </Button>
          </div>
        ))}
      </div>
    </section>
  )
}

const history = [
  {
    name: "Connect the analytics store",
    id: "22cfd03",
    time: "18m",
    files: "src/analytics.ts, src/App.tsx",
  },
  {
    name: "Set up the Pulse layout",
    id: "7f35ba1",
    time: "1h",
    files: "src/main.tsx, src/App.tsx, index.html",
  },
  {
    name: "Initialize the project",
    id: "0cde248",
    time: "2h",
    files: "package.json, tsconfig.json, README.md",
  },
]
export function WorkspaceGit({ chat }: { chat: Example }) {
  const files = changesFor(chat)
  const staged = useDemo((s) => s.staged)
  const ready = files.filter((f) => staged.includes(f.path))
  return (
    <>
      <div className="desk-heading">
        <h3>
          Source control <small>Demo</small>
        </h3>
        <button onClick={() => showOverlay("Pull requests")}>
          <GitPullRequest /> Pull requests <ArrowUpRight />
        </button>
      </div>
      <div className="project-slab">
        <header className="git-status">
          <div>
            <GitBranch />
            <strong>feat/{chat.test}</strong>
            <ArrowRight />
            main
          </div>
          <button onClick={() => openPanel("Changes")}>
            <span>
              {ready.length} of {files.length} files staged
            </span>
            <Delta added={chat.additions} removed={chat.removed} />
            <ChevronRight />
          </button>
        </header>
      </div>
      <StageGroup items={ready} staged />
      <StageGroup
        items={files.filter((f) => !staged.includes(f.path))}
        staged={false}
      />
      <div className="desk-heading">
        <h3>Recent commits</h3>
      </div>
      <div className="git-history">
        {history.map((item) => (
          <details key={item.id}>
            <summary>
              <GitCommitHorizontal />
              <span>
                {item.name}
                <small>
                  <code>{item.id}</code> · You
                </small>
              </span>
              <time>{item.time}</time>
              <ChevronRight />
            </summary>
            <p>{item.files}</p>
          </details>
        ))}
      </div>
    </>
  )
}
