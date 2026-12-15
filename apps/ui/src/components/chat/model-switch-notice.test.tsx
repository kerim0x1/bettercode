import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { ModelSwitchNotice } from "@/components/chat/chat-transcript"

function render(from: string, to: string): string {
  return renderToStaticMarkup(<ModelSwitchNotice from={from} to={to} />)
}

describe("ModelSwitchNotice", () => {
  it("uses a directional arrow and names the incoming Gemini model", () => {
    const html = render("claude-opus-5", "gemini-4-neon")
    expect(html).toContain('role="note"')
    expect(html).toContain("lucide-arrow-right")
    expect(html).toContain("gemini.svg")
    expect(html).toContain(">Gemini 4 Neon</span>")
    expect(html).toContain('class="sr-only">Model switched from ')
    expect(html).not.toContain("gemini-4-neon")
  })

  it("names both models by their display name, not their id", () => {
    const html = render("claude-opus-5", "grok-4.6")
    expect(html).toContain("Opus 5")
    expect(html).toContain("Grok 4.6")
    expect(html).not.toContain("claude-opus-5")
  })

  it("shows the mark of the model taking over, not the one being left", () => {
    const html = render("claude-opus-5", "grok-4.6")
    expect(html).toContain("grok.svg")
    expect(html).not.toContain("claude.svg")
  })

  it("inverts a monochrome mark so it survives a dark background", () => {
    expect(render("claude-opus-5", "grok-4.6")).toContain("dark:invert")
  })

  it("leaves a coloured mark alone", () => {
    const html = render("grok-4.6", "claude-opus-5")
    expect(html).toContain("claude.svg")
    expect(html).not.toContain("dark:invert")
  })

  it("keeps the arrow and raw name for an unknown model", () => {
    // `getModelInfo` reports an unknown id as `{ name: id, logo: "" }`, so the
    // empty logo has to be treated as "no mark" rather than rendered as an
    // <img> with an empty src.
    const html = render("claude-opus-5", "grok-build-0.1")
    expect(html).toContain("grok-build-0.1")
    expect(html).not.toContain("<img")
    expect(html).toContain("lucide-arrow-right")
  })
})
