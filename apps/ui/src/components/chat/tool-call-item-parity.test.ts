import { describe, expect, it } from "vitest"
import {
  extractChecklistItems,
  extractStructuredToolDiff,
} from "./tool-call-item"

describe("tool-call-item SDK parity helpers", () => {
  it("extracts diffs across Claude Edit/MultiEdit, Antigravity edit_file, Codex fileChange, and ACP diff blocks", () => {
    expect(
      extractStructuredToolDiff(
        {
          edits: [
            { old_string: "const a = 1", new_string: "const a = 2" },
            { old_string: "const b = 3", new_string: "const b = 4" },
          ],
        },
        undefined
      )
    ).toEqual({
      oldText: "const a = 1\n---\nconst b = 3",
      newText: "const a = 2\n---\nconst b = 4",
      parts: [
        { oldText: "const a = 1", newText: "const a = 2" },
        { oldText: "const b = 3", newText: "const b = 4" },
      ],
    })

    expect(
      extractStructuredToolDiff(
        { Target: "oldFn()", Replacement: "newFn()" },
        undefined
      )
    ).toEqual({ oldText: "oldFn()", newText: "newFn()" })

    expect(
      extractStructuredToolDiff(
        {
          changes: [
            {
              path: "src/app.ts",
              diff: "@@ -1,1 +1,1 @@\n-old\n+new",
            },
          ],
        },
        undefined
      )
    ).toEqual({
      oldText: "",
      newText: "",
      unifiedDiff: "@@ -1,1 +1,1 @@\n-old\n+new",
    })

    expect(
      extractStructuredToolDiff(null, {
        content: [
          {
            type: "diff",
            path: "src/x.ts",
            oldText: "before",
            newText: "after",
          },
        ],
      })
    ).toEqual({ oldText: "before", newText: "after" })
  })

  it("extracts checklists from Claude TodoWrite and Antigravity update_steps", () => {
    expect(
      extractChecklistItems({
        todos: [
          { content: "Read code", status: "completed" },
          { content: "Ship fix", status: "in_progress" },
          { content: "Run tests", status: "pending" },
        ],
      })
    ).toEqual([
      { label: "Read code", status: "completed" },
      { label: "Ship fix", status: "in_progress" },
      { label: "Run tests", status: "pending" },
    ])

    expect(
      extractChecklistItems({
        steps: [
          { title: "Build schema", status: "done" },
          { title: "Verify UI", status: "pending" },
        ],
      })
    ).toEqual([
      { label: "Build schema", status: "completed" },
      { label: "Verify UI", status: "pending" },
    ])
  })
})
