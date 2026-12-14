import { describe, expect, it } from "vitest"
import { readRecordedHandoff } from "./recorded-handoff"

const lead =
  "grok_cli could not summarize the conversation, so the most recent part follows as recorded"
const cut = lead + " (earlier messages left out).\n\n"

describe("readRecordedHandoff", () => {
  it("leaves ordinary Markdown with transcript-like headings and lists untouched", () => {
    expect(
      readRecordedHandoff("### 1. ASSISTANT\n**Result**\nTool calls:\n- Read")
    ).toBeNull()
  })

  it("parses CRLF messages, tool JSON and file changes without splitting a quoted heading", () => {
    const call = JSON.stringify({ name: "Read", input: { path: "src/app.ts" } })
    const summary = [
      lead + ".",
      "",
      "Thread metadata:",
      "- Title: Build",
      "- Workspace: C:\\repo",
      "- Messages compacted: 2",
      "",
      "Compact transcript:",
      "### 1. USER (2026-09-20T00:00:00Z)",
      "Render this example:",
      "```md",
      "### 42. ASSISTANT",
      "```",
      "### 2. ASSISTANT",
      "Updated.",
      "Reasoning: Checked the files.",
      "No further changes.",
      "Tool calls:",
      "- " + call,
      "File changes:",
      "- src/app.ts (+2/-1)",
    ].join("\r\n")
    expect(readRecordedHandoff(summary)).toMatchObject({
      provider: "grok_cli",
      title: "Build",
      workspace: "C:\\repo",
      total: 2,
      partial: false,
      messages: [
        {
          role: "USER",
          timestamp: "2026-09-20T00:00:00Z",
          text: "Render this example:\n```md\n### 42. ASSISTANT\n```",
        },
        {
          role: "ASSISTANT",
          text: "Updated.",
          reasoning: "Checked the files.\nNo further changes.",
          calls: [call],
          changes: ["src/app.ts (+2/-1)"],
        },
      ],
    })
  })

  it("retains the compacted total when older messages were omitted", () => {
    const summary = [
      lead + ".",
      "",
      "Thread metadata:",
      "- Title: Build",
      "- Workspace: not set",
      "- Messages compacted: 91",
      "- Older messages omitted: 90",
      "",
      "Compact transcript:",
      "### 91. ASSISTANT",
      "Tool calls:",
      "- [3 more tool calls omitted]",
    ].join("\n")
    expect(readRecordedHandoff(summary)).toMatchObject({
      partial: true,
      total: 91,
      workspace: undefined,
      messages: [{ text: "", calls: ["[3 more tool calls omitted]"] }],
    })
  })

  it("ignores the partial first message after a transcript cut, even with no later heading", () => {
    const fragment = cut + '- {"name":"Read","input":"cut"}'
    expect(readRecordedHandoff(fragment)).toMatchObject({
      partial: true,
      messages: [],
    })
    expect(
      readRecordedHandoff(fragment + "\n### 8. USER\nContinue")
    ).toMatchObject({
      partial: true,
      total: undefined,
      messages: [{ role: "USER", text: "Continue" }],
    })
  })
})
