import {
  isRecord,
  type ProviderAccountConnectors,
  type ProviderAdapterShape,
} from "@betterc0de/schema"
import { connectorDisplayName } from "./providerConnectorText"

type CloudSource = "claude-ai" | "codex-app"
type Availability = "available" | "disabled" | "unavailable"
type Observation = { name: unknown; status: Availability }

export type RuntimeConnectorSnapshot = ProviderAccountConnectors
type AccountReader = Pick<ProviderAdapterShape, "listAccountConnectors">
interface ObservationState {
  snapshot: RuntimeConnectorSnapshot
  expiresAt: number
  origin: "account" | "session" | "signed-out"
}

// An instance ID or a CLI cache directory can be reused by another account.
// Key by the actual adapter, so a draining generation cannot affect its replacement.
const observations = new WeakMap<object, ObservationState>()
interface AccountProbe {
  force: boolean
  request: Promise<void>
  replace: (replacement?: Promise<void>) => void
}
const probes = new WeakMap<object, AccountProbe>()
const ACCOUNT_CACHE_MS = 60_000

function changeAccount(
  adapter: object,
  source: CloudSource,
  signedOut: boolean
) {
  // Detach the old login's request so a new login can refresh immediately.
  probes.get(adapter)?.replace()
  probes.delete(adapter)
  observations.set(adapter, {
    snapshot: { source, observedAt: new Date().toISOString(), items: [] },
    origin: signedOut ? "signed-out" : "session",
    expiresAt: 0,
  })
}

function observeSession(adapter: object, snapshot: RuntimeConnectorSnapshot) {
  const prior = observations.get(adapter)
  // Codex can send a directory-only update before the accessible apps load.
  // A session starting up must not displace a complete, fresh account read.
  if (
    prior?.origin === "signed-out" ||
    (prior?.origin === "account" && prior.expiresAt > Date.now())
  )
    return
  observations.set(adapter, {
    snapshot,
    origin: "session",
    expiresAt: Date.now() + ACCOUNT_CACHE_MS,
  })
}

/** Split panes share requests. An explicit refresh can supersede an automatic
 * read without waiting for two back-to-back CLI timeouts. */
export async function syncAccountConnectors(
  adapter: AccountReader,
  force: boolean
) {
  if (!adapter.listAccountConnectors) return
  const pending = probes.get(adapter)
  if (pending && (!force || pending.force)) return pending.request
  const prior = observations.get(adapter)
  if (!force && prior?.origin === "account" && prior.expiresAt > Date.now())
    return

  // All readers of the old probe follow its replacement immediately. The
  // superseded CLI process may finish first, last or time out independently.
  const read = adapter.listAccountConnectors({ force })
  let replace!: AccountProbe["replace"]
  const request = new Promise<void>((resolve, reject) => {
    replace = resolve
    void read.then(
      (snapshot) => {
        if (probes.get(adapter)?.request !== request) return
        observations.set(adapter, {
          snapshot,
          origin: "account",
          expiresAt: Date.now() + ACCOUNT_CACHE_MS,
        })
        resolve()
      },
      () => {
        if (probes.get(adapter)?.request !== request) return
        const current = observations.get(adapter)
        if (current) current.expiresAt = 0
        reject(new Error("Could not update account connectors."))
      }
    )
  })
  probes.set(adapter, { request, force, replace })
  pending?.replace(request)
  try {
    await request
  } finally {
    if (probes.get(adapter)?.request === request) probes.delete(adapter)
  }
}

/** An observed empty list supersedes older data. Undefined means no evidence. */
export function getRuntimeConnectorSnapshot(
  adapter: object | null | undefined
): RuntimeConnectorSnapshot | undefined {
  return adapter ? observations.get(adapter)?.snapshot : undefined
}

export function isConnectorSnapshotStale(adapter: object) {
  const state = observations.get(adapter)
  return !!state && state.expiresAt <= Date.now()
}

function sanitizeSnapshot(
  source: CloudSource,
  rows: unknown[],
  parse: (row: Record<string, unknown>) => Observation | undefined
): RuntimeConnectorSnapshot {
  const observedAt = new Date().toISOString()
  const items = new Map<string, RuntimeConnectorSnapshot["items"][number]>()
  for (const row of rows) {
    if (!isRecord(row)) continue
    const item = parse(row)
    if (!item || typeof item.name !== "string") continue
    const name = connectorDisplayName(item.name, source)
    if (!name) continue
    const key = name.toLowerCase()
    if (!items.has(key) || item.status !== "available")
      items.set(key, { name, source, status: item.status, observedAt })
    if (items.size >= 1000) break
  }
  return { source, observedAt, items: [...items.values()] }
}

export function claudeConnectorSnapshot(
  rows: unknown[]
): RuntimeConnectorSnapshot {
  return sanitizeSnapshot("claude-ai", rows, claudeServer)
}

export function codexConnectorSnapshot(
  rows: unknown[]
): RuntimeConnectorSnapshot {
  return sanitizeSnapshot("codex-app", rows, codexApp)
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
    (message.type === "auth_status" &&
      (typeof message.isAuthenticating === "boolean" || message.error)) ||
    (message.type === "assistant" &&
      (message.error === "authentication_failed" ||
        message.error === "oauth_org_not_allowed"))
  ) {
    changeAccount(adapter, "claude-ai", !!message.error)
  } else if (
    message.type === "system" &&
    message.subtype === "init" &&
    Array.isArray(message.mcp_servers)
  ) {
    observeSession(adapter, claudeConnectorSnapshot(message.mcp_servers))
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
    const signedOut =
      isRecord(params) &&
      (params.authMode === null ||
        params.account === null ||
        params.success === false)
    changeAccount(adapter, "codex-app", signedOut)
  } else if (
    method === "app/list/updated" &&
    isRecord(params) &&
    Array.isArray(params.data)
  ) {
    const snapshot = codexConnectorSnapshot(params.data)
    // While an account read is pending, the first public-directory batch
    // alone cannot establish that all previously observed access was revoked.
    if (probes.has(adapter) && params.data.length && !snapshot.items.length)
      return
    observeSession(adapter, snapshot)
  }
}
