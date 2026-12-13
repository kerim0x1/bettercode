import fs from "node:fs/promises"
import path from "node:path"
import os from "node:os"
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest"
import { httpContracts } from "@betterc0de/schema/http-contracts"
import { codexAccountAppSnapshot } from "../provider/runtime/codex/CodexAppDirectory"
import {
  claudeConnectorSnapshot,
  codexConnectorSnapshot,
  observeClaudeRuntimeConnectors,
  observeCodexRuntimeConnectors,
} from "../provider/runtime/providerConnectorObservations"
import {
  collectProviderConnectors,
  providerAppDirectory,
} from "./provider-connectors"

let home: string
beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "betterc0de-connectors-"))
})
afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(home, { recursive: true, force: true })
})

async function write(rel: string, value: unknown) {
  const full = path.join(home, rel)
  await fs.mkdir(path.dirname(full), { recursive: true })
  await fs.writeFile(
    full,
    typeof value === "string" ? value : JSON.stringify(value)
  )
  return full
}

const read = (provider: "codex" | "claude") =>
  collectProviderConnectors({
    driver: provider,
    provider,
    config: { homePath: home },
  })

describe("CLI connector discovery", () => {
  it("searches only the current Codex account response, without starting more CLI probes", async () => {
    const app = {
      name: "Design",
      id: "connector_design",
      isAccessible: false,
      isEnabled: true,
      installUrl: "https://chatgpt.com/apps/design/connector_design",
      distributionChannel: "DEFAULT_OAI_CATALOG",
      appMetadata: { email: "private" },
    }
    const listAccountConnectors = vi
      .fn()
      .mockImplementation(async () =>
        codexAccountAppSnapshot([
          app,
          { name: "Linked", isAccessible: true, isEnabled: true },
        ])
      )
    const instance = {
      driver: "codex",
      provider: "codex",
      config: { homePath: home },
      adapter: { listAccountConnectors },
    } as const
    observeCodexRuntimeConnectors(instance.adapter, "app/list/updated", {
      data: [app],
    })
    expect(providerAppDirectory(instance, "", 0)).toBeNull()
    const account = await collectProviderConnectors(instance, "auto")
    expect(account.items).toMatchObject([
      { name: "Linked", status: "available" },
    ])
    expect(JSON.stringify(account)).not.toMatch(
      /installUrl|connector_design|Design|private/
    )
    const page = providerAppDirectory(instance, "des", 0)
    expect(page).toEqual({
      items: [{ name: "Design", slug: "design", id: "connector_design" }],
      total: 1,
    })
    expect(httpContracts.providerAppDirectory.response.parse(page)).toEqual(
      page
    )
    expect(providerAppDirectory(instance, "", 24)).toEqual({
      items: [],
      total: 1,
    })
    expect(providerAppDirectory({ ...instance, adapter: {} }, "", 0)).toBeNull()
    expect(
      providerAppDirectory({ ...instance, provider: "claude" }, "", 0)
    ).toBeNull()
    expect(
      providerAppDirectory(
        {
          ...instance,
          environment: [{ name: "CODEX_API_KEY", value: "private" }],
        },
        "",
        0
      )
    ).toBeNull()
    expect(listAccountConnectors).toHaveBeenCalledOnce()

    observeCodexRuntimeConnectors(instance.adapter, "account/updated", {
      authMode: null,
    })
    expect(providerAppDirectory(instance, "", 0)).toBeNull()
    await collectProviderConnectors(instance, "auto")
    expect(providerAppDirectory(instance, "", 0)).toEqual(page)
    listAccountConnectors.mockResolvedValueOnce(codexConnectorSnapshot([]))
    await collectProviderConnectors(instance, "force")
    expect(providerAppDirectory(instance, "", 0)).toBeNull()
  })

  it("reads files offline, reuses fresh account results, and never revives revoked apps on disk", async () => {
    await write("cache/codex_apps_tools/index.json", {
      tools: [{ connector_name: "Old" }],
    })
    await write("config.toml", "[mcp_servers.local]")
    const active = codexConnectorSnapshot([
      { name: "Drive", isAccessible: true, isEnabled: true },
      { name: "Blocked", isAccessible: true, isEnabled: false },
    ])
    const listAccountConnectors = vi
      .fn()
      .mockResolvedValueOnce(active)
      .mockResolvedValueOnce(codexConnectorSnapshot([]))
      .mockRejectedValueOnce(new Error("private diagnostic"))
    const instance = {
      driver: "codex",
      provider: "codex",
      config: { homePath: home },
      adapter: { listAccountConnectors },
    } as const
    const local = { name: "local", source: "mcp", status: "configured" }
    const offline = await collectProviderConnectors(instance)
    expect(offline.items).toMatchObject([
      local,
      { name: "Old", status: "reported" },
    ])
    expect(listAccountConnectors).not.toHaveBeenCalled()
    const first = await collectProviderConnectors(instance, "auto")
    expect(first.items).toMatchObject([
      { name: "Blocked", status: "disabled" },
      { name: "Drive", status: "available" },
      local,
    ])
    expect(await collectProviderConnectors(instance, "auto")).toEqual(first)
    expect(await collectProviderConnectors(instance, "force")).toEqual({
      items: [local],
      partial: false,
    })
    expect(await collectProviderConnectors(instance, "force")).toEqual({
      items: [local],
      partial: true,
    })
    expect(await collectProviderConnectors(instance)).toEqual({
      items: [local],
      partial: false,
    })
    expect(listAccountConnectors.mock.calls).toEqual([
      [{ force: false }],
      [{ force: true }],
      [{ force: true }],
    ])
  })

  it.each(["codex", "claude"] as const)(
    "marks expired or failed %s availability as cached and retries automatically",
    async (provider) => {
      const active =
        provider === "codex"
          ? codexConnectorSnapshot([
              { name: "Docs", isAccessible: true, isEnabled: true },
            ])
          : claudeConnectorSnapshot([
              { name: "claude.ai Docs", status: "connected" },
            ])
      const cached = provider === "codex" ? "reported" : "previous"
      const missing = Object.assign(new Error("private path"), {
        code: "ENOENT",
      })
      const listAccountConnectors = vi
        .fn()
        .mockResolvedValueOnce(active)
        .mockRejectedValueOnce(missing)
        .mockResolvedValue(active)
      const instance = {
        driver: provider,
        provider,
        config: { homePath: home },
        adapter: { listAccountConnectors },
      }
      const now = vi.spyOn(Date, "now").mockReturnValue(0)
      const live = await collectProviderConnectors(instance, "auto")
      expect(live.items[0]?.status).toBe("available")
      const failed = await collectProviderConnectors(instance, "force")
      expect(failed).toMatchObject({
        items: [{ name: "Docs", status: cached }],
        partial: true,
      })
      expect(await collectProviderConnectors(instance, "auto")).toEqual(live)
      now.mockReturnValue(60_001)
      expect((await collectProviderConnectors(instance)).items[0]?.status).toBe(
        cached
      )
      expect(await collectProviderConnectors(instance, "auto")).toEqual(live)
      expect(listAccountConnectors).toHaveBeenCalledTimes(4)
    }
  )

  it("falls back to labeled disk history after a failed first probe, but never through an account overlay", async () => {
    await write("cache/codex_apps_tools/index.json", {
      tools: [{ connector_name: "Old" }],
    })
    const instance = {
      driver: "codex",
      provider: "codex",
      config: { homePath: home },
      adapter: {
        listAccountConnectors: vi
          .fn()
          .mockRejectedValue(new Error("private diagnostic")),
      },
    } as const
    const offline = await collectProviderConnectors(instance, "auto")
    expect(offline).toMatchObject({
      partial: true,
      items: [{ name: "Old", status: "reported" }],
    })
    expect(JSON.stringify(offline)).not.toContain("private")
    const isolated = await collectProviderConnectors(
      {
        ...instance,
        config: { homePath: home, shadowHomePath: "other" },
      },
      "auto"
    )
    expect(isolated).toEqual({ partial: true, items: [] })
  })

  it("discards a prior login even when sign-out occurs during a local settings read", async () => {
    await write("config.toml", "[mcp_servers.local]")
    const adapter = {}
    observeCodexRuntimeConnectors(adapter, "app/list/updated", {
      data: [{ name: "Old", isAccessible: true, isEnabled: true }],
    })
    vi.spyOn(fs, "readFile").mockImplementationOnce(async () => {
      observeCodexRuntimeConnectors(adapter, "account/updated", {
        authMode: null,
      })
      return "[mcp_servers.local]"
    })
    const result = await collectProviderConnectors({
      driver: "codex",
      provider: "codex",
      config: { homePath: home },
      adapter,
    })
    expect(result.items).toEqual([
      { name: "local", source: "mcp", status: "configured" },
    ])
  })

  it("reports Claude history separately, without reading commands, credentials or other projects into the response", async () => {
    await write(".claude.json", {
      mcpServers: {
        github: { command: "never-run-me", env: { key: "private" } },
      },
      projects: { other: { mcpServers: { hidden: { url: "private" } } } },
      claudeAiMcpEverConnected: [
        "claude.ai Google Drive",
        "claude.ai Google Drive",
        "not a cloud connector",
        "claude.ai https://secret.invalid",
      ],
    })
    await write(".claude/settings.json", {
      mcpServers: {
        Slack: { disabled: true, headers: { Authorization: "private" } },
      },
    })
    const snapshot = await read("claude")
    expect(snapshot.partial).toBe(false)
    expect(snapshot.items).toEqual([
      { name: "github", source: "mcp", status: "configured" },
      { name: "Google Drive", source: "claude-ai", status: "previous" },
      { name: "Slack", source: "mcp", status: "disabled" },
    ])
    expect(httpContracts.providerConnectors.response.parse(snapshot)).toEqual(
      snapshot
    )
    expect(
      httpContracts.providerConnectors.response.safeParse({
        ...snapshot,
        items: [{ ...snapshot.items[0], args: ["private"] }],
      }).success
    ).toBe(false)
  })

  it("respects CLAUDE_CONFIG_DIR and accepts partial reads without leaking paths", async () => {
    await write(".mcp.json", { mcpServers: { Notion: { url: "private" } } })
    await write(".claude.json", "malformed")
    const result = await collectProviderConnectors({
      driver: "claude",
      provider: "claude",
      environment: [{ name: "CLAUDE_CONFIG_DIR", value: home }],
    })
    expect(result).toEqual({
      partial: true,
      items: [{ name: "Notion", source: "mcp", status: "configured" }],
    })
  })

  it("reads only server-like entries from a bare .mcp.json, and filters account labels", async () => {
    await write(".claude/.mcp.json", {
      Docs: { command: "never-run-me" },
      Note: { text: "private" },
    })
    await write(".claude.json", {
      Other: { url: "private" },
      claudeAiMcpEverConnected: ["claude.ai test@private.test"],
    })
    expect((await read("claude")).items).toEqual([
      { name: "Docs", source: "mcp", status: "configured" },
    ])
  })
  it("keeps login-specific cached tools out of explicit API profiles", async () => {
    await write(".claude.json", {
      claudeAiMcpEverConnected: ["claude.ai Office"],
      mcpServers: { docs: {} },
    })
    await write("cache/codex_apps_tools/test.json", {
      tools: [{ connector_name: "Office" }],
    })
    await write("config.toml", "[mcp_servers.docs]")
    for (const [provider, name] of [
      ["codex", "OPENAI_API_KEY"],
      ["claude", "ANTHROPIC_AUTH_TOKEN"],
    ] as const) {
      const adapter = { listAccountConnectors: vi.fn() }
      if (provider === "codex") {
        observeCodexRuntimeConnectors(adapter, "app/list/updated", {
          data: [{ name: "Drive", isAccessible: true, isEnabled: true }],
        })
      }
      const result = await collectProviderConnectors(
        {
          driver: provider,
          provider,
          adapter,
          config: { homePath: home },
          environment: [{ name, value: "fixture" }],
        },
        "force"
      )
      expect(adapter.listAccountConnectors).not.toHaveBeenCalled()
      expect(result.items.map((item) => item.name)).toEqual(["docs"])
    }
  })
  it("combines the latest Codex tool list with MCP names and provider flags", async () => {
    await write(
      "config.toml",
      [
        'instructions = """',
        "[mcp_servers.fake]",
        '"""',
        '[mcp_servers."docs.api"]',
        'command = "private"',
        '[mcp_servers."docs.api".env]',
        'SECRET = "private"',
        "[mcp_servers.local]",
        "enabled = false # deliberately off",
        "[apps.app_1]",
        "enabled=false",
      ].join("\n")
    )
    const old = await write("cache/codex_apps_tools/old.json", {
      tools: [{ connector_name: "Removed" }],
    })
    await fs.utimes(old, 0, 0)
    await write("cache/codex_apps_tools/current.json", {
      tools: [
        {
          connector_id: "app_1",
          connector_name: "Notion",
          tool_name: "private",
        },
        { connector_name: "Drive" },
        { connector_name: "Drive" },
      ],
      tool_list_meta: {
        "provider/apps": [
          {
            connectorId: "app_2",
            connectorName: "Figma",
            connectorDescription: "private",
          },
        ],
      },
    })
    const snapshot = await read("codex")
    expect(snapshot.partial).toBe(false)
    expect(snapshot.items.map(({ name, status }) => [name, status])).toEqual([
      ["docs.api", "configured"],
      ["Drive", "reported"],
      ["Figma", "reported"],
      ["local", "disabled"],
      ["Notion", "disabled"],
    ])
    expect(JSON.stringify(snapshot)).not.toContain("private")
    expect(
      httpContracts.providerConnectors.response.safeParse(snapshot).success
    ).toBe(true)
  })

  it("prefers an active Claude observation over history and keeps it scoped to one adapter", async () => {
    await write(".claude.json", {
      claudeAiMcpEverConnected: ["claude.ai Old"],
      mcpServers: { workspace: {} },
    })
    const instance = {
      driver: "claude",
      provider: "claude",
      config: { homePath: home },
      adapter: {},
    } as const
    observeClaudeRuntimeConnectors(instance.adapter, {
      type: "system",
      subtype: "init",
      mcp_servers: [
        { name: "claude.ai Slack", status: "connected", extra: "private" },
        { name: "claude.ai Figma", status: "needs-auth" },
      ],
    })
    const result = await collectProviderConnectors(instance)
    expect(result.items.map((item) => [item.name, item.status])).toEqual([
      ["Figma", "unavailable"],
      ["Slack", "available"],
      ["workspace", "configured"],
    ])
    expect(
      httpContracts.providerConnectors.response.safeParse(result).success
    ).toBe(true)
    expect(JSON.stringify(result)).not.toContain("private")
    expect((await read("claude")).items.some((i) => i.name === "Old")).toBe(
      true
    )
  })

  it("does not revive Codex cached apps after a live empty list or through a shared login overlay", async () => {
    await write("cache/codex_apps_tools/test.json", {
      tools: [{ connector_name: "Old" }],
    })
    await write("config.toml", "[mcp_servers.local]")
    const instance = {
      driver: "codex",
      provider: "codex",
      config: { homePath: home },
      adapter: {},
    } as const
    const overlay = path.join(home, "missing-overlay")
    const isolated = await collectProviderConnectors({
      ...instance,
      config: { ...instance.config, shadowHomePath: overlay },
    })
    expect(isolated.items.map((i) => i.name)).toEqual(["local"])
    await expect(fs.stat(overlay)).rejects.toMatchObject({ code: "ENOENT" })
    observeCodexRuntimeConnectors(instance.adapter, "app/list/updated", {
      data: [],
    })
    expect(
      (await collectProviderConnectors(instance)).items.map((i) => i.name)
    ).toEqual(["local"])
    expect((await read("codex")).items.some((i) => i.name === "Old")).toBe(true)
  })
  it("does not revive a removed, revoked or disabled app from stale tools", async () => {
    const tools = await write("cache/codex_apps_tools/old.json", {
      tools: ["Notion", "Figma", "Slack"].map((connector_name) => ({
        connector_name,
      })),
    })
    await fs.utimes(tools, 0, 0)
    const directory = await write("cache/codex_app_directory/index.json", {
      connectors: [
        { name: "Slack", isEnabled: false, isAccessible: true },
        { name: "Figma", isEnabled: true, isAccessible: false },
      ],
    })
    expect((await read("codex")).items).toEqual([
      {
        name: "Slack",
        source: "codex-app",
        status: "disabled",
        observedAt: expect.any(String),
      },
    ])
    await write("cache/codex_app_directory/index.json", { connectors: [] })
    expect((await read("codex")).items).toEqual([])
    await fs.utimes(directory, 1, 1)
    await fs.utimes(tools, 2, 2)
    expect((await read("codex")).items).toHaveLength(3)
  })
  it("ignores unlinked entries in the public directory and works with no CLI files", async () => {
    expect(await read("codex")).toEqual({ items: [], partial: false })
    await write("cache/codex_app_directory/index.json", {
      connectors: [
        { name: "Notion", isEnabled: true, isAccessible: false },
        {
          name: "Slack",
          isEnabled: true,
          isAccessible: true,
          logoUrl: "private",
        },
      ],
    })
    expect((await read("codex")).items).toEqual([
      {
        name: "Slack",
        source: "codex-app",
        status: "reported",
        observedAt: expect.any(String),
      },
    ])
  })
})
