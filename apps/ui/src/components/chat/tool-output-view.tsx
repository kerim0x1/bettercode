import { useMemo, type CSSProperties, type ReactNode } from "react"
import type { ThemedToken } from "shiki"
import {
  TokenSpan,
  useHighlightedTokens,
} from "@/components/ai-elements/code-block"
import { parseAnsiLines, stripAnsi, type AnsiStyle } from "@/lib/ansi-text"
import {
  commandLanguage,
  matchPrefixLength,
  type ToolOutputPlan,
} from "@/lib/tool-output-format"
import { affectUI } from "@/lib/ui-preview"
import { InlineEdit, InlineUnified } from "./inline-patch"
import type { EditPart } from "@/lib/structured-tool-diff"
import { cn } from "@/lib/utils"

/**
 * The expanded output of a tool step. A command shows like a terminal: the
 * whole command after a quiet `$`, highlighted as shell, then its output
 * with the colors it printed. A file read or write shows its code in the
 * file's language with line numbers; JSON and diffs are recognized by their
 * content. It sets its own type size, because the chat's prose rules are
 * sized for answers, not for logs.
 */

export type ToolOutputSize = "inline" | "full"

const TYPE_SIZE: Record<ToolOutputSize, string> = {
  inline: "text-[11.5px] leading-[1.6]",
  full: "text-[12.5px] leading-[1.65]",
}

/** Past this many lines the output renders as one block without rows. */
const MAX_ROWS = 4000

export function ToolOutputBody({
  plan,
  command,
  streaming = false,
  size = "inline",
}: {
  plan: ToolOutputPlan
  /** The command that produced the output; shown first, after `$`. */
  command?: string | null
  streaming?: boolean
  size?: ToolOutputSize
}) {
  const commandText = command?.trim() ?? ""
  const commandTokens = useHighlightedTokens(
    commandText,
    commandText ? commandLanguage(commandText) : null
  )
  const tokens = useHighlightedTokens(plan.text, plan.language)
  const rows = useMemo(() => outputRows(plan, tokens), [plan, tokens])
  const hasOutput = plan.text.trim().length > 0
  const gutter = rows ? gutterWidth(plan, rows.length) : ""
  const caret = streaming ? (
    <span
      aria-hidden="true"
      className="ml-0.5 inline-block h-[1.1em] w-1.5 animate-pulse bg-primary align-[-0.15em] motion-reduce:animate-none"
    />
  ) : null

  return (
    <div
      className={cn(
        "px-3 py-2.5 font-mono font-normal [overflow-wrap:anywhere] text-foreground/85 [font-variant-ligatures:none]",
        TYPE_SIZE[size]
      )}
    >
      {commandText ? (
        <div className="flex gap-2 whitespace-pre-wrap text-foreground">
          <span
            aria-hidden="true"
            className="text-muted-foreground/60 select-none"
          >
            $
          </span>
          <span className="min-w-0 flex-1">
            {commandTokens
              ? tokenLine(
                  commandTokens.flatMap((line, index) =>
                    index === 0 ? line : [newlineToken, ...line]
                  )
                )
              : commandText}
            {!hasOutput && caret}
          </span>
        </div>
      ) : null}
      {hasOutput ? (
        <div className={cn(commandText && "mt-1.5")}>
          {rows ? (
            rows.map((row, index) => (
              <OutputRow
                key={index}
                number={plan.firstLine === null ? null : plan.firstLine + index}
                gutterWidth={gutter}
              >
                {row}
                {index === rows.length - 1 && caret}
              </OutputRow>
            ))
          ) : (
            <div className="whitespace-pre-wrap">
              {plan.ansi ? stripAnsi(plan.text) : plan.text}
              {caret}
            </div>
          )}
        </div>
      ) : !commandText ? (
        caret
      ) : null}
    </div>
  )
}

/** An Edit step as a diff: the removed text, then the text that replaced it. */
export function ToolDiffBody({
  filePath = "",
  parts,
  ...props
}: Parameters<typeof SimpleDiff>[0] & {
  filePath?: string
  parts?: EditPart[]
}) {
  const fallback = <SimpleDiff {...props} />
  if (affectUI && parts)
    return (
      <InlineUnified
        filePath={filePath}
        text=""
        full={props.size === "full"}
        parts={parts}
      >
        {fallback}
      </InlineUnified>
    )
  return affectUI ? (
    <InlineEdit
      filePath={filePath}
      oldText={props.oldText}
      newText={props.newText}
      allowSplit={props.size === "full"}
    >
      {fallback}
    </InlineEdit>
  ) : (
    fallback
  )
}

export function ToolPatchBody({
  filePath,
  parts,
  ...props
}: Parameters<typeof ToolOutputBody>[0] & {
  filePath: string
  parts?: EditPart[]
}) {
  const body = <ToolOutputBody {...props} />
  return affectUI &&
    !props.command &&
    (parts || props.plan.language === "diff") ? (
    <InlineUnified
      filePath={filePath}
      text={props.plan.text}
      parts={parts}
      full={props.size === "full"}
    >
      {body}
    </InlineUnified>
  ) : (
    body
  )
}

function SimpleDiff({
  oldText,
  newText,
  language,
  size = "inline",
}: {
  oldText: string
  newText: string
  language: string | null
  size?: ToolOutputSize
}) {
  const oldTokens = useHighlightedTokens(oldText, language)
  const newTokens = useHighlightedTokens(newText, language)
  const removed = diffLines(oldText, oldTokens)
  const added = diffLines(newText, newTokens)
  return (
    <div
      className={cn(
        "py-1.5 font-mono font-normal [overflow-wrap:anywhere] [font-variant-ligatures:none]",
        TYPE_SIZE[size]
      )}
    >
      {removed.map((line, index) => (
        <DiffRow key={`old-${index}`} sign="-">
          {line}
        </DiffRow>
      ))}
      {added.map((line, index) => (
        <DiffRow key={`new-${index}`} sign="+">
          {line}
        </DiffRow>
      ))}
    </div>
  )
}

function DiffRow({ sign, children }: { sign: "-" | "+"; children: ReactNode }) {
  return (
    <div
      className={cn(
        "flex min-h-[1lh] px-3",
        sign === "-" ? "bg-destructive/10" : "bg-success/10"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "w-4 shrink-0 select-none",
          sign === "-" ? "text-destructive/80" : "text-success/80"
        )}
      >
        {sign}
      </span>
      <span className="min-w-0 flex-1 whitespace-pre-wrap">{children}</span>
    </div>
  )
}

function OutputRow({
  number,
  gutterWidth,
  children,
}: {
  number: number | null
  gutterWidth: string
  children: ReactNode
}) {
  if (number === null) {
    return <div className="min-h-[1lh] whitespace-pre-wrap">{children}</div>
  }
  return (
    <div className="flex min-h-[1lh]">
      <span
        aria-hidden="true"
        style={{ width: gutterWidth }}
        className="shrink-0 pr-3 text-right text-muted-foreground/45 tabular-nums select-none"
      >
        {number}
      </span>
      <span className="min-w-0 flex-1 whitespace-pre-wrap">{children}</span>
    </div>
  )
}

function gutterWidth(plan: ToolOutputPlan, rowCount: number): string {
  const last = (plan.firstLine ?? 1) + rowCount - 1
  return `calc(${String(last).length}ch + 0.75rem)`
}

const newlineToken = { content: "\n", offset: 0 } as ThemedToken

function tokenLine(line: ThemedToken[]): ReactNode {
  return line.map((token, index) => <TokenSpan key={index} token={token} />)
}

/** Each output line as content, or null to render the text as one block. */
function outputRows(
  plan: ToolOutputPlan,
  tokens: ThemedToken[][] | null
): ReactNode[] | null {
  const lines = trimLastEmpty(plan.text.split("\n"))
  if (lines.length > MAX_ROWS) return null
  if (plan.ansi) {
    return trimLastEmpty(parseAnsiLines(plan.text)).map((spans) =>
      spans.map((span, index) => (
        <span
          key={index}
          className={ansiClassName(span.style)}
          style={ansiStyle(span.style)}
        >
          {span.text}
        </span>
      ))
    )
  }
  if (tokens) return trimLastEmpty(tokens).map(tokenLine)
  if (plan.matchPrefixes) {
    return lines.map((line) => {
      const prefix = matchPrefixLength(line)
      return prefix ? (
        <>
          <span className="text-muted-foreground/70">
            {line.slice(0, prefix)}
          </span>
          {line.slice(prefix)}
        </>
      ) : (
        line
      )
    })
  }
  return lines
}

function diffLines(text: string, tokens: ThemedToken[][] | null): ReactNode[] {
  if (!text) return []
  if (tokens) return trimLastEmpty(tokens).map(tokenLine)
  return trimLastEmpty(text.split("\n"))
}

function trimLastEmpty<T extends string | unknown[]>(lines: T[]): T[] {
  return lines.length > 1 && lines.at(-1)?.length === 0
    ? lines.slice(0, -1)
    : lines
}

/**
 * The 16 terminal colors, from the terminal panel's VS Code palette (dark
 * and light). Black and white follow the theme's own text colors, so they
 * never vanish into the surface.
 */
const ANSI_TEXT = [
  "text-muted-foreground",
  "text-[#cd3131] dark:text-[#f14c4c]",
  "text-[#107c10] dark:text-[#23d18b]",
  "text-[#949800] dark:text-[#e5e510]",
  "text-[#0451a5] dark:text-[#3b8eea]",
  "text-[#bc05bc] dark:text-[#d670d6]",
  "text-[#0598bc] dark:text-[#29b8db]",
  "text-foreground",
  "text-muted-foreground",
  "text-[#cd3131] dark:text-[#f14c4c]",
  "text-[#14ce14] dark:text-[#23d18b]",
  "text-[#b5ba00] dark:text-[#f5f543]",
  "text-[#0451a5] dark:text-[#3b8eea]",
  "text-[#bc05bc] dark:text-[#d670d6]",
  "text-[#0598bc] dark:text-[#29b8db]",
  "text-foreground",
] as const

const ANSI_BACKGROUND = [
  "bg-foreground/10",
  "bg-[#cd3131]/20 dark:bg-[#f14c4c]/20",
  "bg-[#107c10]/15 dark:bg-[#23d18b]/20",
  "bg-[#949800]/15 dark:bg-[#e5e510]/20",
  "bg-[#0451a5]/15 dark:bg-[#3b8eea]/20",
  "bg-[#bc05bc]/15 dark:bg-[#d670d6]/20",
  "bg-[#0598bc]/15 dark:bg-[#29b8db]/20",
  "bg-foreground/10",
  "bg-foreground/10",
  "bg-[#cd3131]/20 dark:bg-[#f14c4c]/20",
  "bg-[#14ce14]/15 dark:bg-[#23d18b]/20",
  "bg-[#b5ba00]/15 dark:bg-[#f5f543]/20",
  "bg-[#0451a5]/15 dark:bg-[#3b8eea]/20",
  "bg-[#bc05bc]/15 dark:bg-[#d670d6]/20",
  "bg-[#0598bc]/15 dark:bg-[#29b8db]/20",
  "bg-foreground/10",
] as const

function ansiClassName(style: AnsiStyle): string | undefined {
  const className = cn(
    typeof style.fg === "number" && ANSI_TEXT[style.fg],
    typeof style.bg === "number" && ANSI_BACKGROUND[style.bg],
    style.bold && "font-semibold",
    style.dim && "opacity-60",
    style.italic && "italic",
    style.underline && "underline"
  )
  return className || undefined
}

function ansiStyle(style: AnsiStyle): CSSProperties | undefined {
  if (typeof style.fg !== "string" && typeof style.bg !== "string") {
    return undefined
  }
  return {
    color: typeof style.fg === "string" ? style.fg : undefined,
    backgroundColor: typeof style.bg === "string" ? style.bg : undefined,
  }
}
