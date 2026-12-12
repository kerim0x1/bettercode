/**
 * The little writing a sticky note understands, kept as plain text so a
 * note stays readable anywhere it is copied to:
 *
 *   # Heading
 *   - bullet          (also "* " and "• ")
 *   - [ ] to do       (also "[ ] ")
 *   - [x] done
 *
 * Everything else is a line of text, and an empty line is a gap.
 */

export type NoteLine =
  | { kind: "heading"; text: string; index: number }
  | { kind: "check"; done: boolean; text: string; index: number }
  | { kind: "bullet"; text: string; index: number }
  | { kind: "text"; text: string; index: number }
  | { kind: "blank"; index: number }

const HEADING = /^#{1,3}\s+(.*)$/
const CHECK = /^\s*(?:[-*•]\s+)?\[( |x|X)\]\s?(.*)$/
const BULLET = /^\s*[-*•]\s+(.*)$/

export function parseNoteText(text: string): NoteLine[] {
  return text.split("\n").map((line, index): NoteLine => {
    if (!line.trim()) return { kind: "blank", index }
    const heading = HEADING.exec(line)
    if (heading) return { kind: "heading", text: heading[1], index }
    const check = CHECK.exec(line)
    if (check)
      return { kind: "check", done: check[1] !== " ", text: check[2], index }
    const bullet = BULLET.exec(line)
    if (bullet) return { kind: "bullet", text: bullet[1], index }
    return { kind: "text", text: line, index }
  })
}

/** Ticks or unticks the checkbox on one line, leaving the rest as written. */
export function toggleNoteCheck(text: string, index: number): string {
  const lines = text.split("\n")
  const line = lines[index]
  if (line === undefined) return text
  lines[index] = line.replace(/\[( |x|X)\]/, (_, mark: string) =>
    mark === " " ? "[x]" : "[ ]"
  )
  return lines.join("\n")
}

/** How much of a note's checklist is done, or null when it has none. */
export function checklistProgress(
  lines: readonly NoteLine[]
): { done: number; total: number } | null {
  const checks = lines.filter(
    (line): line is Extract<NoteLine, { kind: "check" }> =>
      line.kind === "check"
  )
  if (!checks.length) return null
  return {
    done: checks.filter((line) => line.done).length,
    total: checks.length,
  }
}

/** The note with one more open item at the end, and where its caret goes. */
export function appendChecklistItem(text: string): {
  text: string
  caret: number
} {
  const base = text.replace(/\s+$/, "")
  const next = base ? `${base}\n- [ ] ` : "- [ ] "
  return { text: next, caret: next.length }
}

/** The marker that starts a list line, or null for any other line. */
export function listMarker(line: string): string | null {
  const match = /^(\s*)(- \[[ xX]\] |\[[ xX]\] |[-*•] )/.exec(line)
  if (!match) return null
  // A new item starts open, whatever the line above it was.
  return match[1] + match[2].replace(/\[[xX]\]/, "[ ]")
}

/**
 * Enter inside a list: continues it with a fresh item, or ends it when the
 * current item is still empty. Null when the caret is not in a list line.
 */
export function continueList(
  text: string,
  caret: number
): { text: string; caret: number } | null {
  const start = text.lastIndexOf("\n", caret - 1) + 1
  const endIndex = text.indexOf("\n", caret)
  const end = endIndex === -1 ? text.length : endIndex
  const line = text.slice(start, end)
  const marker = listMarker(line)
  if (!marker) return null
  const written = /^(\s*)(- \[[ xX]\] |\[[ xX]\] |[-*•] )/.exec(line)?.[0] ?? ""
  if (!line.slice(written.length).trim()) {
    // An empty item ends the list: its marker goes, the line stays.
    const next = text.slice(0, start) + text.slice(start + written.length)
    return { text: next, caret: start }
  }
  const next = `${text.slice(0, caret)}\n${marker}${text.slice(caret)}`
  return { text: next, caret: caret + 1 + marker.length }
}
