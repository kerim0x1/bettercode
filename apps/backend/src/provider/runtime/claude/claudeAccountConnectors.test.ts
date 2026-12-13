import { EventEmitter } from "node:events"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { PassThrough } from "node:stream"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ClaudeTerminalAdapter } from "../claudeTerminal/ClaudeTerminalAdapter"
import { ClaudeAdapter } from "./ClaudeAdapter"

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), terminate: vi.fn() }))
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }))
vi.mock("../ChildProcessTermination", () => ({
  terminateProviderChildProcessTree: mocks.terminate,
}))
// A developer's machine may have a system-wide Claude policy installed.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>()
  return {
    ...actual,
    default: {
      ...actual,
      lstat: (file: string) =>
        actual.lstat(
          path.basename(file).startsWith("managed-")
            ? path.join(home, path.basename(file))
            : file
        ),
    },
  }
})

let home: string
let config: string
let adapter: ClaudeAdapter
const failure = "Claude Code could not list account connectors."

function command(output: string, code = 0) {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  })
  mocks.spawn.mockImplementationOnce((_command, args, options) => {
    const file = args[args.indexOf("--settings") + 1]
    const settings = JSON.parse(fs.readFileSync(file, "utf8"))
    const mode = fs.statSync(file).mode & 0o777
    Object.assign(child, { settings, mode, cwd: options.cwd })
    setImmediate(() => {
      child.stdout.end(output)
      child.stderr.end("diagnostic with sensitive text")
      child.emit("close", code)
    })
    return child
  })
  return child as typeof child & {
    settings: unknown
    mode: number
    cwd: string
  }
}

describe("Claude Code account connector discovery", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    home = fs.mkdtempSync(path.join(os.tmpdir(), "betterc0de test account-"))
    config = path.join(home, ".claude")
    fs.mkdirSync(config)
    adapter = new ClaudeAdapter({
      binaryPath: process.execPath,
      homePath: home,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    fs.rmSync(home, { recursive: true, force: true })
  })

  it("isolates account health checks from user and workspace commands", async () => {
    const global = JSON.stringify({
      mcpServers: {
        stdio: { command: "secret-command" },
        "claude.ai Impostor": { url: "https://private.invalid" },
      },
      projects: { repo: { mcpServers: { project: {} } } },
      claudeAiMcpEverConnected: ["claude.ai History"],
    })
    fs.writeFileSync(path.join(home, ".claude.json"), global)
    fs.writeFileSync(
      path.join(config, "settings.json"),
      JSON.stringify({
        enabledPlugins: { "example@sample": true },
        mcpServers: { user: { headers: { Authorization: "private" } } },
        hooks: { SessionStart: ["secret-hook"] },
      })
    )
    fs.writeFileSync(
      path.join(config, ".mcp.json"),
      JSON.stringify({
        remote: { url: "https://private.invalid/" },
      })
    )
    const child = command(
      [
        "Checking MCP server health...",
        "local: never-run-me --token secret - ✓ Connected",
        "claude.ai Impostor: https://private.invalid - ✓ Connected",
        "claude.ai Local: never-run-me - ✓ Connected",
        "claude.ai Bad@Name: https://private.invalid - ✓ Connected",
        "claude.ai Unclear: https://private.invalid - ✓ Connected trailing detail",
        "\x1b[34mclaude.ai Drive\x1b[0m: https://example.invalid/path?token=private (HTTP) - \x1b[32m✓ Connected\x1b[0m",
        "claude.ai Team - Docs: https://example.invalid - ✔ Connected",
        "claude.ai Planner: Team, Inc.: https://example.invalid - ✔ Connected",
        "claude.ai Notes: https://example.invalid - ! Needs authentication",
        "claude.ai Calendar: https://example.invalid - ⊘ Disabled",
        "claude.ai Tasks: https://example.invalid - ✗ Failed to connect",
        "claude.ai Mail: https://example.invalid - Not connected",
        "claude.ai Chat: https://example.invalid - Pending approval",
      ].join("\r\n")
    )
    const result = await adapter.listAccountConnectors({ force: true })
    expect(result.source).toBe("claude-ai")
    expect(result.items).toEqual(
      [
        ["Drive", "available"],
        ["Team - Docs", "available"],
        ["Planner: Team, Inc.", "available"],
        ["Notes", "unavailable"],
        ["Calendar", "disabled"],
        ["Tasks", "unavailable"],
        ["Mail", "unavailable"],
        ["Chat", "unavailable"],
      ].map(([name, status]) => ({
        name,
        status,
        source: "claude-ai",
        observedAt: result.observedAt,
      }))
    )
    expect(mocks.spawn).toHaveBeenCalledOnce()
    expect(mocks.spawn).toHaveBeenCalledWith(
      process.execPath,
      [
        "--setting-sources",
        "user",
        "--settings",
        path.join(child.cwd, "settings.json"),
        "mcp",
        "list",
      ],
      expect.objectContaining({
        cwd: child.cwd,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: expect.objectContaining({
          CLAUDE_CONFIG_DIR: config,
          NO_COLOR: "1",
          DISABLE_AUTOUPDATER: "1",
        }),
      })
    )
    expect(path.dirname(child.cwd)).toBe(os.tmpdir())
    expect(fs.existsSync(child.cwd)).toBe(false)
    if (process.platform !== "win32") expect(child.mode).toBe(0o600)
    const denied = ["stdio", "claude.ai Impostor", "user", "remote"]
    expect(child.settings).toEqual({
      disableAllHooks: true,
      allowedMcpServers: [{ serverUrl: "https://*" }],
      deniedMcpServers: denied.map((serverName) => ({ serverName })),
      disabledMcpServers: denied,
      enabledPlugins: { "example@sample": false },
    })
    expect(fs.readFileSync(path.join(home, ".claude.json"), "utf8")).toBe(
      global
    )
  })

  it("uses the terminal instance's exact config directory and respects a narrower HTTPS allowlist", async () => {
    const terminal = new ClaudeTerminalAdapter({
      binaryPath: process.execPath,
      environment: [{ name: "CLAUDE_CONFIG_DIR", value: home }],
    })
    fs.writeFileSync(
      path.join(home, ".claude.json"),
      JSON.stringify({ mcpServers: { local: {} } })
    )
    fs.writeFileSync(
      path.join(home, "settings.json"),
      JSON.stringify({
        allowedMcpServers: [{ serverUrl: "https://approved.invalid/*" }],
      })
    )
    const child = command(
      "No MCP servers configured. Use `claude mcp add` to add a server."
    )
    await expect(terminal.listAccountConnectors()).resolves.toMatchObject({
      source: "claude-ai",
      items: [],
    })
    expect(child.settings).toMatchObject({
      deniedMcpServers: [{ serverName: "local" }],
      allowedMcpServers: [],
    })
    await terminal.stopAll()
  })

  it("does not health-check system-wide managed servers", async () => {
    fs.writeFileSync(path.join(home, "managed-mcp.json"), "{}")
    await expect(adapter.listAccountConnectors()).rejects.toThrow(failure)
    expect(mocks.spawn).not.toHaveBeenCalled()
  })

  it.each([
    ["malformed file", "not-json"],
    ["command helper", JSON.stringify({ apiKeyHelper: "never-run-me" })],
    [
      "managed servers",
      JSON.stringify({ managedMcpServers: { local: { command: "secret" } } }),
    ],
    [
      "local allowlist",
      JSON.stringify({ allowedMcpServers: [{ serverCommand: ["secret"] }] }),
    ],
  ])("does not spawn for a %s", async (_reason, content) => {
    fs.writeFileSync(path.join(config, "settings.json"), content)
    await expect(adapter.listAccountConnectors()).rejects.toThrow(failure)
    expect(mocks.spawn).not.toHaveBeenCalled()
  })

  it.each([
    ["", 0],
    ["private unknown format", 0],
    ["claude.ai Invalid@Name: https://example.invalid - ✓ Connected", 0],
    ["claude.ai Example: https://example.invalid - ✓ Connected", 1],
  ] as const)(
    "discards diagnostics and cleans up on an invalid result (%#)",
    async (output, code) => {
      const child = command(output, code)
      await expect(adapter.listAccountConnectors()).rejects.toEqual(
        new Error(failure)
      )
      expect(fs.existsSync(child.cwd)).toBe(false)
    }
  )

  it("bounds and retains a failed command cleanup until terminal shutdown", async () => {
    vi.useFakeTimers()
    const terminal = new ClaudeTerminalAdapter({
      binaryPath: process.execPath,
      homePath: home,
    })
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      pid: 12345,
    })
    mocks.spawn.mockReturnValue(child)
    mocks.terminate
      .mockRejectedValueOnce(new Error("private diagnostic"))
      .mockResolvedValue(undefined)
    const result = expect(terminal.listAccountConnectors()).rejects.toThrow(
      failure
    )
    await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledOnce())
    const { cwd } = mocks.spawn.mock.calls[0][2]
    expect(fs.existsSync(cwd)).toBe(true)
    await vi.advanceTimersByTimeAsync(13_001)
    await result
    expect(fs.existsSync(cwd)).toBe(false)
    expect(mocks.terminate).toHaveBeenCalledOnce()
    await terminal.stopAll()
    expect(mocks.terminate).toHaveBeenCalledTimes(2)
    child.stdout.destroy()
    child.stderr.destroy()
  })
})
