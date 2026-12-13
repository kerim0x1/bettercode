import { hasAnsi, stripAnsi } from "@/lib/ansi-text"

/**
 * How a tool step's expanded output is shown: which language to highlight
 * it in, whether it carries terminal colors, and where its line numbers
 * start. Pure, so the decisions are testable without rendering.
 */

export type ToolOutputKind = "command" | "read" | "write" | "search" | "other"

export interface ToolOutputPlan {
  /** The text to show, without the line numbers a read prefixed. */
  text: string
  /** A Shiki language id, or null for plain or terminal-colored text. */
  language: string | null
  /** The text carries terminal colors (and no syntax highlighting). */
  ansi: boolean
  /** The number of the first line, or null when lines are not numbered. */
  firstLine: number | null
  /** grep-style `path:line:` prefixes are drawn quieter than the match. */
  matchPrefixes: boolean
  /** What Copy puts on the clipboard: the text without colors or numbers. */
  copyText: string
}

/** Highlighting is skipped above this size; the text stays plain. */
const MAX_HIGHLIGHT_CHARS = 120_000

export function planToolOutput(input: {
  kind: ToolOutputKind
  text: string
  filePath?: string | null
  command?: string | null
}): ToolOutputPlan {
  let text = input.text.replace(/\r\n/g, "\n")
  if (input.kind === "read") text = stripSystemReminders(text)
  let firstLine: number | null = input.kind === "write" ? 1 : null
  if (input.kind === "read" || input.kind === "command") {
    const numbered = splitLineNumbers(text)
    if (numbered) {
      text = numbered.text
      firstLine = numbered.firstLine
    }
  }
  const ansi = hasAnsi(text)
  let language: string | null = null
  if (!ansi && text.length <= MAX_HIGHLIGHT_CHARS) {
    if (input.kind === "read" || input.kind === "write") {
      language = input.filePath ? languageForPath(input.filePath) : null
    } else if (input.kind === "command") {
      language =
        (input.command ? commandFileLanguage(input.command) : null) ??
        contentLanguage(text)
    } else if (input.kind === "other") {
      language = contentLanguage(text)
    }
  }
  if (language === "json") text = prettyJson(text)
  return {
    text,
    language,
    ansi,
    firstLine,
    matchPrefixes: input.kind === "search" && !ansi,
    copyText: ansi ? stripAnsi(text) : text,
  }
}

/** Claude Code appends notes for the model to what it read; they are not the file. */
export function stripSystemReminders(text: string): string {
  if (!text.includes("<system-reminder>")) return text
  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    .replace(/\s+$/, "")
}

const NUMBERED_LINE = /^\s*(\d+)(?:→|\t)(.*)$/

/**
 * Text whose every line starts with a running line number (`    12→text`
 * from a read, `    12\ttext` from `cat -n` or `nl`), split into the first
 * number and the bare lines. Anything else, grep's `12:` included, is null.
 */
export function splitLineNumbers(
  text: string
): { firstLine: number; text: string } | null {
  const lines = text.split("\n")
  if (lines.length > 1 && lines.at(-1) === "") lines.pop()
  if (lines.length === 0) return null
  let firstLine = 0
  const bare: string[] = []
  for (const [index, line] of lines.entries()) {
    const match = NUMBERED_LINE.exec(line)
    if (!match) return null
    const number = Number(match[1])
    if (index === 0) firstLine = number
    else if (number !== firstLine + index) return null
    bare.push(match[2] ?? "")
  }
  return { firstLine, text: bare.join("\n") }
}

const SPECIAL_FILE_LANGUAGES: Record<string, string> = {
  dockerfile: "dockerfile",
  containerfile: "dockerfile",
  makefile: "make",
  "cmakelists.txt": "cmake",
  ".env": "dotenv",
  ".bashrc": "shellscript",
  ".zshrc": "shellscript",
}

const EXTENSION_LANGUAGES: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  json: "json",
  jsonc: "jsonc",
  json5: "json5",
  md: "markdown",
  mdx: "mdx",
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  htm: "html",
  vue: "vue",
  svelte: "svelte",
  astro: "astro",
  py: "python",
  rs: "rust",
  go: "go",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  rb: "ruby",
  php: "php",
  cs: "csharp",
  fs: "fsharp",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  m: "objective-c",
  sh: "shellscript",
  bash: "shellscript",
  zsh: "shellscript",
  ps1: "powershell",
  psm1: "powershell",
  bat: "bat",
  cmd: "bat",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  ini: "ini",
  conf: "ini",
  properties: "properties",
  xml: "xml",
  svg: "xml",
  sql: "sql",
  graphql: "graphql",
  gql: "graphql",
  prisma: "prisma",
  proto: "proto",
  lua: "lua",
  dart: "dart",
  r: "r",
  pl: "perl",
  ex: "elixir",
  exs: "elixir",
  erl: "erlang",
  hs: "haskell",
  scala: "scala",
  zig: "zig",
  nix: "nix",
  tf: "terraform",
  hbs: "handlebars",
  diff: "diff",
  patch: "diff",
  log: "log",
  env: "dotenv",
}

/** The Shiki language for a file path, or null for plain text. */
export function languageForPath(path: string): string | null {
  const name = path.split(/[/\\]/).pop()?.toLowerCase() ?? ""
  if (SPECIAL_FILE_LANGUAGES[name]) return SPECIAL_FILE_LANGUAGES[name]!
  if (name.startsWith(".env.")) return "dotenv"
  const dot = name.lastIndexOf(".")
  if (dot < 0) return null
  return EXTENSION_LANGUAGES[name.slice(dot + 1)] ?? null
}

const FILE_PRINTERS =
  /^(?:cat|head|tail|bat|less|more|type|nl|get-content|gc|sed\s+-n)\b/i

/**
 * The language of a command that only prints one file (`cat app.ts`,
 * `sed -n '1,80p' app.ts`, `Get-Content app.ts`), from that file's name.
 * Pipes, chains and redirects make the output something else.
 */
export function commandFileLanguage(command: string): string | null {
  const trimmed = command.trim()
  if (!FILE_PRINTERS.test(trimmed) || /[|;&<>`]|\$\(/.test(trimmed)) {
    return null
  }
  const last = trimmed
    .split(/\s+/)
    .at(-1)
    ?.replace(/^["']|["']$/g, "")
  return last && !last.startsWith("-") ? languageForPath(last) : null
}

/** JSON or a unified diff, told by the output itself. */
export function contentLanguage(text: string): string | null {
  const trimmed = text.trim()
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      JSON.parse(trimmed)
      return "json"
    } catch {
      // Not JSON after all; fall through.
    }
  }
  if (
    text.startsWith("*** Begin Patch\n") ||
    /^(?:diff --git |@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@)/m.test(text)
  ) {
    return "diff"
  }
  return null
}

/** One-line JSON spread over lines; JSON that already has lines stays. */
export function prettyJson(text: string): string {
  const trimmed = text.trim()
  if (trimmed.includes("\n")) return text
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2)
  } catch {
    return text
  }
}

/** The shell grammar for a command line: PowerShell when it reads as one. */
export function commandLanguage(command: string): string {
  return /^(?:powershell|pwsh)(?:\.exe)?\b/i.test(command.trim()) ||
    /\b(?:Get|Set|New|Remove|Select|Where|ForEach|Start|Stop|Test|Invoke|Write)-[A-Z][A-Za-z]+\b/.test(
      command
    )
    ? "powershell"
    : "shellscript"
}

const MATCH_PREFIX = /^((?:[A-Za-z]:)?[^\s:][^:\n]*?)([:-])(\d+)([:-])/

/**
 * The length of a grep-style `path:12:` (or `path-12-` for context lines)
 * prefix on a search result line, or 0 when the line has none.
 */
export function matchPrefixLength(line: string): number {
  const match = MATCH_PREFIX.exec(line)
  if (!match || !/[./\\]/.test(match[1] ?? "")) return 0
  return match[0].length
}
