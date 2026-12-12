/**
 * Terminal output as styled text. A command an agent ran keeps its colors
 * (SGR codes such as `ESC[31m`); every other escape sequence (cursor moves,
 * window titles, hyperlinks) is dropped, and a carriage return keeps only
 * what was drawn last on its line, as a terminal shows a progress bar.
 */

export interface AnsiStyle {
  /** 0–15 for the terminal's palette, or an exact CSS color. */
  fg?: number | string
  bg?: number | string
  bold?: boolean
  dim?: boolean
  italic?: boolean
  underline?: boolean
}

export interface AnsiSpan {
  text: string
  style: AnsiStyle
}

const ESC = "\u001b"

/**
 * One escape sequence: CSI (`ESC [ … final`, group 1 = parameters, group 2 =
 * final byte), OSC (`ESC ] … BEL` or `ESC ] … ESC \`), a charset choice
 * (`ESC ( B`), a two-byte escape, or a lone ESC.
 */
const SEQUENCE =
  // eslint-disable-next-line no-control-regex
  /\u001b(?:\[([0-?]*)[ -/]*([@-~])|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[()#][0-9A-Za-z]|[@-_])?/g

export function hasAnsi(text: string): boolean {
  return text.includes(ESC)
}

/** The text a terminal would show, without any styling. */
export function stripAnsi(text: string): string {
  return parseAnsiLines(text)
    .map((line) => line.map((span) => span.text).join(""))
    .join("\n")
}

/** Each line of `text` as styled spans; a style carries over line breaks. */
export function parseAnsiLines(text: string): AnsiSpan[][] {
  let style: AnsiStyle = {}
  return text.split("\n").map((raw) => {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw
    const overwrite = line.lastIndexOf("\r")
    // What a carriage return overwrote is not shown, but its colors still
    // apply to what follows.
    if (overwrite >= 0) {
      style = readSpans(line.slice(0, overwrite), style).style
    }
    const read = readSpans(
      overwrite >= 0 ? line.slice(overwrite + 1) : line,
      style
    )
    style = read.style
    return read.spans
  })
}

function readSpans(
  text: string,
  initial: AnsiStyle
): { spans: AnsiSpan[]; style: AnsiStyle } {
  const spans: AnsiSpan[] = []
  let style = initial
  let from = 0
  const push = (to: number) => {
    if (to <= from) return
    const piece = text.slice(from, to)
    const last = spans.at(-1)
    if (last && last.style === style) last.text += piece
    else spans.push({ text: piece, style })
  }
  for (const match of text.matchAll(SEQUENCE)) {
    push(match.index)
    if (match[2] === "m") style = applySgr(style, match[1] ?? "")
    from = match.index + match[0].length
  }
  push(text.length)
  return { spans, style }
}

function applySgr(style: AnsiStyle, parameters: string): AnsiStyle {
  const codes =
    parameters === ""
      ? [0]
      : parameters.split(/[;:]/).map((code) => Number.parseInt(code, 10) || 0)
  const next: AnsiStyle = { ...style }
  for (let index = 0; index < codes.length; index++) {
    const code = codes[index]!
    if (code === 0) {
      for (const key of Object.keys(next) as (keyof AnsiStyle)[]) {
        delete next[key]
      }
    } else if (code === 1) next.bold = true
    else if (code === 2) next.dim = true
    else if (code === 3) next.italic = true
    else if (code === 4) next.underline = true
    else if (code === 22) {
      delete next.bold
      delete next.dim
    } else if (code === 23) delete next.italic
    else if (code === 24) delete next.underline
    else if (code >= 30 && code <= 37) next.fg = code - 30
    else if (code >= 90 && code <= 97) next.fg = code - 90 + 8
    else if (code === 39) delete next.fg
    else if (code >= 40 && code <= 47) next.bg = code - 40
    else if (code >= 100 && code <= 107) next.bg = code - 100 + 8
    else if (code === 49) delete next.bg
    else if (code === 38 || code === 48) {
      const key = code === 38 ? "fg" : "bg"
      if (codes[index + 1] === 5 && codes[index + 2] !== undefined) {
        next[key] = xterm256(codes[index + 2]!)
        index += 2
      } else if (codes[index + 1] === 2 && index + 4 < codes.length) {
        const [r, g, b] = codes.slice(index + 2, index + 5).map(channel)
        next[key] = `rgb(${r}, ${g}, ${b})`
        index += 4
      }
    }
  }
  return next
}

function channel(value: number): number {
  return Math.max(0, Math.min(255, value))
}

/** An xterm 256-color index: the 16 palette colors stay indexes. */
function xterm256(index: number): number | string {
  if (index < 16) return index
  if (index >= 232) {
    const gray = 8 + (Math.min(index, 255) - 232) * 10
    return `rgb(${gray}, ${gray}, ${gray})`
  }
  const cube = index - 16
  const level = (step: number) => (step === 0 ? 0 : 55 + step * 40)
  return `rgb(${level(Math.floor(cube / 36))}, ${level(Math.floor(cube / 6) % 6)}, ${level(cube % 6)})`
}
