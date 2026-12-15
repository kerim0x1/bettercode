import type { ChatThread } from "@betterc0de/schema"
import { describe, expect, it } from "vitest"
import { builtinProviders } from "@/lib/builtin-providers"
import { claudeAppLink, claudeAppSuggestions } from "./claude-directory"
import { resolveAppMark } from "./app-mark"
import {
  catalogLink,
  directoryItems,
  directoryView,
  withCodexApps,
} from "./live-catalog"
import { dashboardData } from "./live-dashboard"
import { usageCsv } from "@/components/usage-page"

const codex = builtinProviders.find((provider) => provider.id === "codex")!
const catalog = { servers: [], skills: [], isInstalled: () => false }
const project = { servers: [], skills: [] }
const now = new Date(2026, 1, 1, 12)
const stamp = now.toISOString()

describe("Workspace data", () => {
  it.each(["claude", "claude-terminal"])(
    "keeps %s marketplace links separate from CLI access and editable servers",
    (kind) => {
      const provider = { ...codex, id: kind, providerKind: kind }
      const rows = directoryItems(
        "integrations",
        {
          ...catalog,
          servers: [{ id: "slack-local", name: "Slack", enabled: true }],
        },
        provider,
        project,
        [
          { name: "Figma", source: "claude-ai", status: "available" },
          { name: "Nimble", source: "claude-ai", status: "unavailable" },
        ]
      )
      const available = directoryView(rows, "Available", "", "apps")
      const choices = [...available.groups.values()].flat()
      expect(choices).toHaveLength(claudeAppSuggestions.length - 2)
      expect(choices.some((row) => row.name === "Slack")).toBe(true)
      expect(
        choices.every(
          (row) =>
            !row.server &&
            !row.item &&
            !!row.description &&
            !!resolveAppMark(row.name) &&
            !!claudeAppLink(row.name)
        )
      ).toBe(true)
      expect(new Set(choices.map((row) => claudeAppLink(row.name))).size).toBe(
        choices.length
      )
      expect(available.connected).toBe(1)
      expect(available.needsAccess).toBe(1)
      expect(
        directoryView(rows, "Servers", "Slack", "apps").groups.get(
          "Workspace servers"
        )?.[0]?.server?.id
      ).toBe("slack-local")
      expect(claudeAppLink("Slack")).toBe(
        "https://claude.ai/directory/597f662f-36de-437e-836e-5a81013cbfbe"
      )
      expect(claudeAppLink("Nimble")).toBe(
        "https://claude.ai/directory/41105597-badd-4563-aba3-88fe45348857"
      )
      for (const name of [
        "Slack/custom",
        "https://invalid.test",
        "__proto__",
        "Figma - Private",
      ])
        expect(claudeAppLink(name)).toBeNull()
    }
  )

  it("uses the provider's directory for unlinked apps without attaching a workspace install handle", () => {
    const rows = directoryItems("integrations", catalog, codex, project, [
      { name: "GitHub", source: "codex-app", status: "available" },
      { name: "Canva", source: "mcp", status: "configured" },
    ])
    const app = { name: "Canva", id: "connector_canva", slug: "canva-design" }
    const scoped = withCodexApps(rows, { items: [app], total: 1 })
    const all = directoryView(scoped, "All", "", "apps")
    expect(all.connected).toBe(1)
    expect(all.groups.size).toBe(2)
    const available = directoryView(scoped, "Available", "design", "apps")
    const [item] = [...available.groups.values()].flat()
    expect(item?.app).toEqual(app)
    expect(item?.item).toBeUndefined()
    expect(item?.server).toBeUndefined()
    expect(catalogLink(item?.app)).toBe(
      "https://chatgpt.com/apps/canva-design/connector_canva"
    )
    expect(catalogLink({ ...app, id: "/external" })).toBeNull()
    expect(catalogLink({ ...app, slug: "../../other" })).toBeNull()
    expect(
      directoryView(withCodexApps(rows, null), "Available", "", "apps").groups
        .size
    ).toBe(0)
  })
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
    ).filter((row) => row.name === "GitHub" && row.channel === "server")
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
    expect(configured[1]?.source).toBe("Codex settings")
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
    const accounts = directoryView(rows, "All", "Google Drive", "apps")
    expect(accounts.groups.get("Previously connected")).toMatchObject([
      { name: "Google Drive", enabled: false },
    ])
    expect(accounts.connected).toBe(0)
    expect(
      directoryView(rows, "Servers", "Google Drive", "apps").groups.get(
        "Provider tools"
      )
    ).toMatchObject([{ group: "Provider tools", enabled: true }])
    expect(rows.find((row) => row.name === "Figma")).toMatchObject({
      enabled: false,
      group: "Previously connected",
    })
    expect(rows.find((row) => row.name === "Slack")).toMatchObject({
      enabled: false,
      connector: { status: "unavailable" },
    })
  })
  it("counts verified apps only and keeps workspace records behind Servers", () => {
    const rows = directoryItems(
      "integrations",
      {
        ...catalog,
        servers: [
          { id: "s", name: "Figma" },
          { id: "docs", name: "OpenaiDeveloperDocs" },
        ],
      },
      codex,
      project,
      [
        { name: "figma", source: "codex-app", status: "available" },
        { name: "notion", source: "codex-app", status: "reported" },
        { name: "Slack", source: "codex-app", status: "disabled" },
        { name: "node_repl", source: "mcp", status: "configured" },
      ]
    )
    const all = directoryView(rows, "All", "", "apps")
    expect(all).toMatchObject({
      connected: 1,
      reported: 1,
      needsAccess: 1,
      servers: 3,
    })
    expect([...all.groups.keys()].slice(0, 3)).toEqual([
      "Codex apps",
      "Needs attention",
      "Last reported by Codex",
    ])
    expect(all.groups.get("Codex apps")).toMatchObject([
      { name: "Figma", channel: "account" },
    ])
    expect(
      [...all.groups.values()]
        .flat()
        .some((row) => row.server || row.channel === "server")
    ).toBe(false)
    expect(
      [...directoryView(rows, "Connected", "", "apps").groups.values()]
        .flat()
        .map((i) => i.name)
    ).toEqual(["Figma"])
    expect(directoryView(rows, "Available", "Figma", "apps").groups.size).toBe(
      0
    )
    const servers = directoryView(rows, "Servers", "", "apps")
    expect(
      servers.groups.get("Workspace servers")?.map((row) => row.name)
    ).toEqual(["Figma", "OpenAI Developer Docs"])
    expect(servers.groups.get("Codex servers")?.[0]?.name).toBe("Node REPL")
    expect(directoryView(rows, "Servers", "Notion", "apps").groups.size).toBe(0)
  })
  it("keeps a cloud sign-in option even when a server of the same name is enabled", () => {
    const rows = directoryItems(
      "integrations",
      { ...catalog, servers: [{ id: "s", name: "GitHub" }] },
      codex,
      project
    )
    const view = directoryView(rows, "Available", "GitHub", "apps")
    expect(view.connected).toBe(0)
    expect(view.groups.get("Popular")).toMatchObject([
      { name: "GitHub", channel: "suggestion" },
    ])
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
