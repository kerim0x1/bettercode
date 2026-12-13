import { describe, expect, it } from "vitest"
import { previewEdit, previewUnified, previewEdits } from "./patch-preview"
import { extractStructuredToolDiff } from "./structured-tool-diff"

describe("Inline patch display", () => {
  it("preserves mixed file edits and patches and never compares unrelated files", () => {
    const combined = extractStructuredToolDiff(
      {
        changes: [
          { path: "src/lib.ts", oldText: "let a = 3", newText: "let b = 4" },
          {
            path: "src/usage.tsx",
            diff: "@@ -1 +1 @@\n-let b = 4\n+let a = 3",
          },
          { path: "index.html", newText: "<main />" },
        ],
      },
      null
    )!
    const previews = previewEdits("", combined.parts!)
    expect(
      previews?.map((file) => [file.name, file.additions, file.deletions])
    ).toEqual([
      ["src/lib.ts", 1, 1],
      ["src/usage.tsx", 1, 1],
      ["index.html", 1, 0],
    ])
    expect(combined.unifiedDiff).toContain("src/usage.tsx")
    expect(
      previewEdits("", [
        ...combined.parts!,
        { oldText: "a", newText: "x".repeat(200000) },
      ])
    ).toBeNull()
  })
  it("counts just the changed lines in excerpts, retaining whitespace and context", () => {
    const file = previewEdit(
      "view.tsx",
      "const x = 1\n\n  old\nreturn x",
      "const x = 1\n\n  new\nreturn x"
    )
    expect(file).toMatchObject({
      name: "view.tsx",
      additions: 1,
      deletions: 1,
      snippet: true,
    })
    expect(file?.lines.map((l) => [l.type, l.content])).toEqual([
      ["context", "const x = 1"],
      ["context", ""],
      ["remove", "  old"],
      ["add", "  new"],
      ["context", "return x"],
    ])
  })
  it("keeps inserted, removed and final newline changes distinguishable", () => {
    expect(previewEdit("hello.py", "", "\n")?.additions).toBe(1)
    expect(previewEdit("hello.py", "a\nb\n", "")?.deletions).toBe(2)
    expect(previewEdit("hello.py", "abc\n", "abc")?.eof).toBe(
      "Final newline removed"
    )
  })
  it("displays multiple files, hunks and source offsets in a unified tool result", () => {
    const files = previewUnified(
      "fallback.ts",
      "--- a/a.ts\n+++ b/a.ts\n@@ -21 +21 @@\n-hello\n+world\n@@ -32 +32 @@\n-e\n+f\n--- a/b.css\n+++ b/b.css\n@@ -1 +1,2 @@\n body\n+main"
    )
    expect(files?.map((f) => [f.name, f.additions, f.deletions])).toEqual([
      ["a.ts", 2, 2],
      ["b.css", 1, 0],
    ])
    expect(files?.[0]?.hunks[1]?.lines[1]).toEqual({
      newNum: 32,
      type: "add",
      content: "f",
    })
    expect(files?.[1]?.hunks[0]?.lines[0]).toEqual({
      oldNum: 1,
      newNum: 1,
      type: "context",
      content: "body",
    })
  })
  it("uses the supplied name for an isolated Codex hunk", () => {
    expect(
      previewUnified("screen.css", "@@ -20 +20 @@\n-a\n+b")?.[0]?.name
    ).toBe("screen.css")
  })
  it("keeps context-only apply_patch locations unnumbered and represents file operations", () => {
    const raw = [
      "*** Begin Patch",
      "*** Update File: src/Old.tsx",
      "*** Move to: src/Chart.tsx",
      "@@ export function Chart()",
      "-return null",
      "+return <svg />",
      "@@",
      "-a",
      "+b",
      "*** Add File: src/theme.css",
      "+body {}",
      "*** Delete File: index.html",
      "*** End Patch",
      "",
    ].join("\r\n")
    const records = previewUnified("", raw)
    expect(
      records?.map((item) => [
        item.name,
        item.additions,
        item.deletions,
        item.snippet,
      ])
    ).toEqual([
      ["src/Chart.tsx", 2, 2, true],
      ["src/theme.css", 1, 0, true],
      ["index.html", 0, 0, true],
    ])
    expect(records?.[1]?.isNew).toBe(true)
    expect(records?.[2]?.isDeleted).toBe(true)
    expect(records?.[0]?.hunks[0]?.header).toBe("Moved from src/Old.tsx")
    expect(previewUnified("", raw.split("*** End Patch")[0]!)).toBeNull()
    expect(
      previewUnified("", raw.replace("+body {}", "unrecognized"))
    ).toBeNull()
  })
  it("leaves unparseable, incomplete or oversized logs to the full text viewer", () => {
    expect(previewUnified("view.tsx", "status\n@@ -1 +1 @@\n-a\n+b")).toBeNull()
    expect(previewUnified("view.tsx", "@@ -1,2 +1,2 @@\n-a")).toBeNull()
    expect(previewEdit("view.tsx", "d".repeat(210000), "")).toBeNull()
  })
})
