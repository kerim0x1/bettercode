import type { ChatThread } from "@betterc0de/schema"
import { describe, expect, it } from "vitest"
import { builtinProviders } from "@/lib/builtin-providers"
import { directoryItems } from "./live-catalog"
import { dashboardData } from "./live-dashboard"
import { usageCsv } from "@/components/usage-page"

const codex = builtinProviders.find((provider) => provider.id === "codex")!
const catalog = { servers: [], skills: [], isInstalled: () => false }
const project = { servers: [], skills: [] }
const now = new Date(2026, 1, 1, 12)
const stamp = now.toISOString()

describe("Workspace data", () => {
  it("keeps local MCP controls separate from project and provider tools with the same name", () => {
    const server = {
      id: "local",
      name: "GitHub",
      enabled: false,
      source: "codex",
    }
    const items = directoryItems(
      "integrations",
      {
        ...catalog,
        servers: [server, { id: "other", name: "GitHub", source: "claude" }],
      },
      { ...codex, tools: [{ id: "mcp__github__pull", displayName: "Pull" }] },
      {
        skills: [],
        servers: [
          {
            id: "project",
            type: "local",
            name: "GitHub",
            enabled: true,
            sourcePath: ".mcp.json",
            command: "example",
            args: [],
            env: {},
          },
        ],
      }
    ).filter((row) => row.name === "GitHub")
    expect(items.map((row) => row.key)).toEqual([
      "local:local",
      "project:project",
      "provider:GitHub",
    ])
    expect(items.filter((row) => row.server).map((row) => row.server)).toEqual([
      server,
    ])
    expect(items.map((row) => row.enabled)).toEqual([false, true, true])
  })
  it("leaves other providers' configurations out of detection", () => {
    const rows = directoryItems(
      "integrations",
      {
        ...catalog,
        servers: [{ id: "mcp-supabase", source: "claude", name: "Supabase" }],
      },
      codex,
      project
    )
    const supabase = rows.find((row) => row.name === "Supabase")
    expect(supabase?.item?.id).toBe("mcp-supabase")
    expect(supabase?.enabled).toBeUndefined()
    expect(supabase?.server).toBeUndefined()
  })
  it("isolates custom CLI homes while keeping workspace servers available", () => {
    const items = directoryItems(
      "integrations",
      {
        ...catalog,
        servers: [
          { id: "personal", name: "Personal", source: "codex" },
          { id: "shared", name: "Shared" },
          { id: "team", name: "Team", source: "codex-work" },
        ],
      },
      { ...codex, providerKind: "codex", providerInstanceId: "codex-work" },
      project
    )
    expect(items.filter((row) => row.server).map((row) => row.key)).toEqual([
      "local:shared",
      "local:team",
    ])
  })
  it("keeps all provider records out of a disabled provider's setup tab", () => {
    const items = directoryItems(
      "integrations",
      {
        ...catalog,
        servers: [
          { id: "personal", name: "Personal", source: "codex" },
          { id: "shared", name: "Shared" },
        ],
      },
      { ...codex, tools: [{ id: "mcp__test__list", displayName: "Test" }] },
      project,
      [{ name: "App", source: "codex-app", status: "reported" }],
      false
    )
    expect(
      items.filter((row) => row.enabled !== undefined).map((row) => row.key)
    ).toEqual(["local:shared"])
  })
  it("distinguishes the native CLI setting when an imported copy was switched on", () => {
    const items = directoryItems(
      "integrations",
      {
        ...catalog,
        servers: [
          { id: "s", name: "Design Review", source: "codex", enabled: true },
        ],
      },
      codex,
      project,
      [{ name: "design_review", source: "mcp", status: "disabled" }]
    )
    const configured = items.filter((row) => row.enabled !== undefined)
    expect(configured.map((row) => row.enabled)).toEqual([true, false])
    expect(configured[1]?.server).toBeUndefined()
    expect(configured[1]?.source).toBe("Codex MCP")
  })
  it("merges CLI labels with their formatted counterpart, but isolates cloud connections", () => {
    const rows = directoryItems(
      "integrations",
      {
        ...catalog,
        servers: [{ id: "s", name: "Design Review", source: "codex" }],
      },
      codex,
      project,
      [
        { name: "design_review", source: "mcp", status: "configured" },
        { name: "Design Review", source: "codex-app", status: "available" },
        { name: "Design Review", source: "codex-app", status: "available" },
      ]
    )
    const design = rows.filter((row) => row.name === "Design Review")
    expect(design).toHaveLength(2)
    expect(design.filter((row) => row.server)).toHaveLength(1)
    expect(design[1]?.server).toBeUndefined()
    expect(design[1]?.connector?.status).toBe("available")
  })
  it("shows Claude history separately from a confirmed tool and does not infer a live connection", () => {
    const claude = builtinProviders.find((p) => p.id === "claude")!
    const rows = directoryItems(
      "integrations",
      catalog,
      {
        ...claude,
        tools: [
          {
            id: "mcp__claude_ai_Google_Drive__list",
            displayName: "List files",
          },
        ],
      },
      project,
      [
        { name: "Google Drive", source: "claude-ai", status: "previous" },
        { name: "Figma", source: "claude-ai", status: "previous" },
        { name: "Slack", source: "claude-ai", status: "unavailable" },
      ]
    )
    expect(rows.filter((row) => row.name === "Google Drive")).toMatchObject([
      { group: "Provider tools", enabled: true },
    ])
    expect(rows.find((row) => row.name === "Figma")).toMatchObject({
      enabled: false,
      group: "Previously connected",
    })
    expect(rows.find((row) => row.name === "Slack")).toMatchObject({
      enabled: false,
      connector: { status: "unavailable" },
    })
  })
  it("filters skills by provider and keeps project content read-only", () => {
    const rows = directoryItems(
      "skills",
      {
        ...catalog,
        skills: [
          { id: "a", name: "Private helper", providerKinds: ["claude"] },
          { id: "b", name: "Active helper", providerKinds: ["codex"] },
        ],
      },
      codex,
      {
        servers: [],
        skills: [
          {
            name: "Active helper",
            id: "c",
            sourcePath: "skills/review",
            content: "Review",
          },
        ],
      }
    )
    expect(rows.some((row) => row.name === "Private helper")).toBe(false)
    expect(rows.find((row) => row.key === "local:b")?.skill?.id).toBe("b")
    expect(rows.find((row) => row.key === "project:c")?.skill).toBeUndefined()
  })
  it("counts saved but unloaded threads, without archived or empty chats", () => {
    const base: ChatThread = {
      id: "a",
      title: "One",
      createdAt: stamp,
      updatedAt: stamp,
      projectName: "One",
      projectPath: "/work/one",
      messages: [],
      messageCount: 1,
    }
    const result = dashboardData(
      [
        base,
        { ...base, id: "b", messageCount: 0 },
        { ...base, id: "c" },
        {
          ...base,
          id: "d",
          createdAt: new Date(2026, 0, 31, 22).toISOString(),
        },
      ],
      ["c"],
      now.getTime()
    )
    expect(result.chats.map((chat) => chat.id)).toEqual(["a", "d"])
    expect(result.monthly).toBe(1)
    expect(result.projects).toBe(1)
    expect(result.series.at(-1)?.chats).toBe(1)
  })
  it("leaves missing prices blank in the exported daily report", () => {
    const day = { date: "2026-02-01", tokens: 1234, sessions: 2, share: 1 }
    const data = usageCsv([
      { ...day, cost: null },
      { ...day, cost: 0 },
      { ...day, cost: 0.1 + 0.2 },
    ])
    expect(data.split("\r\n").slice(1)).toEqual([
      "2026-02-01,1234,2,",
      "2026-02-01,1234,2,0",
      "2026-02-01,1234,2,0.3",
    ])
  })
})
