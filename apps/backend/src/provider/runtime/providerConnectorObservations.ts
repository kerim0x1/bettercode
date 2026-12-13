import { isRecord } from "@betterc0de/schema"

type CloudSource = "claude-ai" | "codex-app"
type Availability = "available" | "disabled" | "unavailable"
type Observation = { name: unknown; status: Availability }

export interface RuntimeConnectorSnapshot {
  readonly source: CloudSource
  readonly observedAt: string
  readonly items: ReadonlyArray<{
    readonly name: string
    readonly source: CloudSource
    readonly status: Availability
    readonly observedAt: string
  }>
}

// An instance ID or a CLI cache directory can be reused by another account.
// Key by the actual adapter, so a draining generation cannot affect its replacement.
const observations = new WeakMap<object, RuntimeConnectorSnapshot>()

/** Use the same label allow-list for cached and live data. Never retain a
 * command, URL, account address or control characters in a display name. */
export function connectorDisplayName(value: unknown): string | null {
  if (typeof value !== "string") return null
  const name = value.trim()
  return name && name.length <= 100 && /^[\p{L}\p{N} _.+&'()–-]+$/u.test(name)
    ? name
    : null
}

/** An observed empty list supersedes older data. Undefined means no evidence. */
export function getRuntimeConnectorSnapshot(
  adapter: object | null | undefined
): RuntimeConnectorSnapshot | undefined {
  return adapter ? observations.get(adapter) : undefined
}

function replace(
  adapter: object,
  source: CloudSource,
  rows: unknown[],
  parse: (row: Record<string, unknown>) => Observation | undefined
): void {
  const observedAt = new Date().toISOString()
  const items = new Map<string, RuntimeConnectorSnapshot["items"][number]>()
  for (const row of rows) {
    if (!isRecord(row)) continue
    const item = parse(row)
    if (!item || typeof item.name !== "string") continue
    const name = connectorDisplayName(item.name)
    if (!name) continue
    const key = name.toLowerCase()
    if (!items.has(key) || item.status !== "available")
      items.set(key, { name, source, status: item.status, observedAt })
    if (items.size >= 1000) break
  }
  observations.set(adapter, { source, observedAt, items: [...items.values()] })
}

function claudeServer(row: Record<string, unknown>): Observation | undefined {
  // SDK system/init only gives a server name and status. Local and project
  // servers belong to their own inventories, even when their names overlap.
  if (
    typeof row.name !== "string" ||
    !/^claude\.ai +/i.test(row.name) ||
    (row.scope !== undefined && row.scope !== "claudeai")
  )
    return
  const name = row.name.replace(/^claude\.ai +/i, "")
  switch (row.status) {
    case "connected":
      return { name, status: "available" }
    case "disabled":
      return { name, status: "disabled" }
    case "failed":
    case "needs-auth":
    case "pending":
      return { name, status: "unavailable" }
    default:
      return
  }
}

export function observeClaudeRuntimeConnectors(
  adapter: object,
  message: unknown
): void {
  if (!isRecord(message)) return
  if (
    message.type === "auth_status" &&
    (message.isAuthenticating === true || message.error)
  ) {
    replace(adapter, "claude-ai", [], claudeServer)
  } else if (
    message.type === "system" &&
    message.subtype === "init" &&
    Array.isArray(message.mcp_servers)
  ) {
    replace(adapter, "claude-ai", message.mcp_servers, claudeServer)
  }
}

function codexApp(row: Record<string, unknown>): Observation | undefined {
  // The app directory includes unlinked apps, even when enabled in config.
  if (row.isAccessible !== true || typeof row.isEnabled !== "boolean") return
  return { name: row.name, status: row.isEnabled ? "available" : "disabled" }
}

export function observeCodexRuntimeConnectors(
  adapter: object,
  method: string | undefined,
  params: unknown
): void {
  if (method === "account/updated" || method === "account/login/completed") {
    replace(adapter, "codex-app", [], codexApp)
  } else if (
    method === "app/list/updated" &&
    isRecord(params) &&
    Array.isArray(params.data)
  ) {
    replace(adapter, "codex-app", params.data, codexApp)
  }
}
