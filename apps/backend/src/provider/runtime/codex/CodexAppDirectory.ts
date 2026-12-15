import { isRecord } from "@betterc0de/schema"
import {
  connectorDisplayName,
  connectorText,
  containsCredential,
} from "../providerConnectorText"
import {
  codexConnectorSnapshot,
  type RuntimeConnectorSnapshot,
} from "../providerConnectorObservations"

interface PublicApp {
  name: string
  slug: string
  id: string
  description?: string
}

interface IndexedApp {
  app: PublicApp
  nameKey: string
  slugKey: string
  priority: number
}

const PAGE_SIZE = 24
const INSTALL_LINK =
  /^https:\/\/chatgpt\.com\/apps\/([a-z0-9][a-z0-9_-]{0,135})\/([a-zA-Z0-9_-]{5,145})$/
const directories = new WeakMap<RuntimeConnectorSnapshot, IndexedApp[]>()

// Only rank real directory results. These names never create an app or URL.
const featured = new Set([
  "adobe acrobat",
  "asana",
  "bigquery",
  "box",
  "canva",
  "chatgpt admin",
  "codex goals",
  "codex tasks",
  "codex security access",
  "dropbox",
  "figma",
  "github",
  "gitlab",
  "gmail",
  "google calendar",
  "google drive",
  "hubspot",
  "icloud calendar",
  "icloud mail",
  "jira",
  "linear",
  "microsoft outlook",
  "microsoft outlook mail",
  "microsoft outlook calendar",
  "microsoft onedrive",
  "microsoft onenote",
  "microsoft sharepoint",
  "microsoft teams",
  "notion",
  "sharepoint",
  "slack",
  "spotify",
  "vercel",
  "zoom",
])

function searchKey(value: string) {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[\s_-]+/g, " ")
    .trim()
}

function indexRow(row: Record<string, unknown>): IndexedApp | undefined {
  // Match the raw address. URL normalization would silently accept extra
  // credentials, dot segments or escapes that the provider never needs.
  if (typeof row.installUrl !== "string") return
  const match = INSTALL_LINK.exec(row.installUrl)
  if (!match || match[0] !== row.installUrl || match[2] !== row.id) return
  const [, slug, id] = match
  const name = connectorDisplayName(row.name, "codex-app")
  if (!name || containsCredential(id) || containsCredential(slug)) return
  const nameKey = searchKey(name)
  const slugKey = searchKey(slug)
  // Only public catalog text can be used as a summary. Local commands,
  // linked app metadata, instructions and URLs never enter the index.
  const description = connectorText(row.description, 220)
  const app = { name, slug, id, ...(description && { description }) }
  const builtIn = row.distributionChannel === "DEFAULT_OAI_CATALOG"
  const connector = id.startsWith("connector_")
  const popular = featured.has(nameKey) && (builtIn || nameKey === slugKey)
  const priority =
    (popular && (builtIn || connector) ? -8 : 0) +
    (builtIn ? 0 : 4) +
    (connector ? 0 : 2) +
    (popular ? 0 : 1)
  return { app, nameKey, slugKey, priority }
}

/** Only the final account RPC contains the merged access and directory data.
 * The index is private to that exact snapshot, never part of its serialized
 * output or shared with a replacement login or a session notification. */
export function codexAccountAppSnapshot(
  rows: unknown[]
): RuntimeConnectorSnapshot {
  const snapshot = codexConnectorSnapshot(rows)
  const entries = new Map<string, IndexedApp>()
  const excluded = new Set<string>()
  for (const row of rows) {
    if (!isRecord(row) || typeof row.id !== "string") continue
    // Across overlapping pages, linked or disabled always wins.
    if (
      row.isAccessible !== false ||
      row.isEnabled !== true ||
      (row.distributionChannel !== "DEFAULT_OAI_CATALOG" &&
        row.distributionChannel !== "ECOSYSTEM_DIRECTORY")
    ) {
      excluded.add(row.id)
      entries.delete(row.id)
      continue
    }
    if (excluded.has(row.id) || entries.has(row.id)) continue
    const entry = indexRow(row)
    if (entry) entries.set(row.id, entry)
  }
  const sorted = Array.from(entries.values()).sort(
    (a, b) =>
      a.priority - b.priority ||
      a.nameKey.localeCompare(b.nameKey) ||
      a.app.id.localeCompare(b.app.id)
  )
  directories.set(snapshot, sorted)
  return snapshot
}

export function searchCodexAppDirectory(
  snapshot: RuntimeConnectorSnapshot,
  search: string,
  offset: number
): { items: PublicApp[]; total: number } | null {
  const directory = directories.get(snapshot)
  if (!directory) return null
  const term = searchKey(search)
  let matches = directory
  if (term) {
    const exact: IndexedApp[] = []
    const prefix: IndexedApp[] = []
    const contains: IndexedApp[] = []
    const slug: IndexedApp[] = []
    for (const entry of directory) {
      if (entry.nameKey === term) exact.push(entry)
      else if (entry.nameKey.startsWith(term)) prefix.push(entry)
      else if (entry.nameKey.includes(term)) contains.push(entry)
      else if (entry.slugKey.includes(term)) slug.push(entry)
    }
    matches = exact.concat(prefix, contains, slug)
  }
  const start = Number.isSafeInteger(offset) && offset > 0 ? offset : 0
  return {
    items: matches
      .slice(start, start + PAGE_SIZE)
      .map(({ app }) => ({ ...app })),
    total: matches.length,
  }
}
