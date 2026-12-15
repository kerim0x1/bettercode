import { useEffect, useRef, useState } from "react"
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  GitBranch,
  Maximize2,
  RotateCw,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  examples,
  openPanel,
  sampleWorkspace,
  useDemo,
  type Example,
} from "./demo"
import { changesFor } from "./patches"

type Entry = {
  command: string
  output: string
  elapsed?: string
  link?: boolean
  unknown?: boolean
}

function result(command: string, chat: Example, staged: string[]): Entry {
  if (command === "npm test" || command === "npm test -- " + chat.test) {
    return { command, output: "12 tests passed", elapsed: "1.84s" }
  }
  switch (command) {
    case "npm run dev":
      return {
        command,
        output: "http://localhost:3000/",
        link: true,
        elapsed: "264ms",
      }
    case "git status":
      return {
        command,
        output: [
          "On branch " + sampleWorkspace(chat).branch,
          ...changesFor(chat).map(
            (f) =>
              (staged.includes(f.path) ? "Staged    " : "Modified  ") + f.path
          ),
        ].join("\n"),
      }
    case "ls":
      return {
        command,
        output:
          "src/  tests/  index.html  package.json  tsconfig.json  README.md",
      }
    case "pwd": {
      const workspace = sampleWorkspace(chat)
      return {
        command,
        output: workspace.worktreePath ?? workspace.projectPath,
      }
    }
    case "help":
      return {
        command,
        output: "ls   pwd   npm test   npm run dev   git status   clear",
      }
    default:
      return {
        command,
        output: "Demo shell · type help for sample commands",
        unknown: true,
      }
  }
}

export function Terminal({
  chat = examples[0]!,
  full = false,
  close,
}: {
  chat?: Example
  full?: boolean
  close: () => void
}) {
  const workspace = sampleWorkspace(chat)
  const staged = useDemo((s) => s.staged)
  const initial = () =>
    ["npm test -- " + chat.test, "npm run dev"].map((cmd) =>
      result(cmd, chat, staged)
    )
  const [lines, write] = useState(initial)
  const [history, remember] = useState(() => lines.map((l) => l.command))
  const [cursor, seek] = useState(0)
  const [input, edit] = useState("")
  const field = useRef<HTMLInputElement>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = end.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines, full])
  function submit(command: string) {
    if (!command) return
    edit("")
    seek(0)
    remember([...history, command])
    write(command === "clear" ? [] : [...lines, result(command, chat, staged)])
    field.current?.focus()
  }
  return (
    <section data-sample-terminal={full ? "full" : "dock"}>
      <header>
        {full ? (
          <strong>{workspace.worktreePath ?? workspace.projectPath}</strong>
        ) : (
          <>
            <SquareTerminal />
            Terminal
          </>
        )}
        <small>Demo</small>
        <span />
        <Button
          aria-label="Reset terminal"
          title="Reset terminal"
          variant="ghost"
          size="icon-xs"
          onClick={() => {
            write(initial())
            edit("")
            seek(0)
            remember(initial().map((l) => l.command))
          }}
        >
          <RotateCw />
        </Button>
        <Button
          aria-label="Clear terminal"
          title="Clear terminal"
          variant="ghost"
          size="icon-xs"
          onClick={() => write([])}
        >
          <Trash2 />
        </Button>
        {!full && (
          <Button
            aria-label="Expand terminal"
            title="Expand terminal"
            variant="ghost"
            size="icon-xs"
            onClick={() => openPanel("Terminal")}
          >
            <Maximize2 />
          </Button>
        )}
        <Button
          aria-label="Close terminal"
          title="Close terminal"
          variant="ghost"
          size="icon-xs"
          onClick={close}
        >
          <X />
        </Button>
      </header>
      {full && (
        <div className="shell-path">
          <button onClick={() => openPanel("Git")}>
            <GitBranch />
            {workspace.branch}
          </button>
        </div>
      )}
      <div className="log" ref={end} role="log" aria-label="Command output">
        {lines.map((l, i) => (
          <div key={i} className="command-block">
            <div>
              <ChevronRight />
              <strong>{l.command}</strong>
              <time>{l.elapsed}</time>
            </div>
            {l.link ? (
              <button onClick={() => openPanel("Browser")}>
                <i />
                {l.output}
                <ArrowUpRight />
              </button>
            ) : (
              <div data-unknown={l.unknown}>
                {l.elapsed ? <Check /> : null}
                {l.output}
              </div>
            )}
          </div>
        ))}
      </div>
      {full && (
        <div className="quick-commands">
          {["npm test", "git status", "ls", "help"].map((command) => (
            <button key={command} onClick={() => submit(command)}>
              {command}
            </button>
          ))}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit(input.trim())
        }}
      >
        <ChevronRight />
        <input
          value={input}
          ref={field}
          onChange={(e) => {
            edit(e.target.value)
            seek(0)
          }}
          onKeyDown={(e) => {
            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return
            e.preventDefault()
            const next = Math.max(
              0,
              Math.min(history.length, cursor + (e.key === "ArrowUp" ? 1 : -1))
            )
            seek(next)
            edit(next ? (history.at(-next) ?? "") : "")
          }}
          aria-label="Demo terminal command"
          placeholder="Type a command…"
          spellCheck={false}
          autoComplete="off"
        />
        <button type="submit" disabled={!input.trim()} aria-label="Run command">
          <span>↵</span>
        </button>
      </form>
    </section>
  )
}
