import { isRecord } from "@betterc0de/schema"

export interface EditPart {
  path?: string
  oldText: string
  newText: string
  unifiedDiff?: string
}

export interface StructuredToolDiff {
  oldText: string
  newText: string
  unifiedDiff?: string
  /** Separate excerpts do not share line numbers or necessarily a file. */
  parts?: EditPart[]
}

function readPart(entry: unknown): EditPart | undefined {
  if (!isRecord(entry)) return
  const path = entry.path ?? entry.file_path ?? entry.filePath
  const label = typeof path === "string" && path ? { path } : {}
  const patch = entry.diff ?? entry.patch
  if (typeof patch === "string" && patch.trim()) {
    return { ...label, oldText: "", newText: "", unifiedDiff: patch }
  }
  const old =
    entry.old_string ??
    entry.Target ??
    entry.oldText ??
    entry.old_text ??
    entry.old_content ??
    entry.old
  const next =
    entry.new_string ??
    entry.Replacement ??
    entry.newText ??
    entry.new_text ??
    entry.new_content ??
    entry.new
  if (typeof old !== "string" && typeof next !== "string") return
  return {
    ...label,
    oldText: typeof old === "string" ? old : "",
    newText: typeof next === "string" ? next : "",
  }
}

function summarize(parts: EditPart[]): StructuredToolDiff | null {
  if (!parts.length) return null
  const only = parts[0]!
  if (
    parts.length === 1 &&
    (!only.unifiedDiff ||
      /^(--- |diff --git |@@|\*\*\* Begin Patch)/.test(only.unifiedDiff))
  ) {
    return {
      oldText: only.oldText,
      newText: only.newText,
      ...(only.unifiedDiff && { unifiedDiff: only.unifiedDiff }),
    }
  }
  if (parts.every((part) => part.unifiedDiff)) {
    const patches = parts.map((part) => {
      const text = part.unifiedDiff!
      return !part.path || /^(--- |diff --git |\*\*\* Begin Patch)/.test(text)
        ? text
        : "--- " + part.path + "\n+++ " + part.path + "\n" + text
    })
    return { oldText: "", newText: "", unifiedDiff: patches.join("\n\n") }
  }
  // Some adapters mix old/new excerpts and complete unified patches in one
  // result. Preserve every part in the original order, including for Copy.
  if (parts.some((part) => part.unifiedDiff)) {
    return {
      oldText: "",
      newText: "",
      unifiedDiff: JSON.stringify(parts, null, 2),
      parts,
    }
  }
  return {
    oldText: parts.map((part) => part.oldText).join("\n---\n"),
    newText: parts.map((part) => part.newText).join("\n---\n"),
    parts,
  }
}

/** Claude Edit/MultiEdit, AGY, Codex fileChange and ACP content or diff blocks. */
export function extractStructuredToolDiff(
  input: Record<string, unknown> | null,
  output: unknown
): StructuredToolDiff | null {
  const direct =
    input &&
    readPart({
      old_string: input.old_string,
      new_string: input.new_string,
      Target: input.Target,
      Replacement: input.Replacement,
    })
  if (direct) return direct
  const result = isRecord(output) ? output : null
  const parts = (entries: unknown) =>
    Array.isArray(entries)
      ? summarize(
          entries.map(readPart).filter((part): part is EditPart => !!part)
        )
      : null
  const edits = parts(input?.edits) ?? parts(input?.Edits)
  if (edits) return edits
  for (const value of [input?.patch, input?.diff]) {
    if (typeof value === "string" && value.trim())
      return { oldText: "", newText: "", unifiedDiff: value }
  }
  return (
    parts(input?.changes) ??
    parts(result?.changes) ??
    parts(result?.diffs) ??
    parts(
      Array.isArray(result?.content)
        ? result.content.filter((row) => isRecord(row) && row.type === "diff")
        : null
    )
  )
}
