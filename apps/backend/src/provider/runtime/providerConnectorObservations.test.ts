import { describe, expect, it, vi } from "vitest"
import { deferred } from "../../testUtils/deferred"
import {
  claudeConnectorSnapshot,
  codexConnectorSnapshot,
  getRuntimeConnectorSnapshot,
  observeClaudeRuntimeConnectors,
  observeCodexRuntimeConnectors,
  syncAccountConnectors,
  type RuntimeConnectorSnapshot,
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
  it("shares automatic reads and prefers the complete result over partial session notifications", async () => {
    const reply = deferred<RuntimeConnectorSnapshot>()
    const adapter = { listAccountConnectors: vi.fn(() => reply.promise) }
    const request = syncAccountConnectors(adapter, false)
    const duplicate = syncAccountConnectors(adapter, false)
    const directory = { data: [{ ...app, isAccessible: false }] }
    observeCodexRuntimeConnectors(adapter, "app/list/updated", directory)
    expect(getRuntimeConnectorSnapshot(adapter)).toBeUndefined()
    observeCodexRuntimeConnectors(adapter, "app/list/updated", {
      data: [{ ...app, name: "Partial" }],
    })
    const full = codexConnectorSnapshot([app])
    reply.resolve(full)
    await Promise.all([request, duplicate])
    expect(getRuntimeConnectorSnapshot(adapter)).toEqual(full)
    observeCodexRuntimeConnectors(adapter, "app/list/updated", directory)
    await syncAccountConnectors(adapter, false)
    expect(getRuntimeConnectorSnapshot(adapter)).toEqual(full)
    expect(adapter.listAccountConnectors).toHaveBeenCalledOnce()
  })

  it("lets one manual refresh supersede a slow automatic read and keeps its empty result", async () => {
    const auto = deferred<RuntimeConnectorSnapshot>()
    const refresh = deferred<RuntimeConnectorSnapshot>()
    const listAccountConnectors = vi
      .fn()
      .mockReturnValueOnce(auto.promise)
      .mockReturnValueOnce(refresh.promise)
    const adapter = { listAccountConnectors }
    const slow = syncAccountConnectors(adapter, false)
    const manual = syncAccountConnectors(adapter, true)
    const duplicate = syncAccountConnectors(adapter, true)
    const joined = syncAccountConnectors(adapter, false)
    const empty = codexConnectorSnapshot([])
    refresh.resolve(empty)
    await Promise.all([slow, manual, duplicate, joined])
    auto.resolve(codexConnectorSnapshot([app]))
    await slow
    observeCodexRuntimeConnectors(adapter, "app/list/updated", { data: [app] })
    await syncAccountConnectors(adapter, false)
    expect(getRuntimeConnectorSnapshot(adapter)).toEqual(empty)
    expect(listAccountConnectors.mock.calls).toEqual([
      [{ force: false }],
      [{ force: true }],
    ])
  })

  it.each(["success", "failure"])(
    "keeps both panes waiting for a replacement refresh on %s",
    async (result) => {
      const auto = deferred<RuntimeConnectorSnapshot>()
      const refresh = deferred<RuntimeConnectorSnapshot>()
      const adapter = {
        listAccountConnectors: vi
          .fn()
          .mockReturnValueOnce(auto.promise)
          .mockReturnValueOnce(refresh.promise),
      }
      const finished = vi.fn()
      const first = syncAccountConnectors(adapter, false).finally(finished)
      const second = syncAccountConnectors(adapter, false)
      const manual = syncAccountConnectors(adapter, true)
      auto.resolve(codexConnectorSnapshot([]))
      await new Promise((resolve) => setImmediate(resolve))
      expect(finished).not.toHaveBeenCalled()
      expect(getRuntimeConnectorSnapshot(adapter)).toBeUndefined()
      const requests = [first, second, manual]
      if (result === "failure") {
        refresh.reject(new Error("private diagnostic"))
        await Promise.all(
          requests.map((request) =>
            expect(request).rejects.toThrow(
              "Could not update account connectors."
            )
          )
        )
      } else {
        const current = codexConnectorSnapshot([app])
        refresh.resolve(current)
        await Promise.all(requests)
        expect(getRuntimeConnectorSnapshot(adapter)).toEqual(current)
      }
      expect(finished).toHaveBeenCalledOnce()
    }
  )

  it("detaches a pending login on sign-out and accepts the next account immediately", async () => {
    const old = deferred<RuntimeConnectorSnapshot>()
    const next = deferred<RuntimeConnectorSnapshot>()
    const adapter = {
      listAccountConnectors: vi
        .fn()
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(next.promise),
    }
    const stale = syncAccountConnectors(adapter, false)
    observeCodexRuntimeConnectors(adapter, "account/updated", {
      authMode: null,
    })
    observeCodexRuntimeConnectors(adapter, "app/list/updated", { data: [app] })
    expect(getRuntimeConnectorSnapshot(adapter)?.items).toEqual([])
    observeCodexRuntimeConnectors(adapter, "account/login/completed", {
      success: true,
    })
    const fresh = syncAccountConnectors(adapter, false)
    expect(adapter.listAccountConnectors).toHaveBeenCalledTimes(2)
    old.resolve(codexConnectorSnapshot([app]))
    await stale
    expect(getRuntimeConnectorSnapshot(adapter)?.items).toEqual([])
    const current = codexConnectorSnapshot([{ ...app, name: "Docs" }])
    next.resolve(current)
    await fresh
    expect(getRuntimeConnectorSnapshot(adapter)).toEqual(current)
  })

  it("keeps a failed Claude login empty until a new login or direct account response", async () => {
    const rows = [{ name: "claude.ai Drive", status: "connected" }]
    const current = claudeConnectorSnapshot(rows)
    const adapter = {
      listAccountConnectors: vi.fn().mockResolvedValue(current),
    }
    await syncAccountConnectors(adapter, false)
    observeClaudeRuntimeConnectors(adapter, claudeInit([]))
    expect(getRuntimeConnectorSnapshot(adapter)).toEqual(current)
    observeClaudeRuntimeConnectors(adapter, {
      type: "assistant",
      error: "authentication_failed",
    })
    observeClaudeRuntimeConnectors(adapter, claudeInit(rows))
    expect(getRuntimeConnectorSnapshot(adapter)?.items).toEqual([])
    await syncAccountConnectors(adapter, false)
    expect(adapter.listAccountConnectors).toHaveBeenCalledTimes(2)
    expect(getRuntimeConnectorSnapshot(adapter)).toEqual(current)
  })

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
