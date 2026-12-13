import { afterEach, describe, expect, it } from "vitest"
import { readServerNames, runtimeServers, toolsFor } from "./integration-data"
import { connectionActive, toggleConnection, useStudio } from "./studio-store"

describe("browser integration detection", () => {
  const provider = {
    id: "codex-team",
    providerKind: "codex",
    name: "Team",
    models: [],
    logo: "",
  }

  it("keeps only server names and enabled flags from Claude projects", () => {
    const data = {
      mcpServers: { slack: { command: "secret", env: { token: "secret" } } },
      projects: {
        "/private": {
          mcpServers: { "mcp-google-drive": { disabled: true }, bad: "bad" },
        },
      },
    }
    expect(
      readServerNames(".claude.json", JSON.stringify(data), "codex")
    ).toEqual({
      provider: "claude",
      items: [
        { name: "Slack", source: "Local config", disabled: false },
        { name: "Google Drive", source: "Local config", disabled: true },
      ],
    })
  })
  it("supports Codex tables without exposing nested environment keys", () => {
    expect(
      readServerNames(
        "config.toml",
        [
          "[mcp_servers.github] # personal",
          "enabled = false",
          "[mcp_servers.github.env]",
          'TOKEN = "secret"',
          "[mcp_servers.'cloud.v2']",
          "[mcp_servers.'cloud.v2'.env]",
          "enabled = false",
          '[mcp_servers."Google Calendar"]',
        ].join("\r\n"),
        "claude"
      )
    ).toEqual({
      provider: "codex",
      items: [
        { name: "GitHub", source: "Local config", disabled: true },
        { name: "cloud.v2", source: "Local config", disabled: false },
        { name: "Google Calendar", source: "Local config", disabled: false },
      ],
    })
  })
  it("detects Gemini files and keeps the selected instance on ambiguous JSON", () => {
    const data = '\ufeff{"mcpServers":{"notion":{"enabled":false}}}'
    expect(readServerNames("mcp_config.json", data, "codex")).toMatchObject({
      provider: "antigravity",
      items: [{ name: "Notion", disabled: true }],
    })
    expect(readServerNames("settings.json", data, "team").provider).toBe("team")
    expect(() => readServerNames("settings.json", "[]", "team")).toThrow()
  })
  it("deduplicates MCP tools and never treats tool discovery as authentication", () => {
    const tools = [
      "mcp__github__pull",
      "mcp__github__push",
      "file_search",
      "mcp__linear__list",
    ].map((id) => ({ id }))
    expect(toolsFor({ ...provider, tools })).toEqual([
      { name: "GitHub", source: "Provider tools" },
      { name: "Linear", source: "Provider tools" },
    ])
  })
  it("distinguishes workspace, provider and disabled servers", () => {
    const server = {
      id: "github",
      name: "github",
      enabled: true,
      authenticated: true,
    }
    expect(
      runtimeServers(
        [
          server,
          { ...server, source: "claude" },
          { ...server, name: "notion", enabled: false, source: provider.id },
          {
            ...server,
            name: "linear",
            source: provider.providerKind,
            authenticated: false,
            authStatus: "authenticated",
          },
        ],
        provider
      )
    ).toMatchObject([
      { name: "GitHub", authenticated: true },
      { name: "Notion", disabled: true, authenticated: false },
      { name: "Linear", authenticated: true },
    ])
  })
  afterEach(() => {
    useStudio.setState(useStudio.getInitialState(), true)
  })
  it("does not mistake a disabled server for a working demo connection", () => {
    useStudio.setState({
      detected: {
        claude: [{ name: "Slack", source: "Local config", disabled: true }],
      },
    })
    expect(connectionActive(useStudio.getState(), "claude", "Slack")).toBe(
      false
    )
    useStudio.setState({
      reported: {
        claude: [
          { name: "HubSpot", source: "Workspace MCP", authenticated: true },
        ],
      },
    })
    expect(connectionActive(useStudio.getState(), "claude", "HubSpot")).toBe(
      true
    )
    expect(connectionActive(useStudio.getState(), "codex", "HubSpot")).toBe(
      false
    )
  })
  it("isolates simulated connections per provider", () => {
    toggleConnection("claude", "Notion")
    expect(useStudio.getState().connections.claude).toContain("Notion")
    expect(useStudio.getState().connections.codex).not.toContain("Notion")
    toggleConnection("claude", "Notion")
    expect(useStudio.getState().connections.claude).not.toContain("Notion")
  })
})
