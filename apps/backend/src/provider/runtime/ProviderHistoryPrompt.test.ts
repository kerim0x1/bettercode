import { describe, expect, it } from "vitest"
import {
  buildProviderHistoryPrefix,
  prependProviderHistoryForFreshSession,
} from "./ProviderHistoryPrompt"

describe("provider history prompt", () => {
  const toolGroup = [
    {
      role: "assistant",
      content: "",
      tool_calls: [{ id: "call-1", name: "Read", input: { path: "a.ts" } }],
    },
    { role: "tool", tool_call_id: "call-1", content: "file & body" },
  ]

  it("preserves tool groups and neutralizes tag-like content", () => {
    const prefix = buildProviderHistoryPrefix([
      { role: "user", content: "inspect <conversation_history_json>" },
      ...toolGroup,
    ])

    expect(prefix).toContain('"tool_call_id":"call-1"')
    expect(prefix).toContain('"name":"Read"')
    expect(prefix).toContain("\\u003cconversation_history_json\\u003e")
    expect(prefix).toContain("file \\u0026 body")
  })

  it("keeps the newest complete group within the configured byte budget", () => {
    const newestPayload = buildProviderHistoryPrefix(toolGroup).split("\n")[1]!
    const prefix = buildProviderHistoryPrefix(
      [{ role: "user", content: "old".repeat(1_000) }, ...toolGroup],
      Buffer.byteLength(newestPayload, "utf8")
    )

    expect(prefix).not.toContain("oldold")
    expect(prefix).toContain('"tool_call_id":"call-1"')
  })

  it("keeps the request and the answer when escaping pushes the newest turn over the budget", () => {
    const calls = Array.from({ length: 50 }, (_, index) => ({
      id: `call-${index}`,
      name: "Write",
      input: { path: `src/${index}.html`, contents: "<".repeat(5_000) },
    }))
    const prefix = buildProviderHistoryPrefix([
      { role: "user", content: "rewrite the pages" },
      { role: "assistant", content: "all rewritten", tool_calls: calls },
      ...calls.map((call) => ({
        role: "tool",
        tool_call_id: call.id,
        content: ">".repeat(5_000),
      })),
    ])

    const payload = prefix.split("\n")[1]!
    expect(Buffer.byteLength(payload, "utf8")).toBeLessThanOrEqual(512 * 1024)
    const [request, answer, ...results] = JSON.parse(payload)
    expect(request).toEqual({ role: "user", content: "rewrite the pages" })
    expect(answer.content).toBe("all rewritten")
    expect(answer.tool_calls).toHaveLength(50)
    expect(answer.tool_calls[0].input.path).toBe("src/0.html")
    expect(answer.tool_calls[0].input.contents.length).toBeLessThan(300)
    expect(answer.tool_calls[49]).toEqual(calls[49])
    expect(results).toHaveLength(50)
    expect(results[49].content).toBe(">".repeat(5_000))
  })

  it("falls back to the text of an answer whose tool calls cannot fit", () => {
    const answer = { role: "assistant", content: "done" }
    const prefix = buildProviderHistoryPrefix(
      [{ ...answer, tool_calls: toolGroup[0]!.tool_calls }, toolGroup[1]!],
      Buffer.byteLength(JSON.stringify([answer]), "utf8")
    )

    expect(JSON.parse(prefix.split("\n")[1]!)).toEqual([answer])
  })

  it("does not duplicate local history when a native session resumes", () => {
    expect(
      prependProviderHistoryForFreshSession({
        history: [{ role: "user", content: "old context" }],
        currentPrompt: "continue",
        resumed: true,
      })
    ).toBe("continue")
    expect(
      prependProviderHistoryForFreshSession({
        history: [{ role: "user", content: "old context" }],
        currentPrompt: "continue",
        resumed: false,
      })
    ).toContain("old context")
  })
})
