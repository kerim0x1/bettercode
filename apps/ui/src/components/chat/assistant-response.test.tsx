// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { splitAssistantDialogue } from "@/lib/assistant-dialogue"
import { turnTeam, type TurnTeam } from "@/lib/team-activity"
import { AnswerHeading, turnProvider } from "./answer-heading"
import { AssistantResponse } from "./assistant-response"

const ui = vi.hoisted(() => ({ affectUI: true, demoAvailable: false }))
vi.mock("@/lib/ui-preview", () => ui)
vi.mock("@/components/ai-elements/streamdown-plugins", () => ({
  useStreamdownPlugins: () => ({}),
}))

const render = (text: string, streaming = false, team?: TurnTeam) => {
  const host = document.createElement("div")
  host.innerHTML = renderToStaticMarkup(
    <AssistantResponse providerKind="codex" streaming={streaming} team={team}>
      {text}
    </AssistantResponse>
  )
  return host
}

describe("reported dialogue", () => {
  const catalog = {
    id: "models",
    name: "mcp__betterc0de_orchestrator__available_models",
    input: {},
    output: {
      structuredContent: {
        models: [
          {
            modelKey: "g",
            providerKind: "antigravity",
            modelId: "gemini-4-neon",
            name: "Gemini 4 Neon",
          },
        ],
      },
    },
  }
  const assigned = (name: string, threadId: string) => ({
    id: threadId,
    name: "mcp__betterc0de_orchestrator__spawn_agent",
    input: { name, modelKey: "g" },
    output: { structuredContent: { threadId, name, memberId: "g" } },
  })

  it.each([true, false])(
    "styles only recorded worker quotes, streaming %s",
    (streaming) => {
      const team = turnTeam([
        assigned("Neon 1", "one"),
        assigned("Neon 2", "two"),
        catalog,
      ])
      const text =
        "Started.\n\n🤖 **Neon 1**\n> Hallo **Kerim**!\n> Schön, dass du da bist!\n\n🤖 **Neon 2**\n\n> Viele Grüße.\n\nDone."
      const host = render(text, streaming, team)
      const names = host.querySelectorAll('[data-dialogue-speaker="worker"]')
      expect(names).toHaveLength(2)
      expect(names[0]?.querySelector("img")?.src).toContain("gemini.svg")
      expect(names[1]?.querySelector("small")?.textContent).toBe(
        "Gemini 4 Neon"
      )
      expect(host.querySelector("blockquote")).toBeNull()
      expect(host.querySelector("button")).toBeNull()
      expect(
        host.querySelector('li [data-streamdown="strong"]')?.textContent
      ).toBe("Kerim")
      expect(host.textContent).toContain("Schön, dass du da bist!")
      expect(host.textContent).toContain("Viele Grüße.")
      expect(host.textContent).not.toContain("🤖")
      expect(host.textContent).toMatch(/^Started\..*Done\.$/s)
    }
  )

  it("leaves unassigned, ambiguous, fenced and incomplete quotes alone", () => {
    const quote = "🤖 **Neon 1**\n> Hello!"
    const team = turnTeam([assigned("Neon 1", "one"), catalog])
    const ambiguous = turnTeam([
      assigned("Neon 1", "one"),
      assigned("Neon 1", "two"),
      assigned("Neon 1", "two"),
      catalog,
    ])
    expect(splitAssistantDialogue(quote)).toBeNull()
    expect(splitAssistantDialogue(quote, ambiguous.speakers)).toBeNull()
    for (const text of [
      "~~~\n" + quote + "\n~~~",
      "**Neon 1**\n> ",
      "**Neon 3**\n> Hello",
      "**Neon 1**\n\nSomething else\n> Hello",
    ]) {
      expect(splitAssistantDialogue(text, team.speakers)).toBeNull()
    }
  })

  it("recognizes the speaker labels from orchestrated conversations", () => {
    const host = render(
      "🟠 **Opus 5.5** – Hallo!\n\n**Codex** · Morgen!\n\n**Grok** · **Ja**.\n\nUnd weiter."
    )
    expect(
      Array.from(
        host.querySelectorAll<HTMLElement>("[data-dialogue-speaker]"),
        (n) => n.dataset.dialogueSpeaker
      )
    ).toEqual(["Claude", "OpenAI", "Grok"])
    expect(host.querySelector('[data-streamdown="strong"]')?.textContent).toBe(
      "Ja"
    )
    expect(host.textContent).toContain("Und weiter.")
  })
  it.each([true, false])(
    "preserves Markdown around and inside the exchange, streaming %s",
    (streaming) => {
      const host = render(
        [
          "Ich habe **Claude Sonnet 5.5** gefragt.",
          "**Ich:** „Kommst du mit?“",
          "**Claude:** „Ja, **gerne**.“",
          "**Ich**: „Wann?“",
          "Claude: „Jetzt.“",
          "[Quelle](https://example.com)",
        ].join("\n\n"),
        streaming
      )
      const labels = host.querySelectorAll("[data-dialogue-speaker]")
      expect(labels).toHaveLength(4)
      expect(labels[0]?.querySelector("img")?.src).toContain("openai.svg")
      expect(labels[0]?.textContent).toContain("Ich")
      for (const index of [1, 3]) {
        expect(labels[index]?.querySelector("img")?.src).toContain("claude.svg")
        expect(labels[index]?.textContent).toContain("Claude")
        expect(labels[index]?.querySelector("small")?.textContent).toBe(
          "Sonnet 5.5"
        )
      }
      expect(
        host.querySelector('li [data-streamdown="strong"]')?.textContent
      ).toBe("gerne")
      expect(
        host.querySelector('button[title^="https://example.com"]')?.textContent
      ).toBe("Quelle")
      expect(host.textContent).toContain("„Jetzt.“")
    }
  )

  it("supports consecutive single-line turns, other speakers and single quoted answers", () => {
    const pair = render("Codex: First\r\n__Claude:__ Next\r\nGemini: Last")
    expect(
      Array.from(
        pair.querySelectorAll<HTMLElement>("[data-dialogue-speaker]"),
        (node) => node.dataset.dialogueSpeaker
      )
    ).toEqual(["OpenAI", "Claude", "Gemini"])
    expect(
      render("Claude: “Hello”").querySelector("[data-dialogue-speaker]")
        ?.textContent
    ).toContain("Claude")
    expect(
      render("**Claude Sonnet 5.5:** „Ja.“").querySelector("img")?.src
    ).toContain("claude.svg")
  })

  it("keeps an ambiguous model or a model in an older paragraph out of the quote", () => {
    for (const intro of [
      "Claude Sonnet 5.5 and Claude Opus 5.5",
      "Claude Haiku 4.5\n\nElsewhere",
    ]) {
      expect(
        render(intro + "\n\nClaude: „Ja.“").querySelector("small")
      ).toBeNull()
    }
  })

  it.each([
    "Ordinary **Claude** mentions.",
    "**Claude:** CLI configuration",
    "Ich: Frag mal.\n\n**Claude:** ",
    "    Claude: „An example“\n    Ich: „More code“",
    "~~~text\nClaude: „An example“\nIch: Hi\n~~~",
    "> Claude: „Hi“\n> Ich: Hello",
    "- Claude: „Hi“\n- Gemini: Hello",
    "## Claude: „Hi“",
    "| Claude: „Hi“ | Gemini |\n| --- | --- |",
    "Claude: „[Hi][1]“\n\n[1]: https://example.com",
    "Note: Claude: „Hi“",
    "Claude: „Hi“\n\n" + "a".repeat(200_001),
  ])("leaves other Markdown untouched (%#)", (text) => {
    expect(splitAssistantDialogue(text)).toBeNull()
  })

  it("keeps existing presentation in the classic UI", () => {
    ui.affectUI = false
    try {
      const host = render("**Claude:** „Hello“")
      expect(host.querySelector("[data-dialogue-speaker]")).toBeNull()
      expect(
        host.querySelector('[data-streamdown="strong"]')?.textContent
      ).toBe("Claude:")
    } finally {
      ui.affectUI = true
    }
  })
})

describe("answer attribution", () => {
  it("uses a single top-level provider and ignores child activity", () => {
    const codex = { providerKind: "codex" }
    const claude = { providerKind: "claude" }
    expect(turnProvider([codex], [{ ...claude, parentToolId: "parent" }])).toBe(
      "codex"
    )
    expect(turnProvider([codex], [claude])).toBeUndefined()
    expect(
      turnProvider([{ ...claude, parentAgentId: "parent" }])
    ).toBeUndefined()
    expect(turnProvider(undefined)).toBeUndefined()
  })

  it("uses the recorded model even with other providers in the activity stream", () => {
    const html = renderToStaticMarkup(
      <AnswerHeading modelId="claude-sonnet-4-5" providerKind="codex" />
    )
    expect(html).toContain("claude.svg")
    expect(html).toContain("Claude")
    expect(html).not.toContain("Codex")
    expect(
      renderToStaticMarkup(<AnswerHeading providerKind="codex" />)
    ).toContain("Codex")
    expect(renderToStaticMarkup(<AnswerHeading />)).toContain("Agent")
  })
})
