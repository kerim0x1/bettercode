import { describe, it, expect } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { MessageResponse } from "./message"

describe("message Markdown", () => {
  it("keeps loose lists semantic and source references inline and accessible", () => {
    const html = renderToStaticMarkup(
      <MessageResponse>
        {
          "1. **First finding**\n\n   Details in `src/app/page.tsx:12`.\n\n2. Second finding with `Promise.race` at `127.0.0.1`."
        }
      </MessageResponse>
    )
    expect(html).toContain("message-response")
    expect(html).toContain("<ol")
    expect(html).toContain("<li")
    expect(html).toContain("message-source-link")
    expect(html).toContain("Open src/app/page.tsx:12")
    expect(html).toContain("Promise.race")
    expect(html).not.toContain("Open Promise.race")
    expect(html).not.toContain("Open 127.0.0.1")
    expect(html).not.toContain("font-mono text-sm")
    const commands = renderToStaticMarkup(
      <MessageResponse>
        {"Use `/`, `/skills --json` or `/<skill-id>`."}
      </MessageResponse>
    )
    expect(commands).not.toContain("message-source-link")
  })
  it("keeps an agent's links to local files instead of blocking them", () => {
    const html = renderToStaticMarkup(
      <MessageResponse>
        {
          "| File |\n| --- |\n| [candy-cane.png](<C:/Users/me/candy-cane.png>) |\n\n[site](https://example.com)"
        }
      </MessageResponse>
    )
    expect(html).not.toContain("[blocked]")
    expect(html).toContain('title="C:/Users/me/candy-cane.png"')
    expect(html).toContain("candy-cane.png")
  })
  it("renders table controls with a bounded keyboard-accessible scroll region", () => {
    const html = renderToStaticMarkup(
      <MessageResponse>
        {
          "| Skill | Invocation |\n| --- | --- |\n| Code review | `@codex-skill-review` |"
        }
      </MessageResponse>
    )
    expect(html).toContain("message-table-scroll")
    expect(html).toContain("Copy table")
    expect(html).toContain("Expand table")
    expect(html).toContain('tabindex="0"')
    expect(html).toContain("@codex-skill-review")
  })
  it("renders local Markdown images via the inline gallery instead of blocking them", () => {
    const html = renderToStaticMarkup(
      <MessageResponse workspaceRoot="C:/repo">
        {"Here is the render:\n\n![Hero banner](assets/hero.png)"}
      </MessageResponse>
    )
    expect(html).not.toContain("[Image blocked")
    expect(html).toContain('data-slot="chat-markdown-image"')
    expect(html).toContain("Hero banner")
  })
})
