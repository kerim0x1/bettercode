import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { teamActivity } from "@/lib/team-activity"
import {
  ToolCallGroup,
  type ToolCallGroupWorkEntry,
} from "@/components/chat/tool-call-group"
import {
  ToolCallItem,
  type ToolCallData,
} from "@/components/chat/tool-call-item"

/**
 * A long run produces dozens of rows of the same action, which pushes the
 * informative ones off screen. Adjacent same-action rows are folded into one
 * countable row whose label lists what differed. These tests render the real
 * component so the folding is verified where the user meets it, not only in
 * the pure helper.
 */

function bash(id: string, command: string): ToolCallData {
  return {
    id,
    name: "Bash",
    input: { command },
    output: "ok",
    state: "output-available",
  }
}

/**
 * A Grok ACP read exactly as the journal records it: the tool name from the
 * first event, the later title with the path in backticks, the file under
 * `target_file`, and a result envelope with the text three levels down.
 */
function grokRead(id: string, file: string): ToolCallData {
  return {
    id,
    name: "read_file",
    title: `Read \`${file}\``,
    kind: "read",
    input: { variant: "ReadFile", target_file: file, limit: 100 },
    output: {
      toolCallId: id,
      rawOutput: { type: "ReadFile", FileContent: { content: "1→export {}" } },
      content: [
        { type: "content", content: { type: "text", text: "1→export {}" } },
      ],
    },
    state: "output-available",
  }
}

function render(
  tools: ToolCallData[],
  work: ToolCallGroupWorkEntry[] = []
): string {
  return renderToStaticMarkup(
    <ToolCallGroup tools={tools} work={work} defaultOpen showToolDetails />
  )
}

/** How many times a folded-run marker appears, e.g. "×4". */
function foldMarkers(html: string): string[] {
  return html.match(/×\d+/g) ?? []
}

it("folds adjacent orchestration steps and keeps the worker name visible", () => {
  const calls = ["spawn_agent", "task_status", "wait_task"].map((name, i) => ({
    ...bash(String(i), ""),
    name: "mcp__betterc0de_orchestrator__" + name,
    input: { name: "Opus 5.5" },
  }))
  const html = render(calls)
  expect(html).toContain("Sub Agents")
  expect(html).toContain("Opus 5.5")
  expect(html).not.toContain("mcp__betterc0de")
  const single = render([calls[0]!])
  expect(single).toContain("Assign task")
  expect(single).not.toContain("mcp__betterc0de")
})

describe("team tool identity", () => {
  function call(id: string, input: unknown, output?: unknown) {
    return {
      ...bash(id, ""),
      providerKind: "codex",
      name: "mcp__betterc0de_orchestrator__" + id,
      input,
      output,
    }
  }

  it("uses the recorded caller and the assigned model across sections, including an in-flight wait", () => {
    const calls = [
      call(
        "available_models",
        {},
        {
          structuredContent: {
            models: [
              {
                modelKey: "m",
                providerKind: "grok_cli",
                name: "Grok 4.7 Fast",
              },
            ],
          },
        }
      ),
      call("spawn_agent", JSON.stringify({ name: "Reviewer", modelKey: "m" }), {
        content: [{ type: "text", text: '{"id":"job-1","memberId":"m"}' }],
      }),
      call("wait_task", { taskId: "job-1" }),
    ]
    const rows = teamActivity(calls)
    const html = renderToStaticMarkup(
      <ToolCallGroup defaultOpen tools={[calls[2]!]} teamRows={rows} />
    )
    expect(html).toContain("openai.svg")
    expect(html).toContain("grok.svg")
    expect(html).toContain("Codex")
    expect(html).toContain("Wait for reply")
    expect(html).toContain("Reviewer")
    expect(html).not.toContain("job-1")
    expect(render(calls)).toContain("Reviewer")
    expect(teamActivity([calls[2]!]).get("wait_task")?.peer).toBeUndefined()
  })

  it("labels the sender on a read, the recipient on a share and never includes note bodies", () => {
    const rows = teamActivity([
      call("read_context", { contextId: "note-1" }),
      call("share_context", {
        recipient: { kind: "team" },
        content: { title: "Review", body: "Private note" },
      }),
      call(
        "context_inbox",
        {},
        {
          self: { kind: "main", threadId: "lead" },
          items: [
            {
              id: "note-1",
              author: { kind: "member", memberId: "author" },
              title: "Tests passed",
            },
          ],
          members: [{ id: "author", name: "Opus 5.5" }],
        }
      ),
    ])
    expect(rows.get("read_context")).toMatchObject({
      incoming: true,
      peer: { name: "Opus 5.5", logo: expect.stringContaining("claude.svg") },
      detail: "Tests passed",
    })
    expect(rows.get("share_context")).toMatchObject({
      incoming: false,
      peer: { name: "Team" },
      detail: "Review",
    })
    expect(rows.get("context_inbox")?.detail).toBe("1 note")
    expect(JSON.stringify([...rows])).not.toContain("Private note")
  })

  it("marks the agent's own notes without showing a second sender", () => {
    const calls = [
      call("context_inbox", {}, { self: { kind: "main", threadId: "lead" } }),
      call(
        "read_context",
        {},
        { author: { kind: "main", threadId: "lead" }, title: "Follow-up" }
      ),
    ]
    const row = teamActivity(calls).get("read_context")
    expect(row?.detail).toBe("Own note · Follow-up")
    expect(row?.peer).toBeUndefined()
  })

  it("uses the worker's own identity in its chat and falls back safely for incomplete records", () => {
    const calls = [
      call(
        "context_inbox",
        {},
        {
          self: { kind: "member", threadId: "writer" },
          agents: [{ threadId: "writer", name: "Writer" }],
        }
      ),
      call("read_context", "{", "{"),
    ].map((tool) => ({ ...tool, providerKind: "claude" }))
    const row = teamActivity(calls, { providerKind: "codex" }).get(
      "read_context"
    )
    expect(row?.caller).toEqual({
      name: "Writer",
      logo: expect.stringContaining("claude.svg"),
    })
    expect(row?.peer).toBeUndefined()
  })
})

describe("ToolCallGroup folding", () => {
  it("shows Claude CLI in both collapsed summaries and keeps the Codex actor and native command text", () => {
    const tools = ["claude --version", "claude auth status", "git status"].map(
      (command, index) => ({
        ...bash(String(index), command),
        providerKind: "codex",
        durationMs: 1000,
      })
    )
    const closed = renderToStaticMarkup(<ToolCallGroup tools={tools} />)
    const folded = render(tools)
    for (const html of [closed, folded]) {
      expect(html).toContain("Codex CLI")
      expect(html).toContain("3 steps")
      expect(html).toContain("3.0s")
      expect(html.match(/data-command-cli="claude"/g)).toHaveLength(1)
      expect(html).toContain("/providers/claude.svg")
      expect(html).toContain("Claude CLI")
    }
    expect(folded).toContain(
      "Ran command ×3 · claude --version, claude auth status, git status"
    )
  })

  it.each(
    [
      "claude --version",
      ["powershell.exe", "-NoProfile", "-Command", "claude auth status"],
      "cd src && /usr/local/bin/claude -p 'hello'",
      '& "C:\\Program Files\\Claude\\CLAUDE.EXE" --version',
      "bash -lc 'echo hello | claude -p'",
      "FOO=1 claude.cmd --version",
    ].map((command) => ({ command }))
  )("keeps a failed command marked as failed for $command", ({ command }) => {
    const html = renderToStaticMarkup(
      <ToolCallItem
        tc={{
          ...bash("failed", ""),
          name: "command_execution",
          input: { command },
          state: "output-error",
          error: "Permission denied",
        }}
      />
    )
    expect(html).toContain('data-command-cli="claude"')
    expect(html).toContain("Ran command")
    expect(html).toContain('data-tool-step="failed"')
    expect(html).toContain("Failed")
  })

  it.each([
    "Get-Content .claude/settings.json",
    "Get-Command claude",
    "cat /opt/bin/claude",
    "echo 'first; claude --version'",
    'printf "read\\nclaude auth status"',
    "git status # check; claude auth status",
    "claude-helper auth status",
    "claude.md",
  ])("ignores mentions in %s", (command) => {
    const html = render([bash("a", command), grokRead("b", "claude")])
    expect(html).not.toContain("data-command-cli")
  })

  it.each([
    ["grok_cli", "grok.svg"],
    ["claude", "claude.svg"],
    ["codex", "openai.svg"],
  ])(
    "uses the %s provider logo for completed activity",
    (providerKind, logo) => {
      const html = renderToStaticMarkup(
        <ToolCallGroup tools={[{ ...bash("done", "pwd"), providerKind }]} />
      )
      expect(html).toContain(`/providers/${logo}`)
      expect(html).not.toContain("lucide-wrench")
    }
  )
  it.each([
    { name: "Grep", input: { pattern: "auth" }, orb: "searching" },
    { name: "Edit", input: { file_path: "src/auth.ts" }, orb: "shaping" },
    { name: "Bash", input: { command: "npm test" }, orb: "working" },
  ])(
    "animates the current $name activity, not an earlier completed tool",
    ({ name, input, orb }) => {
      const html = renderToStaticMarkup(
        <ToolCallGroup
          streaming
          tools={[
            bash("complete", "npm install"),
            { id: "active", name, input, state: "input-available" },
          ]}
        />
      )
      expect(html).toContain(`data-agent-orb="${orb}"`)
      expect(html).toContain('aria-expanded="false"')
      expect(html).not.toContain("data-step-list")
    }
  )

  it("stops the activity animation after tool completion even while the turn streams", () => {
    const html = renderToStaticMarkup(
      <ToolCallGroup streaming tools={[bash("complete", "npm test")]} />
    )
    expect(html).not.toContain("data-agent-orb")
    expect(html).toContain("1 step")
  })

  it("uses the current web action in the closed summary and the open tool card", () => {
    const tools = [
      {
        id: "weather",
        name: "web_search",
        input: { query: "Wetter Bocholt" },
        state: "input-available" as const,
      },
    ]
    const closed = renderToStaticMarkup(
      <ToolCallGroup streaming tools={tools} />
    )
    expect(closed).toContain("Searching the web · Wetter Bocholt")
    expect(closed).not.toContain("data-step-list")
    const opened = renderToStaticMarkup(
      <ToolCallGroup streaming defaultOpen tools={tools} />
    )
    expect(opened).toContain("Searching the web for ")
    expect(opened).not.toContain("Searched files")
  })

  it("keeps a saved group closed even with output previews enabled", () => {
    const html = renderToStaticMarkup(
      <ToolCallGroup
        showToolDetails
        shellToolPartsExpanded
        editToolPartsExpanded
        tools={[
          bash("complete", "npm test"),
          {
            id: "edit",
            name: "Edit",
            input: { file_path: "src/a.ts" },
            state: "output-error",
            error: "Failed",
          },
        ]}
      />
    )
    expect(html).toContain("2 steps")
    expect(html).toContain("1 failed")
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain("data-step-list")
  })

  it("shows a streaming command's partial output in opened details even when a sibling finished later", () => {
    const html = renderToStaticMarkup(
      <ToolCallGroup
        defaultOpen
        showToolDetails
        streaming
        tools={[
          bash("a", "echo 1"),
          bash("b", "echo 2"),
          {
            ...bash("active", "npm test"),
            state: "input-available",
            output: "Running suite 4",
          },
          bash("done", "echo 3"),
        ]}
      />
    )
    expect(html).toContain('data-tool-step="running"')
    expect(html).toContain('data-agent-orb="working"')
    expect(html).toContain("Running suite 4")
    expect(html).toContain('aria-label="Open the full output"')
    expect(foldMarkers(html)).toEqual([])
  })

  it.each([
    [
      "Edit",
      { file_path: "src/a.ts", old_string: "removed text", new_string: "" },
      "removed text",
    ],
    [
      "fileChange",
      {
        changes: [
          { path: "src/a.ts", diff: "@@ -1 +1 @@\n-old\n+replacement" },
        ],
      },
      "replacement",
    ],
  ] as const)(
    "shows %s edits even when there is no replacement string",
    (name, input, expected) => {
      const html = render([
        { id: "edit", name, input, state: "output-available" },
      ])
      expect(html).toContain('data-tool-step="complete"')
      expect(html).toContain('data-step-output=""')
      expect(html).toContain(expected)
    }
  )

  it("shows failed tool output instead of only a generic failure label", () => {
    const html = render([
      {
        ...bash("failed", "npm test"),
        state: "output-error",
        error: "Tool failed",
        output: {
          error: { message: "Permission denied\nCheck workspace trust." },
        },
      },
    ])
    expect(html).toContain("Permission denied")
    expect(html).toContain("Check workspace trust.")
    expect(html).toContain("Copy error details")
    expect(html).toContain("<details>")
    expect(html).not.toContain("No further error details")
  })
  it.each([
    ["Read", "User denied the action", "User denied the action"],
    [
      "mcp__test__check",
      "Tool failed",
      { content: [{ type: "text", text: "Not available" }] },
    ],
  ] as const)(
    "shows a %s refusal only once when it is also the entire result",
    (name, error, output) => {
      const html = render([
        { id: name, name, input: {}, state: "output-error", error, output },
      ])
      expect(html).toContain("Copy error details")
      expect(html).toContain(
        typeof output === "string" ? output : "Not available"
      )
      expect(html).not.toContain('data-step-output=""')
    }
  )

  it("keeps the result alongside an unrelated failure", () => {
    const html = render([
      {
        id: "partial",
        name: "Read",
        input: { file_path: "file.ts" },
        state: "output-error",
        error: "Connection lost",
        output: "partial output",
      },
    ])
    expect(html).toContain("Connection lost")
    expect(html).toContain('data-step-output=""')
    expect(html).toContain("partial output")
  })

  it("keeps a failed step closed until it is opened", () => {
    const html = renderToStaticMarkup(
      <ToolCallItem
        tc={{
          ...bash("failed", "npm test"),
          state: "output-error",
          error: "Tool failed",
          output: { error: { message: "Permission denied" } },
        }}
      />
    )
    expect(html).not.toContain("Copy error details")
    expect(html).toContain('aria-expanded="false"')
  })
  it("keeps runtime failure details visible at narrow widths", () => {
    const html = render(
      [],
      [
        {
          id: "error",
          label: "Connection to provider failed",
          detail: "The provider is retrying this request.",
          diagnostics: "Type: transport_error",
          tone: "error",
          kind: "runtime.error",
          createdAt: "2026-09-14T12:00:00Z",
        },
      ]
    )
    expect(html).toContain("The provider is retrying this request.")
    expect(html).toContain("Type: transport_error")
    expect(html).not.toContain("sm:inline")
  })
  it("folds four identical runs into one counted row", () => {
    const html = render([
      bash("a", "npm test"),
      bash("b", "npm test"),
      bash("c", "npm test"),
      bash("d", "npm test"),
    ])
    expect(foldMarkers(html)).toEqual(["×4"])
  })

  it("leaves a run below the threshold alone", () => {
    // MIN_FOLDED_RUN_LENGTH is 3: folding two rows would hide as much as it
    // saves, and the count would read as noise.
    const html = render([bash("a", "npm test"), bash("b", "npm test")])
    expect(foldMarkers(html)).toEqual([])
  })

  it("folds same-action rows and spells out what differed", () => {
    const html = render([
      bash("a", "npm test"),
      bash("b", "git status"),
      bash("c", "npm run lint"),
      bash("d", "ls"),
    ])
    expect(foldMarkers(html)).toEqual(["×4"])
    expect(html).toContain(
      "Ran command ×4 · npm test, git status, npm run lint, +1"
    )
  })

  it("folds each action run separately instead of merging across them", () => {
    const html = render([
      bash("a", "npm test"),
      bash("b", "npm test"),
      bash("c", "npm test"),
      grokRead("d", "C:\\repo\\apps\\ui\\src\\a.tsx"),
      bash("e", "npm run lint"),
      bash("f", "npm run lint"),
      bash("g", "npm run lint"),
    ])
    expect(foldMarkers(html)).toEqual(["×3", "×3"])
    expect(html).toContain("Ran command ×3 · npm test")
    expect(html).toContain("Ran command ×3 · npm run lint")
  })

  it("folds the identical hook rows that several plugins produce per turn", () => {
    const hook = (
      id: string,
      label: string,
      detail?: string
    ): ToolCallGroupWorkEntry => ({
      id,
      label,
      ...(detail ? { detail } : {}),
      tone: "info",
      kind: label.startsWith("Hook started")
        ? "hook.started"
        : "hook.completed",
      createdAt: "2026-09-17T01:30:28.988Z",
    })
    const html = render(
      [],
      [
        hook("s1", "Hook started: SessionStart:resume"),
        hook("s2", "Hook started: SessionStart:resume"),
        hook("s3", "Hook started: SessionStart:resume"),
        hook("c1", "Hook completed", "success"),
        hook("c2", "Hook completed", "success"),
        hook("c3", "Hook completed", "success"),
      ]
    )
    expect(foldMarkers(html)).toEqual(["×3", "×3"])
    expect(html).toContain("Hook started: SessionStart:resume ×3")
    expect(html).toContain("Hook completed ×3 · success")
  })

  it("never folds a failed hook away", () => {
    const failed: ToolCallGroupWorkEntry = {
      id: "f",
      label: "Hook failed",
      detail: "exit code 1",
      tone: "error",
      kind: "hook.completed",
      createdAt: "2026-09-17T01:30:29.000Z",
    }
    const html = render(
      [],
      [failed, { ...failed, id: "g" }, { ...failed, id: "h" }]
    )
    expect(foldMarkers(html)).toEqual([])
  })

  it("names the files of a folded Grok read run", () => {
    const html = render([
      grokRead("a", "C:\\repo\\apps\\ui\\src\\a.tsx"),
      grokRead("b", "C:\\repo\\apps\\ui\\src\\b.tsx"),
      grokRead("c", "C:\\repo\\apps\\ui\\src\\c.tsx"),
      grokRead("d", "C:\\repo\\apps\\ui\\src\\d.tsx"),
    ])
    expect(foldMarkers(html)).toEqual(["×4"])
    expect(html).toContain("Read file ×4 · a.tsx, b.tsx, c.tsx, +1")
  })
})

describe("ToolCallGroup ACP rows", () => {
  it("shows the file of a Grok read, links it, and previews its text", () => {
    const html = render([grokRead("r", "C:\\repo\\apps\\ui\\src\\a.tsx")])
    expect(html).toContain("Read file")
    expect(html).toContain(">a.tsx<")
    expect(html).toContain(
      'aria-label="Open C:/repo/apps/ui/src/a.tsx in editor"'
    )
    expect(html).toContain(">1</span>")
    expect(html).toContain("export {}")
    expect(html).toContain(">tsx<")
    // The result envelope is not the result.
    expect(html).not.toContain("FileContent")
    expect(html).not.toContain("toolCallId")
  })

  it("labels a Grok search by its pattern and scope, never as a read", () => {
    const html = render([
      {
        id: "g",
        name: "grep",
        title: "readFile",
        kind: "search",
        input: {
          variant: "Grep",
          pattern: "readFile",
          path: null,
          glob: "apps/ui/src/**/*.ts",
        },
        output: {
          content: [
            {
              type: "content",
              content: { type: "text", text: "found 0 matches" },
            },
          ],
        },
        state: "output-available",
      },
    ])
    expect(html).toContain("Searched files")
    expect(html).toContain(">readFile<")
    expect(html).toContain("in apps/ui/src/**/*.ts")
    expect(html).not.toContain("Read file")
    expect(html).not.toContain("Ran command")
    expect(html).not.toContain("in editor")
  })

  it("does not turn a search scoped to a path containing 'command' into a command", () => {
    const html = render([
      {
        id: "g2",
        name: "grep",
        title: "isSlashCommand",
        kind: "search",
        input: {
          variant: "Grep",
          pattern: "isSlashCommand",
          path: "C:\\repo\\apps\\ui\\src\\lib\\slash-command-runtime.ts",
        },
        output: "found 2 matches",
        state: "output-available",
      },
    ])
    expect(html).toContain("Searched files")
    expect(html).toContain("in slash-command-runtime.ts")
    expect(html).not.toContain("Ran command")
  })

  it("shows the directory of a Grok list without an editor link", () => {
    const html = render([
      {
        id: "l",
        name: "list_dir",
        title: "List `C:\\repo\\apps\\shell`",
        kind: "other",
        input: {
          variant: "ListDir",
          target_directory: "C:\\repo\\apps\\shell",
        },
        output: {
          rawOutput: {
            type: "ListDir",
            Content: { content: "- shell/\n  - main.cjs" },
          },
        },
        state: "output-available",
      },
    ])
    expect(html).toContain("Listed directory")
    expect(html).toContain(">shell<")
    expect(html).toContain("main.cjs")
    expect(html).not.toContain("in editor")
  })

  it("renders nothing at all when there is no work to show", () => {
    // A group that renders an empty shell leaves a stray gap between messages.
    expect(render([])).toBe("")
  })
})
