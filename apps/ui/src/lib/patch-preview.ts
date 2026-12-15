import { diffLines, parsePatch } from "diff"
import type { DiffFile, DiffHunk, DiffLine } from "./git-diff"
import type { EditPart } from "./structured-tool-diff"

// These rows are for display only. Never use a preview to apply or undo edits.
// A missing line offset means the tool supplied an excerpt, not the whole file.
export type PreviewPatch = DiffFile & { snippet?: boolean; eof?: string }
const maxChars = 200_000
const maxLines = 4_000

/** Separate edits must never be compared across paths or treated as a single
 * contiguous file. Keep the same total work limit as a single comparison. */
export function previewEdits(
  name: string,
  parts: EditPart[]
): PreviewPatch[] | null {
  if (!parts.length || parts.length > 80) return null
  const changes: PreviewPatch[] = []
  const start = Date.now()
  let length = 0,
    lines = 0
  for (const part of parts) {
    length +=
      part.oldText.length +
      part.newText.length +
      (part.unifiedDiff?.length ?? 0)
    if (length > maxChars || Date.now() - start > 40) return null
    const path = part.path || name
    const files = part.unifiedDiff
      ? previewUnified(path, part.unifiedDiff)
      : [previewEdit(path, part.oldText, part.newText)]
    if (!files) return null
    for (const patch of files) {
      if (!patch) return null
      lines += patch.lines.length
      if (lines > maxLines || changes.length >= 80) return null
      changes.push(patch)
    }
  }
  return changes
}

function file(name: string, rawText: string, hunks: DiffHunk[]): PreviewPatch {
  const lines = hunks.flatMap((h) => h.lines)
  return {
    name,
    rawText,
    lines,
    hunks,
    additions: lines.filter((line) => line.type === "add").length,
    deletions: lines.filter((line) => line.type === "remove").length,
    isBinary: false,
    isNew: false,
    isDeleted: false,
  }
}

function hunk(
  oldStart: number,
  newStart: number,
  header: string,
  rows: string[]
): DiffHunk {
  let nextOld = oldStart,
    nextNew = newStart
  const lines: DiffLine[] = rows.map((row) => {
    const content = row.slice(1)
    if (row.startsWith("-"))
      return { type: "remove", content, oldNum: nextOld++ }
    if (row.startsWith("+")) return { type: "add", content, newNum: nextNew++ }
    if (row.startsWith("\\")) return { type: "header", content: row }
    return { type: "context", content, oldNum: nextOld++, newNum: nextNew++ }
  })
  return {
    header,
    oldStart,
    newStart,
    oldCount: nextOld - oldStart,
    newCount: nextNew - newStart,
    lines,
    patch: "",
  }
}

export function previewEdit(
  name: string,
  oldText: string,
  newText: string
): PreviewPatch | null {
  if (oldText.length + newText.length > maxChars) return null
  const changes = diffLines(oldText, newText, {
    maxEditLength: 800,
    timeout: 40,
  })
  if (!changes) return null
  const body: string[] = []
  for (const change of changes) {
    if (body.length + change.count > maxLines) return null
    const sign = change.added ? "+" : change.removed ? "-" : " "
    const lines = change.value.split("\n")
    if (lines.at(-1) === "") lines.pop()
    for (const line of lines) body.push(sign + line)
  }
  const patch = file(name, oldText + "\n" + newText, [hunk(1, 1, "", body)])
  patch.snippet = true
  if (oldText && newText && oldText.endsWith("\n") !== newText.endsWith("\n"))
    patch.eof = newText.endsWith("\n")
      ? "Final newline added"
      : "Final newline removed"
  return patch
}

/** Parse complete unified patches only. Unrecognized or clipped tool output
 * remains available in the original code view, including every header. */
export function previewUnified(
  name: string,
  text: string
): PreviewPatch[] | null {
  if (text.length > maxChars) return null
  if (text.startsWith("*** Begin Patch")) return previewAgentPatch(text)
  if (!/^(?:diff --git |--- |@@ -\d)/.test(text)) return null
  try {
    const patches = parsePatch(text)
    if (
      !patches.length ||
      patches.length > 80 ||
      patches.some((p) => !p.hunks.length)
    )
      return null
    const parsed = patches.map((p) => {
      const target =
        p.newFileName === "/dev/null" ? p.oldFileName : p.newFileName
      const path = target?.replace(/^[ab]\//, "") || name
      const patch = file(
        path,
        text,
        p.hunks.map((part) =>
          hunk(
            part.oldStart,
            part.newStart,
            "@@ -" + part.oldStart + " +" + part.newStart + " @@",
            part.lines
          )
        )
      )
      patch.isDeleted = p.newFileName === "/dev/null"
      patch.isNew = p.oldFileName === "/dev/null"
      return patch
    })
    if (parsed.reduce((n, f) => n + f.lines.length, 0) > maxLines) return null
    return parsed
  } catch {
    return null
  }
}

// apply_patch uses file and context markers rather than numbered ranges.
// Only display complete, understood records. The raw input remains available.
function previewAgentPatch(text: string): PreviewPatch[] | null {
  const rows = text.replace(/\r\n/g, "\n").split("\n")
  if (rows.at(-1) === "") rows.pop()
  if (
    rows.length > maxLines ||
    rows[0] !== "*** Begin Patch" ||
    rows.pop() !== "*** End Patch"
  )
    return null
  const result: PreviewPatch[] = []
  let index = 1
  while (index < rows.length) {
    const header = /^\*\*\* (Update|Add|Delete) File: (.+)$/.exec(
      rows[index++]!
    )
    if (!header || result.length >= 80) return null
    const [, op, path] = header
    const moved =
      op === "Update" && rows[index]?.startsWith("*** Move to: ")
        ? rows[index++]!.slice(13)
        : null
    const sections: DiffHunk[] = []
    let label = moved ? "Moved from " + path : ""
    let body: string[] = []
    const flush = () => {
      if (body.length || label) sections.push(hunk(1, 1, label, body))
      body = []
      label = ""
    }
    while (index < rows.length) {
      const line = rows[index]!
      if (line === "*** End of File") {
        index++
        break
      }
      if (line.startsWith("*** ")) break
      if (op === "Delete") return null
      if (op === "Update" && /^@@(?: |$)/.test(line)) {
        flush()
        label = line
      } else if (
        line.startsWith("+") ||
        (op === "Update" && /^[ -]/.test(line))
      ) {
        body.push(line)
      } else return null
      index++
    }
    flush()
    const change = file(moved || path!, text, sections)
    if (op === "Update" && !moved && !change.additions && !change.deletions)
      return null
    change.isDeleted = op === "Delete"
    change.isNew = op === "Add"
    change.snippet = true
    result.push(change)
  }
  return result.length ? result : null
}
