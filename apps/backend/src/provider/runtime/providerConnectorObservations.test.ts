import { describe, expect, it } from "vitest"
import {
  getRuntimeConnectorSnapshot,
  observeClaudeRuntimeConnectors,
  observeCodexRuntimeConnectors,
} from "./providerConnectorObservations"

const claudeInit = (mcp_servers: unknown[]) => ({
  type: "system",
  subtype: "init",
  mcp_servers,
  tools: ["mcp__claude_ai_not_connected__read"],
  cwd: "/private/path",
})

const app = {
  id: "private",
  name: "Figma",
  isAccessible: true,
  isEnabled: true,
  installUrl: "private",
}

describe("runtime connector observations", () => {
  it("only exposes Claude.ai names and connection states from the init envelope", () => {
    const adapter = {}
    const rows = [
      {
        name: "claude.ai Google Drive",
        status: "connected",
        config: { url: "private" },
      },
      { name: "claude.ai google drive", status: "connected" },
      { name: "claude.ai Linear", status: "disabled" },
      { name: "claude.ai Slack", status: "needs-auth", error: "private" },
      { name: "claude.ai Stripe", status: "pending" },
      { name: "claude.ai GitHub", status: "failed" },
      { name: "claude.ai Fake", status: "connected", scope: "project" },
      { name: "Local", status: "connected" },
      { name: "claude.ai Incomplete" },
      { name: "claude.ai https://private.test", status: "connected" },
      null,
    ]
    observeClaudeRuntimeConnectors(adapter, {
      ...claudeInit(rows),
      type: "user",
    })
    expect(getRuntimeConnectorSnapshot(adapter)).toBeUndefined()
    observeClaudeRuntimeConnectors(adapter, claudeInit(rows))
    const result = getRuntimeConnectorSnapshot(adapter)
    const source = "claude-ai"
    const observedAt = result?.observedAt
    expect(observedAt).toMatch(/Z$/)
    expect(result).toEqual({
      source,
      observedAt,
      items: [
        { name: "Google Drive", source, observedAt, status: "available" },
        { name: "Linear", source, observedAt, status: "disabled" },
        { name: "Slack", source, observedAt, status: "unavailable" },
        { name: "Stripe", source, observedAt, status: "unavailable" },
        { name: "GitHub", source, observedAt, status: "unavailable" },
      ],
    })
  })

  it("replaces a prior Claude list on empty init or an authentication transition", () => {
    const adapter = {}
    const init = claudeInit([{ name: "claude.ai Gmail", status: "connected" }])
    for (const change of [
      claudeInit([]),
      { type: "auth_status", isAuthenticating: true },
      { type: "auth_status", error: "private" },
    ]) {
      observeClaudeRuntimeConnectors(adapter, init)
      expect(getRuntimeConnectorSnapshot(adapter)?.items).toHaveLength(1)
      observeClaudeRuntimeConnectors(adapter, change)
      expect(getRuntimeConnectorSnapshot(adapter)?.items).toEqual([])
    }
  })

  it("requires both Codex flags, excludes the public directory and drops private fields", () => {
    const adapter = {}
    observeCodexRuntimeConnectors(adapter, "app/list/updated", {
      data: [
        app,
        { ...app, name: "Docs", isEnabled: false },
        { ...app, name: "Unlinked", isAccessible: false },
        { ...app, name: "Missing", isEnabled: undefined },
        { ...app, name: "Invalid", isAccessible: "true" },
        { ...app, name: "private@example.test" },
        { ...app, name: "a".repeat(101) },
        { ...app, name: "line\nbreak" },
        null,
      ],
    })
    const result = getRuntimeConnectorSnapshot(adapter)
    const source = "codex-app"
    const observedAt = result?.observedAt
    expect(observedAt).toMatch(/Z$/)
    expect(result).toEqual({
      source,
      observedAt,
      items: [
        { name: "Figma", source, observedAt, status: "available" },
        { name: "Docs", source, observedAt, status: "disabled" },
      ],
    })
  })

  it("keeps generations separate even with identical instance IDs and a shared home", () => {
    const previous = { instanceId: "work", home: "/home" }
    const current = { ...previous }
    observeCodexRuntimeConnectors(previous, "app/list/updated", { data: [app] })
    expect(getRuntimeConnectorSnapshot(current)).toBeUndefined()
    observeCodexRuntimeConnectors(current, "app/list/updated", { data: [] })
    observeCodexRuntimeConnectors(previous, "app/list/updated", { data: [app] })
    expect(getRuntimeConnectorSnapshot(current)?.items).toEqual([])
    expect(getRuntimeConnectorSnapshot(previous)?.items).toHaveLength(1)
  })

  it("invalidates old Codex data on account changes without trusting unrelated notifications", () => {
    const adapter = {}
    for (const change of ["account/updated", "account/login/completed"]) {
      observeCodexRuntimeConnectors(adapter, "app/list/updated", {
        data: [app],
      })
      observeCodexRuntimeConnectors(
        adapter,
        "mcpServer/startupStatus/updated",
        { data: [] }
      )
      observeCodexRuntimeConnectors(adapter, "app/list/updated", { data: null })
      expect(getRuntimeConnectorSnapshot(adapter)?.items).toHaveLength(1)
      observeCodexRuntimeConnectors(adapter, change, { email: "private" })
      expect(getRuntimeConnectorSnapshot(adapter)?.items).toEqual([])
    }
  })
})
