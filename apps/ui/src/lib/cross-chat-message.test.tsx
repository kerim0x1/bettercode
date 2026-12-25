import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { parseCrossChatMessage } from "./cross-chat-message"
import { CrossChatMessageCard } from "@/components/chat/cross-chat-message-card"

describe("parseCrossChatMessage & CrossChatMessageCard", () => {
  it("parses structured v1 cross-chat envelopes with sender provider, AI model, project, branch and reply flag", () => {
    const raw = [
      '<!-- betterc0de-cross-chat:v1 {"fromThreadId":"thread-1","fromTitle":"was gehtr","fromProviderKind":"codex","fromProviderLabel":"Codex CLI","fromModelId":"gpt-6.2-sol","fromProjectName":"BetterC0de","fromBranch":"perf/faster-desktop","isReply":false} -->',
      "**[From chat: was gehtr]**",
      "",
      "Hallo aus dem anderen Agent!",
    ].join("\n")

    const parsed = parseCrossChatMessage(raw)
    expect(parsed).toMatchObject({
      fromThreadId: "thread-1",
      fromTitle: "was gehtr",
      fromProviderKind: "codex",
      fromProviderLabel: "Codex CLI",
      fromModelId: "gpt-6.2-sol",
      fromProjectName: "BetterC0de",
      fromBranch: "perf/faster-desktop",
      isReply: false,
      body: "Hallo aus dem anderen Agent!",
    })

    const html = renderToStaticMarkup(
      <CrossChatMessageCard
        message={parsed!}
        timestamp="22:53"
        onOpenThread={() => {}}
      />
    )
    expect(html).toContain('data-slot="cross-chat-message-card"')
    expect(html).toContain("Codex CLI")
    expect(html).toContain("GPT-6.2-Sol")
    expect(html).toContain("was gehtr")
    expect(html).toContain("BetterC0de")
    expect(html).toContain("perf/faster-desktop")
    expect(html).toContain("Agent relay")
    expect(html).toContain('aria-label="Open source chat')
    expect(html).toContain("22:53")
    const visible = html.replace(/<[^>]*>/g, "")
    expect(visible.match(/GPT-6.2-Sol/g)).toHaveLength(1)
    expect(visible).not.toContain("Codex CLI")
    expect(html).toContain("Hallo aus dem anderen Agent!")
  })

  it("parses legacy **[From chat: ...]** messages gracefully", () => {
    const parsed = parseCrossChatMessage(
      "**[From chat: Northshore]**\n\nHallo!"
    )
    expect(parsed).toMatchObject({
      fromTitle: "Northshore",
      isReply: false,
      body: "Hallo!",
    })
  })

  it.each([
    ["brackets", "[Bug] Fix login"],
    ["a bracket at the end", "Fix login [urgent]"],
    ["a line break", "Fix login\nand logout"],
  ])("reads the header of a chat with %s in its title", (_name, title) => {
    const header = `**[From chat: ${title} · Codex CLI · gpt-6.2-sol]**\n\n`
    const envelope = JSON.stringify({ fromTitle: title })
    expect(
      parseCrossChatMessage(
        `<!-- betterc0de-cross-chat:v1 ${envelope} -->\n${header}Check [a]\nand b`
      )
    ).toMatchObject({ fromTitle: title, body: "Check [a]\nand b" })
    expect(parseCrossChatMessage(`${header}Check [a]\nand b`)).toMatchObject({
      fromTitle: title,
      fromProviderLabel: "Codex CLI",
      fromModelId: "gpt-6.2-sol",
      body: "Check [a]\nand b",
    })
  })

  it("returns null for ordinary user messages", () => {
    expect(parseCrossChatMessage("Just a normal prompt")).toBeNull()
  })
})
