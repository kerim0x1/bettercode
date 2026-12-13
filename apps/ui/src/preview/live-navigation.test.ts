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
