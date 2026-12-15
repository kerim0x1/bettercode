import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { isRecord, type ProviderAdapterShape } from "@betterc0de/schema"
import type { HttpContractResponse } from "@betterc0de/schema/http-contracts"
import { searchCodexAppDirectory } from "../provider/runtime/codex/CodexAppDirectory"
import { connectorDisplayName } from "../provider/runtime/providerConnectorText"
import {
  getRuntimeConnectorSnapshot,
  isConnectorSnapshotStale,
  syncAccountConnectors,
} from "../provider/runtime/providerConnectorObservations"
import { expandHomePath } from "../pathExpansion"
import type { ProviderRuntimeInstance } from "../provider/runtime/ProviderHubTypes"

type Snapshot = HttpContractResponse<"providerConnectors">
type Item = Snapshot["items"][number]
type Instance = Pick<
  ProviderRuntimeInstance,
  "driver" | "provider" | "environment" | "config"
> & { adapter?: Pick<ProviderAdapterShape, "listAccountConnectors"> }

// The fast, offline pass reads only names and availability. An account sync
// uses the selected provider's metadata API, never workspace server commands.
const MAX_CONFIG_BYTES = 8 * 1024 * 1024
const MAX_CATALOG_BYTES = 32 * 1024 * 1024

function absent(error: unknown) {
  return (
    isRecord(error) && (error.code === "ENOENT" || error.code === "ENOTDIR")
  )
}

async function readFile(file: string, limit: number) {
  const stat = await fs.lstat(file)
  if (!stat.isFile() || stat.size > limit)
    throw new Error("Unsupported connector cache")
  return (await fs.readFile(file, "utf8")).replace(/^\uFEFF/, "")
}

function asRecord(value: unknown) {
  return isRecord(value) ? value : {}
}

function asItems(value: unknown) {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

/** A read-only view over one configured CLI home. Missing files are normal. */
class Catalog {
  private entries = new Map<string, Item>()
  private partial = false

  add(
    name: unknown,
    source: Item["source"],
    status: Item["status"],
    observedAt?: string
  ) {
    const label = connectorDisplayName(name, source)
    if (!label || this.entries.size >= 1000) return
    const key = source + ":" + label.toLowerCase()
    this.entries.set(key, {
      name: label,
      source,
      status,
      ...(observedAt && { observedAt }),
    })
  }

  async read<T>(read: () => Promise<T>): Promise<T | undefined> {
    try {
      return await read()
    } catch (error) {
      if (!absent(error)) this.partial = true
      return undefined
    }
  }

  async json(file: string) {
    return asRecord(
      await this.read(async () =>
        JSON.parse(await readFile(file, MAX_CONFIG_BYTES))
      )
    )
  }

  applyAccount(adapter: object) {
    // A login, logout or full account result can arrive while files are being
    // read. Use the latest observation, even if it has no apps.
    const snapshot = getRuntimeConnectorSnapshot(adapter)
    if (!snapshot) return
    const stale = isConnectorSnapshotStale(adapter)
    const files = this.entries
    this.entries = new Map()
    for (const item of snapshot.items) {
      const cached = item.source === "codex-app" ? "reported" : "previous"
      const status = stale && item.status === "available" ? cached : item.status
      this.add(item.name, item.source, status, item.observedAt)
    }
    for (const item of files.values()) {
      if (item.source === "mcp") this.add(item.name, item.source, item.status)
    }
  }

  // Cache filenames identify different CLI snapshots. Taking only the newest
  // avoids resurrecting tools from previous logins after the list changes.
  async latest(directory: string, since?: string) {
    return this.read(async () => {
      const files = (
        await fs.readdir(directory, { withFileTypes: true })
      ).filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      if (!files.length) return
      let newest: { file: string; time: number } | null = null
      for (const entry of files) {
        const file = path.join(directory, entry.name)
        const time = (await fs.stat(file)).mtimeMs
        if (!newest || time > newest.time) newest = { file, time }
      }
      if (!newest || (since && newest.time < Date.parse(since))) return
      const data = asRecord(
        JSON.parse(await readFile(newest.file, MAX_CATALOG_BYTES))
      )
      return { data, at: new Date(newest.time).toISOString() }
    })
  }

  result(): Snapshot {
    return {
      items: [...this.entries.values()].sort((a, b) =>
        a.name.localeCompare(b.name)
      ),
      partial: this.partial,
    }
  }
}

async function readClaude(
  catalog: Catalog,
  root: string,
  global: string,
  includeCloud: boolean
) {
  const [settings, user, local] = await Promise.all([
    catalog.json(path.join(root, "settings.json")),
    catalog.json(global),
    catalog.json(path.join(root, ".mcp.json")),
  ])
  for (const data of [settings, user, local]) {
    const named = data.mcpServers ?? data.mcp_servers
    const bare = data === local && named == null
    const servers = asRecord(bare ? data : named)
    for (const [name, server] of Object.entries(servers)) {
      if (!isRecord(server)) continue
      if (
        bare &&
        typeof server.command !== "string" &&
        typeof server.url !== "string"
      )
        continue
      catalog.add(
        name,
        "mcp",
        server.enabled === false || server.disabled === true
          ? "disabled"
          : "configured"
      )
    }
  }
  // This list outlives OAuth sessions. Never advertise these as active solely
  // from historical data. Tools exposed in the running session take priority.
  if (includeCloud && Array.isArray(user.claudeAiMcpEverConnected)) {
    for (const entry of user.claudeAiMcpEverConnected) {
      if (typeof entry === "string" && /^claude\.ai\s+/i.test(entry))
        catalog.add(
          entry.replace(/^claude\.ai\s+/i, ""),
          "claude-ai",
          "previous"
        )
    }
  }
}

/** Only read section names and enabled flags. Ignore nested auth/header tables. */
function codexFlags(text: string) {
  const mcp = new Map<string, boolean>()
  const apps = new Map<string, boolean>()
  let target: Map<string, boolean> | undefined
  let name = ""
  let block = ""
  for (const line of text.split(/\r?\n/)) {
    const content = line.trim()
    if (!content || content.startsWith("#")) continue
    if (block) {
      if (line.includes(block)) block = ""
      continue
    }
    const multi = /^[^=]+=\s*("""|''')/.exec(content)?.[1]
    if (multi && content.split(multi).length === 2) {
      block = multi
      continue
    }
    if (content.startsWith("[")) {
      const header =
        /^\[\s*(mcp_servers|apps)\s*\.\s*(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*\]\s*(?:#.*)?$/.exec(
          content
        )
      target = header?.[1] === "apps" ? apps : header ? mcp : undefined
      name = header?.[2] ?? header?.[3] ?? header?.[4] ?? ""
      if (target && name) target.set(name, true)
    } else if (target && /^enabled\s*=\s*false\s*(?:#.*)?$/.test(content)) {
      target.set(name, false)
    }
  }
  return { mcp, apps }
}

async function readCodex(
  catalog: Catalog,
  root: string,
  includeCloud: boolean
) {
  const config = await catalog.read(() =>
    readFile(path.join(root, "config.toml"), MAX_CONFIG_BYTES)
  )
  const { mcp, apps } = codexFlags(config ?? "")
  for (const [name, enabled] of mcp)
    catalog.add(name, "mcp", enabled ? "configured" : "disabled")

  if (!includeCloud) return
  const tools = await catalog.latest(
    path.join(root, "cache", "codex_apps_tools")
  )
  const directory = await catalog.latest(
    path.join(root, "cache", "codex_app_directory"),
    tools?.at
  )

  function app(id: unknown, label: unknown, at: string, enabled = true) {
    const key = typeof id === "string" ? id : ""
    const allowed = apps.get(key) ?? apps.get("_default") ?? true
    catalog.add(
      label,
      "codex-app",
      enabled && allowed ? "reported" : "disabled",
      at
    )
  }

  // The directory also lists thousands of public, unlinked apps. "Enabled"
  // alone is not evidence that the account can use any of them.
  if (directory && Array.isArray(directory.data.connectors)) {
    for (const row of asItems(directory.data.connectors)) {
      if (row.isAccessible === true)
        app(row.id, row.name, directory.at, row.isEnabled !== false)
    }
    // latest() only accepts a directory at least as recent as the tool list.
    // A newer empty list or revocation also supersedes any saved tools.
    return
  }
  if (tools) {
    for (const value of Object.values(asRecord(tools.data.tool_list_meta))) {
      for (const row of asItems(value))
        app(row.connectorId, row.connectorName, tools.at)
    }
    for (const row of asItems(tools.data.tools))
      app(row.connector_id, row.connector_name, tools.at)
  }
}

function hasExplicitLogin(instance: Instance) {
  // An API-key-backed profile can share a CLI home with a different login.
  // Local MCP settings still apply, but its OAuth history belongs to that login.
  const keys =
    (instance.provider ?? instance.driver) === "codex"
      ? ["OPENAI_API_KEY", "CODEX_API_KEY"]
      : ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"]
  return instance.environment?.some(
    (entry) =>
      keys.includes(entry.name.toUpperCase()) &&
      (entry.value || entry.secretState?.configured)
  )
}

/** Search the last completed directory in memory. Never launch a CLI on a
 * keystroke or read account directories from shared files. */
export function providerAppDirectory(
  instance: Instance,
  search: string,
  offset: number
): {
  items: { name: string; slug: string; id: string; description?: string }[]
  total: number
} | null {
  if (
    (instance.provider ?? instance.driver) !== "codex" ||
    hasExplicitLogin(instance)
  )
    return null
  const snapshot = getRuntimeConnectorSnapshot(instance.adapter)
  return snapshot?.source === "codex-app"
    ? searchCodexAppDirectory(snapshot, search, offset)
    : null
}

export async function collectProviderConnectors(
  instance: Instance,
  refresh?: "auto" | "force"
): Promise<Snapshot> {
  const catalog = new Catalog()
  const config = asRecord(instance.config)
  const home = typeof config.homePath === "string" ? config.homePath.trim() : ""
  const environment = (key: string) =>
    [...(instance.environment ?? [])]
      .reverse()
      .find((item) => item.name === key)
      ?.value.trim() || process.env[key]?.trim()
  const provider = instance.provider ?? instance.driver
  if (
    provider !== "codex" &&
    provider !== "claude" &&
    provider !== "claude-terminal"
  )
    return catalog.result()
  const explicitLogin = hasExplicitLogin(instance)
  const adapter = explicitLogin ? undefined : instance.adapter
  if (refresh && adapter?.listAccountConnectors) {
    await catalog.read(() =>
      syncAccountConnectors(adapter, refresh === "force")
    )
  }
  const includeCloud = !explicitLogin && !getRuntimeConnectorSnapshot(adapter)
  if (provider === "codex") {
    const dir =
      home ||
      process.env.CODEX_HOME?.trim() ||
      environment("CODEX_HOME") ||
      path.join(os.homedir(), ".codex")
    // Auth overlays share a cache with other accounts. Do not infer the
    // current login's cloud tools from that shared directory.
    const overlay =
      typeof config.shadowHomePath === "string" &&
      !!config.shadowHomePath.trim()
    await readCodex(
      catalog,
      path.resolve(expandHomePath(dir)),
      !overlay && includeCloud
    )
  } else {
    const explicit = environment("CLAUDE_CONFIG_DIR")
    const base = home ? path.resolve(expandHomePath(home)) : os.homedir()
    const useExplicit = explicit && !home
    const root = useExplicit
      ? path.resolve(expandHomePath(explicit))
      : path.basename(base) === ".claude"
        ? base
        : path.join(base, ".claude")
    const global = path.join(
      useExplicit ? root : path.dirname(root),
      ".claude.json"
    )
    await readClaude(catalog, root, global, includeCloud)
  }
  if (adapter) catalog.applyAccount(adapter)
  return catalog.result()
}
