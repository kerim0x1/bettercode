import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import type { ChatMessage, ToolCall } from "@betterc0de/schema"
import { ChatMessageItem } from "./chat-message-item"
import { StreamingMessage } from "./streaming-message"
import { layoutTurnTools, recordedTurnTools } from "./turn-tool-sequence"

function read(id: string, offset?: number): ToolCall {
  return {
    id,
    name: "Read",
    input: { file_path: "file.ts" },
    state: "output-available",
    output: "contents",
    assistantTextOffset: offset,
    startedAt: "2026-10-12T10:00:00Z",
    completedAt: "2026-10-12T10:00:01Z",
  }
}

describe("tool positions within a CLI answer", () => {
  it("renders commentary, a closed group and the final reply in the same order live and after reload", () => {
    const intro = "Checking the file."
    const msg: ChatMessage = {
      id: "message",
      role: "assistant",
      content: intro + "\n\nThe result is good.",
      createdAt: "2026-10-12T10:00:00Z",
      toolCalls: [read("one", intro.length)],
    }
    const live = renderToStaticMarkup(
      <StreamingMessage
        streamingText={msg.content}
        streamingTools={msg.toolCalls!}
        streamingTasks={[]}
        streamingDiffs={[]}
        streamingPlanText=""
        reasoningText=""
        isReasoning={false}
        isPlanStreaming={false}
        chatMode="agent"
        shimmerPhase={0}
        onOpenPlanModal={() => {}}
      />
    )
    const history = renderToStaticMarkup(
      <ChatMessageItem
        msg={msg}
        idx={0}
        messages={[msg]}
        activityTools={[read("one")]}
        activeThreadId="chat"
        onRetry={() => {}}
        onOpenConfirm={() => {}}
        onOpenPlanModal={() => {}}
      />
    )
    for (const html of [live, history]) {
      const group = html.indexOf("data-turn-steps")
      expect(html.split(intro)).toHaveLength(2)
      expect(html.indexOf(intro)).toBeLessThan(group)
      expect(html.indexOf("The result is good.")).toBeGreaterThan(group)
      expect(html).not.toContain("data-step-list")
    }
  })

  it("keeps simultaneous tools together, including non-ASCII text", () => {
    const one = "Read 🔎"
    const two = one + "\n\nCheck"
    const result = layoutTurnTools(
      two + "\n\nDone",
      [read("a", one.length), read("b", one.length), read("c", two.length)],
      []
    )
    expect(
      result.sections.map((s) => [s.before, s.tools.map((t) => t.id)])
    ).toEqual([
      [one, ["a", "b"]],
      ["\n\nCheck", ["c"]],
    ])
    expect(result.remaining).toBe("\n\nDone")
  })

  it("keeps linked agent calls in their parent tree", () => {
    const text = "One\n\nTwo\n\nThree"
    const tools = [
      read("parent", 3),
      { ...read("child", 8), parentToolId: "parent" },
    ]
    expect(layoutTurnTools(text, tools, []).sections).toMatchObject([
      { before: "One", tools },
    ])
  })

  it.each([
    ["A legacy message", undefined],
    ["A corrected message", 20],
    ["A replacement in the same turn", 3],
    ["Hi\n\nNext", 1],
    ["Hi\n\nNext", 5],
    ["~~~ts\nlet a = 1\n\nlet b = 2\n~~~", 15],
  ] as const)(
    "leaves a whole message intact when no safe boundary remains in %s",
    (text, offset) => {
      const result = layoutTurnTools(text, [read("test", offset)], [])
      expect(result.remaining).toBe(text)
      expect(result.sections[0].before).toEqual("")
    }
  )

  it("keeps the journal result and settles calls interrupted without a result", () => {
    const done = read("done")
    const interrupted = {
      ...read("open", 3),
      state: "output-error" as const,
      error: "Tool interrupted",
    }
    const tools = recordedTurnTools(
      [
        done,
        { ...read("open"), state: "input-available", completedAt: undefined },
      ],
      [{ ...read("done", 2), output: "short" }, interrupted]
    )
    expect(tools).toMatchObject([
      { ...done, assistantTextOffset: 2 },
      interrupted,
    ])
  })

  it("recovers missing calls and arguments from a partial activity page", () => {
    const saved = [
      read("first", 0),
      read("second", 0),
      read("third", 12),
      read("fourth", 12),
      read("fifth", 12),
      { ...read("plan", 12), name: "ExitPlanMode" },
      read("old-id"),
    ]
    const tools = recordedTurnTools(
      [
        { ...read("second"), input: {}, output: "full journal result" },
        read("fourth"),
      ],
      saved
    )
    expect(tools.map((tool) => tool.id)).toEqual([
      "first",
      "second",
      "third",
      "fourth",
      "fifth",
    ])
    expect(tools[1]).toMatchObject({
      assistantTextOffset: 0,
      input: { file_path: "file.ts" },
      output: "full journal result",
    })
  })
})
