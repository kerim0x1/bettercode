import { Button as AffectButton } from "./affect/button"
import { useId, useState } from "react"
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleCheck,
  Columns2,
  Copy,
  FileDiff,
  GitBranch,
  List,
  Maximize2,
  WrapText,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "./affect/checkbox"
import { DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { copyText } from "@/lib/clipboard"
import {
  examples,
  markReviewed,
  openPanel,
  reviewFile,
  showOverlay,
  useDemo,
  type Example,
} from "./demo"
import { changesFor, diffLines, type Patch } from "./patches"

export function Delta({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="patch-delta">
      <span>+{added}</span>
      <span>−{removed}</span>
    </span>
  )
}
export function FileGlyph({ name }: { name: string }) {
  return (
    <span aria-hidden className="patch-glyph" data-jsx={name.endsWith("tsx")}>
      {name.endsWith("tsx")
        ? "TSX"
        : name.endsWith(".json")
          ? "{ }"
          : name.endsWith(".md")
            ? "MD"
            : name.endsWith(".html")
              ? "<>"
              : "TS"}
    </span>
  )
}
export function Changes({
  chat,
  summary = false,
}: {
  chat: Example
  summary?: boolean
}) {
  const files = changesFor(chat)
  const reviewed = useDemo((s) => s.reviewed)
  const done = files.filter((f) => reviewed.includes(f.path)).length
  return (
    <div className="patch-summary" data-summary={summary}>
      {summary && (
        <div className="patch-title">
          <FileDiff /> {files.length} files changed{" "}
          <Delta added={chat.additions} removed={chat.removed} />
          <Button
            size="xs"
            variant="ghost"
            onClick={() => openPanel("Changes")}
          >
            Review <ArrowUpRight />
          </Button>
        </div>
      )}
      <div className="patch-list">
        {files.map((file) => (
          <button key={file.name} onClick={() => reviewFile(file.name)}>
            <FileGlyph name={file.name} />
            <span className="patch-name">{file.name}</span>
            {reviewed.includes(file.path) && (
              <CircleCheck aria-label="Reviewed" />
            )}
            <Delta {...file} />
            <ChevronRight />
          </button>
        ))}
      </div>
      {summary && (
        <div className="patch-status">
          <CircleCheck />
          12 tests passed{" "}
          <span>
            {done} / {files.length} reviewed
          </span>
        </div>
      )}
    </div>
  )
}

type Line = ReturnType<typeof diffLines>[number]
export function Syntax({ text }: { text: string }) {
  return (
    <code>
      {text
        .split(
          /(\b(?:const|function|return|import|from|export|type|interface)\b|"[^"]*"|\b\d+\b)/g
        )
        .map((token, i) => (i % 2 ? <em key={i}>{token}</em> : token))}
    </code>
  )
}
function CodeLine({ line, side }: { line?: Line; side?: "oldNo" | "newNo" }) {
  if (!line) return <div className="patch-line" data-type="empty" />
  return (
    <div className="patch-line" data-type={line.type}>
      {side ? (
        <span>{line[side]}</span>
      ) : (
        <>
          <span>{line.oldNo}</span>
          <span>{line.newNo}</span>
        </>
      )}
      <b>{line.type === "add" ? "+" : line.type === "remove" ? "−" : " "}</b>
      <Syntax text={line.text} />
    </div>
  )
}
function CodeExcerpt({ file, split }: { file: Patch; split: boolean }) {
  const lines = diffLines(file)
  const removed = lines.filter((l) => l.type === "remove")
  const added = lines.filter((l) => l.type === "add")
  return (
    <div className="patch-excerpt" data-split={split}>
      {split && (
        <div className="patch-sides">
          <span>Before</span>
          <span>After</span>
        </div>
      )}
      {lines.map((l, i) => {
        if (!split) return <CodeLine line={l} key={i} />
        if (l.type === "context")
          return (
            <div className="patch-pair" key={i}>
              <CodeLine line={l} side="oldNo" />
              <CodeLine line={l} side="newNo" />
            </div>
          )
        if (l !== removed[0]) return null
        return Array.from(
          { length: Math.max(removed.length, added.length) },
          (_, k) => (
            <div className="patch-pair" key={k}>
              <CodeLine line={removed[k]} side="oldNo" />
              <CodeLine line={added[k]} side="newNo" />
            </div>
          )
        )
      })}
    </div>
  )
}

function PatchCard({
  file,
  expanded,
  toggle,
  split,
}: {
  file: Patch
  expanded: boolean
  toggle: () => void
  split: boolean
}) {
  const id = useId()
  const [copied, confirm] = useState(false)
  const done = useDemo((s) => s.reviewed.includes(file.path))
  return (
    <section className="patch-card">
      <div className="patch-actions">
        <button
          className="patch-toggle"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={toggle}
        >
          {expanded ? <ChevronDown /> : <ChevronRight />}
          <FileGlyph name={file.name} />
          <span className="patch-name" title={file.path}>
            {file.name}
          </span>
          <Delta {...file} />
        </button>
        <Checkbox
          checked={done}
          aria-label={"Reviewed " + file.name}
          title="Mark as reviewed"
          onChange={(e) => markReviewed([file.path], e.currentTarget.checked)}
        />
      </div>
      <div hidden={!expanded} id={id}>
        <div className="patch-location">
          <button
            title="Open file preview"
            onClick={() => openPanel("Files", file.name)}
          >
            {file.path} <ArrowUpRight />
          </button>{" "}
          <small>Excerpt</small>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={"Copy path for " + file.name}
            title={copied ? "Copied" : "Copy path"}
            onClick={async () => {
              if (await copyText(file.path)) {
                confirm(true)
                setTimeout(() => confirm(false), 1300)
              }
            }}
          >
            {copied ? <Check /> : <Copy />}
          </Button>
        </div>
        <CodeExcerpt file={file} split={split} />
      </div>
    </section>
  )
}

export function ReviewDialog() {
  const chat = useDemo((s) => s.examples[s.id ?? 0] ?? examples[0]!)
  return (
    <>
      <DialogTitle>Review changes</DialogTitle>
      <DialogDescription>
        Pulse · {chat.research || chat.draft ? examples[0]!.title : chat.title}{" "}
        · Demo
      </DialogDescription>
      <Review chat={chat} wide />
    </>
  )
}

export function Review({
  chat,
  wide = false,
}: {
  chat: Example
  wide?: boolean
}) {
  const files = changesFor(chat)
  const reviewed = useDemo((s) => s.reviewed)
  const focused = useDemo((s) => s.focusedFile)
  const [expanded, setExpanded] = useState(() =>
    wide && !focused ? files.map((f) => f.name) : [focused ?? files[0]!.name]
  )
  const [split, compare] = useState(wide)
  const [wrap, wrapLines] = useState(true)
  const done = files.filter((file) => reviewed.includes(file.path)).length
  const complete = done === files.length
  const all = expanded.length === files.length
  return (
    <div className="review-surface" data-wide={wide} data-wrap={wrap}>
      <div className="review-tools">
        <span className="review-branch">
          <GitBranch />
          feat/{chat.test}
          <ArrowRight />
          main
        </span>
        <div className="review-mode" role="group" aria-label="Diff view">
          <Button
            variant="ghost"
            size="xs"
            aria-pressed={!split}
            onClick={() => compare(false)}
          >
            <List />
            Unified
          </Button>
          <Button
            variant="ghost"
            size="xs"
            aria-pressed={split}
            onClick={() => compare(true)}
          >
            <Columns2 />
            Split
          </Button>
        </div>
        {!wide && (
          <Button
            variant="ghost"
            size="icon-xs"
            title="Expand review"
            aria-label="Expand review"
            onClick={() => showOverlay("Review")}
          >
            <Maximize2 />
          </Button>
        )}
      </div>
      <div className="review-head">
        <strong>{files.length} files</strong>
        <Delta added={chat.additions} removed={chat.removed} />
        <span
          className="review-meter"
          style={
            {
              "--patch-ratio":
                (chat.additions / (chat.additions + chat.removed)) * 100 + "%",
            } as React.CSSProperties
          }
        />
        <Button
          variant="ghost"
          size="icon-xs"
          aria-pressed={wrap}
          title="Wrap lines"
          aria-label="Wrap lines"
          onClick={() => wrapLines(!wrap)}
        >
          <WrapText />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={all ? "Collapse all" : "Expand all"}
          title={all ? "Collapse all" : "Expand all"}
          onClick={() => setExpanded(all ? [] : files.map((f) => f.name))}
        >
          {all ? <ChevronsDownUp /> : <ChevronsUpDown />}
        </Button>
      </div>
      {files.map((file) => (
        <PatchCard
          key={file.name}
          file={file}
          split={split}
          expanded={expanded.includes(file.name)}
          toggle={() =>
            setExpanded((list) =>
              list.includes(file.name)
                ? list.filter((n) => n !== file.name)
                : [...list, file.name]
            )
          }
        />
      ))}
      <div className="review-progress">
        <span role="status">
          {!complete && (
            <span
              className="review-circle"
              aria-hidden
              style={
                {
                  "--done": (done / files.length) * 100 + "%",
                } as React.CSSProperties
              }
            />
          )}
          {complete ? (
            <>
              <CircleCheck />
              All files reviewed
            </>
          ) : (
            done + " of " + files.length + " reviewed"
          )}
        </span>
        <AffectButton
          variant="secondary"
          size="sm"
          icon={!complete ? <Check /> : undefined}
          onClick={() =>
            markReviewed(
              files.map((f) => f.path),
              !complete
            )
          }
        >
          {complete ? "Reset review" : "Mark all reviewed"}
        </AffectButton>
      </div>
    </div>
  )
}
