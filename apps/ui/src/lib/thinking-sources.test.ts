import { describe, expect, it } from "vitest"
import type { ToolCallData } from "@/components/chat/tool-call-item"
import { thinkingSearch } from "./thinking-sources"

const tool = (
  name: string,
  input: unknown,
  extra: Partial<ToolCallData> = {}
): ToolCallData => ({ name, id: name, input, ...extra })

describe("thinkingSearch", () => {
  it("ignores file, shell and chat tools even when their activity bucket or arguments mention web search", () => {
    const local = { pattern: "web search", path: "src" }
    expect(
      thinkingSearch([
        tool("Grep", local, { kind: "web_search" }),
        tool("web_search", local, { title: "Search" }),
        tool("File search updated", { query: "src" }, { kind: "web_search" }),
        tool("search", { query: "URLs" }, { output: "https://example.com" }),
        tool(
          "Bash",
          { command: "echo https://example.com" },
          { title: "WebSearch" }
        ),
        tool("mcp__filesystem__search_files", local),
        tool("mcp__workspace__search", { query: "api" }),
        tool("mcp__betterc0de_chats__search_chats", { query: "hello" }),
        tool("mcp__github__create_issue", { url: "https://github.com" }),
      ])
    ).toEqual({ status: null, sources: [] })
  })

  it("shows Codex queries until results arrive and never creates a search URL", () => {
    const search = tool(
      "web_search",
      {
        query: "vite 6 perf",
        action: { type: "search", queries: ["vite 6 perf", " vite\n  build "] },
      },
      { state: "input-available", output: "working" }
    )
    expect(thinkingSearch([search])).toEqual({
      status: "searching",
      sources: [{ label: "vite 6 perf" }, { label: "vite build" }],
    })
    expect(
      thinkingSearch([
        {
          ...search,
          state: "output-available",
          output: {
            type: "webSearch",
            action: { type: "openPage", url: "https://vite.dev/guide/" },
          },
        },
      ])
    ).toEqual({
      status: "searched",
      sources: [{ label: "vite.dev", href: "https://vite.dev/guide/" }],
    })
  })

  it("reads structured Claude results and the CLI Links line in provider order", () => {
    const url = "https://github.com/vitejs/vite"
    const first = { title: "Vite repository", url }
    const second = { title: "Guide", url: "https://vite.dev/guide/" }
    expect(
      thinkingSearch([
        tool(
          "WebSearch",
          { query: "Vite" },
          { output: { results: [{ tool_use_id: "1", content: [first] }] } }
        ),
        tool(
          "WebSearch",
          { query: "docs" },
          {
            outputPreview:
              "Web search results\nLinks: " +
              JSON.stringify([first, second]) +
              "\n\nSummary",
            state: "output-available",
          }
        ),
        tool("WebFetch", { url }, { completedAt: "2026-01-01T10:00:00Z" }),
      ])
    ).toEqual({
      status: "searched",
      sources: [
        { label: first.title, href: url, brand: "GitHub" },
        { label: second.title, href: second.url, brand: "vite.dev" },
      ],
    })
  })

  it("matches Claude server search titles to links without exposing private labels or URLs", () => {
    const url = "https://docs.example.com/migration"
    const output = [
      "Migration guide",
      url,
      "Release notes",
      "https://github.com/example/releases",
      "token=private",
      "https://setup.example.org/",
      "Signed",
      "https://example.net/?access_token=secret",
    ].join("\r\n")
    expect(
      thinkingSearch([
        tool("WebFetch", { url }, { state: "output-available" }),
        tool("web_search", {}, { providerKind: "claude", output }),
      ]).sources
    ).toEqual([
      { href: url, label: "Migration guide", brand: "docs.example.com" },
      {
        href: "https://github.com/example/releases",
        label: "Release notes",
        brand: "GitHub",
      },
      { href: "https://setup.example.org/", label: "setup.example.org" },
    ])
  })

  it("does not mistake prose, incomplete pairs or other providers' data for Claude result titles", () => {
    const href = "https://example.com/"
    const text = "Local note\n" + href
    for (const search of [
      tool("web_search", {}, { providerKind: "codex", output: text }),
      tool(
        "web_search",
        {},
        { providerKind: "claude", output: text + "\nPartial" }
      ),
      tool("web_search", {}, { providerKind: "claude", output: { text } }),
      tool("mcp__notion__search", {}, { providerKind: "claude", output: text }),
    ]) {
      expect(thinkingSearch([search]).sources).toEqual([
        { href, label: "example.com" },
      ])
    }
  })

  it("keeps the first result title when multiple calls refer to the same URL", () => {
    const url = "https://docs.example.com/"
    const hit = {
      url,
      title: "Reference",
      text: "[unrelated](https://example.org)",
    }
    expect(
      thinkingSearch([
        tool(
          "WebFetch",
          { url: "https://DOCS.example.com" },
          { state: "output-available" }
        ),
        tool(
          "WebSearch",
          {},
          { output: { results: [hit, { ...hit, title: "Mirror" }] } }
        ),
        tool(
          "web_search",
          { action: { type: "findInPage", url } },
          { output: hit.text }
        ),
      ])
    ).toEqual({
      status: "searched",
      sources: [{ label: "Reference", href: url, brand: "docs.example.com" }],
    })
  })

  it("accepts Gemini search results, ACP fetch targets and URL fields without crawling page content", () => {
    const url = "https://example.com/start"
    const body = "References: [other page](https://other.example.com)"
    expect(
      thinkingSearch([
        tool(
          "google_web_search",
          { query: "example" },
          {
            kind: "search",
            output: {
              groundingMetadata: {
                groundingChunks: [{ web: { uri: url, title: "Start" } }],
              },
            },
          }
        ),
        tool("read_url_content", { Url: url }, { kind: "fetch", output: body }),
        tool(
          "WebFetch",
          { url: "http://example.org" },
          { output: { result: body } }
        ),
      ])
    ).toEqual({
      status: "searched",
      sources: [
        { label: "Start", href: url, brand: "example.com" },
        { label: "example.org", href: "http://example.org/" },
      ],
    })
  })

  it("extracts MCP content blocks and uses the named connector for query-only records", () => {
    const url = "https://github.com/example/repo/issues/1"
    const text = JSON.stringify({
      items: [
        { title: "Bug report", html_url: url, url: "https://api.github.com/1" },
      ],
    })
    expect(
      thinkingSearch([
        tool(
          "mcp__github__search_issues",
          { q: "bug" },
          { output: { content: [{ type: "text", text }] } }
        ),
        tool("mcp__codex_apps__google_drive_search", { query: "Agenda" }),
        tool("mcp__notion__notion-search", { query: "Roadmap" }),
        tool("mcp__docs__search", { query: "FAQ" }),
      ])
    ).toEqual({
      status: "searching",
      sources: [
        { label: "Bug report", href: url, brand: "GitHub" },
        { label: "Agenda", brand: "Google Drive" },
        { label: "Roadmap", brand: "Notion" },
        { label: "FAQ", brand: "Docs" },
      ],
    })
  })

  it("honors the native states used by older CLI recordings", () => {
    const search = tool("WebSearch", {}, { output: "https://example.com" })
    for (const state of [
      "failed",
      "cancelled",
      "interrupted",
      "output-denied",
    ]) {
      expect(thinkingSearch([{ ...search, state }])).toEqual({
        status: "failed",
        sources: [],
      })
    }
    expect(thinkingSearch([{ ...search, state: "completed" }])).toEqual({
      status: "searched",
      sources: [{ href: "https://example.com/", label: "example.com" }],
    })
  })

  it("keeps a failed search's error and output out of the sources", () => {
    const failed = tool(
      "WebSearch",
      { query: "example" },
      { state: "output-error", output: "https://example.com" }
    )
    const success = tool(
      "WebSearch",
      { query: "retry" },
      { output: "[Docs](https://docs.example.com)" }
    )
    expect(thinkingSearch([failed, tool("shell", {})])).toEqual({
      status: "failed",
      sources: [],
    })
    expect(thinkingSearch([success, failed])).toEqual({
      status: "searched",
      sources: [
        {
          label: "Docs",
          href: "https://docs.example.com/",
          brand: "docs.example.com",
        },
      ],
    })
  })

  it("rejects unsafe destinations, sensitive labels and unrelated result fields", () => {
    const urls = [
      "file:///workspace/README.md",
      "data:text/html,test",
      "javascript:void(0)",
      "http://localhost:5000",
      "http://10.0.0.1",
      "http://127.1",
      "http://[::1]",
      "http://169.254.169.254/",
      "https://dev.local",
      "http://intranet",
      "https://private.internal",
      "https://user:secret@example.com",
      "https://example.com/?access_token=secret",
      "https://example.com/?X-Amz-Signature=secret",
      "https://example.com/#apiKey=secret",
      "https://example.com/?session=secret",
      "https://example.com/?code=secret",
      "https://example.com/?%74oken=secret",
      "https://example.com/%0A",
      "https://example.com/" + "a".repeat(4096),
    ]
    expect(
      thinkingSearch([
        tool(
          "WebSearch",
          { query: "password=private" },
          {
            output: {
              results: urls.map((url) => ({ title: "Private", url })),
              headers: { url: "https://example.com/hidden" },
            },
          }
        ),
        tool("WebSearch", { query: "Bearer abc" }, { output: "No matches" }),
        tool(
          "WebSearch",
          { query: "https://user:secret@example.com" },
          { output: { url: "https://example.org", title: "token=private" } }
        ),
      ])
    ).toEqual({
      status: "searched",
      sources: [{ label: "example.org", href: "https://example.org/" }],
    })
  })

  it("bounds cyclic, oversized and incomplete results and still reports later pending calls", () => {
    const results: unknown[] = []
    results.push(results)
    const content = "x".repeat(40_000) + "\nhttps://hidden.example.com"
    const partial = "x".repeat(31_976) + "\nhttps://example.com/unfinished"
    const hits = Array.from({ length: 500 }, (_, i) => ({
      title: "A".repeat(500),
      url: "https://example.com/" + i,
    }))
    const search = thinkingSearch([
      tool("WebSearch", {}, { output: { results } }),
      tool("WebSearch", {}, { output: content }),
      tool("WebSearch", {}, { output: partial }),
      tool(
        "WebSearch",
        {},
        { output: 'Links: [{"url":"https://example.com/unfinished' }
      ),
      tool("WebSearch", {}, { output: hits }),
      tool("WebSearch", { query: "later" }),
    ])
    expect(search.status).toBe("searching")
    expect(search.sources).toHaveLength(24)
    expect(search.sources[0]?.href).toBe("https://example.com/0")
    expect(search.sources[0]?.label).toHaveLength(80)
  })
})
