import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { stripVTControlCharacters } from "node:util"
import { isRecord } from "@betterc0de/schema"
import {
  claudeConnectorSnapshot,
  type RuntimeConnectorSnapshot,
} from "../providerConnectorObservations"

const MAX_CONFIG_BYTES = 8 * 1024 * 1024
const MAX_SETTINGS_BYTES = 2 * 1024 * 1024
// These can run independently of hooks, including while resolving credentials.
const COMMAND_HELPERS = [
  "apiKeyHelper",
  "proxyAuthHelper",
  "awsCredentialExport",
  "awsAuthRefresh",
  "gcpAuthRefresh",
  "otelHeadersHelper",
  "policyHelper",
]

async function optionalFile(file: string) {
  try {
    return await fs.lstat(file)
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return
    throw error
  }
}

async function readConfig(file: string): Promise<Record<string, unknown>> {
  const stat = await optionalFile(file)
  if (!stat) return {}
  if (!stat.isFile() || stat.size > MAX_CONFIG_BYTES)
    throw new Error("Unsupported Claude configuration")
  const data: unknown = JSON.parse(
    (await fs.readFile(file, "utf8")).replace(/^\uFEFF/, "")
  )
  if (!isRecord(data)) throw new Error("Invalid Claude configuration")
  return data
}

function managedDirectory() {
  if (process.platform === "win32")
    return path.join(
      process.env.ProgramFiles || "C:\\Program Files",
      "ClaudeCode"
    )
  return process.platform === "darwin"
    ? "/Library/Application Support/ClaudeCode"
    : "/etc/claude-code"
}

async function probeSettings(configDir: string, globalDir: string) {
  // Managed servers can bypass a per-invocation allowlist. Fall back to the
  // passive inventory if the CLI has a managed server source we cannot isolate.
  const managed = managedDirectory()
  for (const name of ["managed-mcp.json", "managed-settings.d"]) {
    if (await optionalFile(path.join(managed, name)))
      throw new Error("Claude MCP configuration is managed")
  }
  const files = new Set([
    path.join(globalDir, ".claude.json"),
    path.join(configDir, ".claude.json"),
    path.join(configDir, "settings.json"),
    path.join(configDir, ".mcp.json"),
    path.join(configDir, "remote-settings.json"),
    path.join(managed, "managed-settings.json"),
  ])
  const local = new Set<string>()
  const plugins = new Set<string>()
  let hasAllowlist = false
  for (const file of files) {
    const config = await readConfig(file)
    if (config.managedMcpServers || config.allowManagedMcpServersOnly)
      throw new Error("Claude MCP configuration is managed")
    if (COMMAND_HELPERS.some((key) => config[key]))
      throw new Error("Claude settings require a command helper")
    // Claude merges lists across sources. Adding https://* to an existing
    // allowlist would widen it, and command/name entries could run local code.
    const allowed = config.allowedMcpServers
    if (allowed !== undefined) {
      if (
        !Array.isArray(allowed) ||
        !allowed.every(
          (entry) =>
            isRecord(entry) &&
            Object.keys(entry).length === 1 &&
            typeof entry.serverUrl === "string" &&
            entry.serverUrl.startsWith("https://")
        )
      )
        throw new Error("Cannot isolate Claude MCP servers")
      hasAllowlist = true
    }
    const servers =
      config.mcpServers ??
      config.mcp_servers ??
      (path.basename(file) === ".mcp.json" ? config : {})
    if (!isRecord(servers)) throw new Error("Invalid Claude MCP configuration")
    for (const name of Object.keys(servers)) {
      if (!name || name !== name.trim())
        throw new Error("Invalid Claude MCP server name")
      local.add(name)
    }
    if (isRecord(config.enabledPlugins)) {
      for (const id of Object.keys(config.enabledPlugins)) plugins.add(id)
    }
  }
  const settings = JSON.stringify({
    disableAllHooks: true,
    // Merge no additional permissions into an existing HTTPS-only policy.
    allowedMcpServers: hasAllowlist ? [] : [{ serverUrl: "https://*" }],
    deniedMcpServers: [...local].map((serverName) => ({ serverName })),
    disabledMcpServers: [...local],
    ...(plugins.size && {
      enabledPlugins: Object.fromEntries([...plugins].map((id) => [id, false])),
    }),
  })
  if (Buffer.byteLength(settings) > MAX_SETTINGS_BYTES)
    throw new Error("Claude probe settings are too large")
  return { settings, local }
}

function connectorStatus(text: string) {
  const status = text.replace(/^[^\p{L}\p{N}]+/u, "").toLowerCase()
  if (status === "connected") return "connected"
  if (/^disabled(?: for this project \(re-enable via \/mcp\))?$/.test(status))
    return "disabled"
  if (/^needs auth(?:entication)?$/.test(status)) return "needs-auth"
  if (/^(?:pending(?: approval)?|connecting|not checked)$/.test(status))
    return "pending"
  if (
    /^(?:failed(?: to connect)?|connection error|timed out|not connected|inactive|blocked by enterprise managed policy)$/.test(
      status
    )
  )
    return "failed"
}

function parseConnectors(stdout: string, local: ReadonlySet<string>) {
  const rows = []
  let empty = false
  for (const raw of stripVTControlCharacters(stdout).split(/\r?\n/)) {
    const line = raw.trim()
    if (/^No MCP servers (?:configured|found)\b/i.test(line)) empty = true
    // Require a remote transport and discard the entire address, including
    // query strings. Never interpret a local command as an account connector.
    const match = /^(claude\.ai +.{1,100}?): +https:\/\/\S+ .+$/i.exec(line)
    if (!match || local.has(match[1])) continue
    const separator = line.indexOf(" - ", match[1].length)
    if (separator === -1) continue
    const status = connectorStatus(line.slice(separator + 3))
    if (status) rows.push({ name: match[1], status })
  }
  const snapshot = claudeConnectorSnapshot(rows)
  if (!snapshot.items.length && !empty)
    throw new Error("Unrecognized Claude MCP list")
  return snapshot
}

/** Run just the account inventory. Never load a workspace's project settings
 * or pass JSON containing server names through a Windows command shim. */
export async function probeClaudeAccountConnectors(
  configDir: string,
  globalDir: string,
  run: (
    cwd: string,
    args: string[]
  ) => Promise<{ code: number | null; stdout: string }>
): Promise<RuntimeConnectorSnapshot> {
  const { settings, local } = await probeSettings(configDir, globalDir)
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "betterc0de-claude-mcp-"))
  try {
    const file = path.join(cwd, "settings.json")
    await fs.writeFile(file, settings, { flag: "wx", mode: 0o600 })
    const { code, stdout } = await run(cwd, [
      "--setting-sources",
      "user",
      "--settings",
      file,
      "mcp",
      "list",
    ])
    if (code !== 0) throw new Error("Claude MCP list failed")
    return parseConnectors(stdout, local)
  } finally {
    await fs.rm(cwd, { force: true, recursive: true, maxRetries: 2 })
  }
}
