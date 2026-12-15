import type {
  MarketplaceCatalog,
  InstalledSkill,
  InstalledServer,
} from "@/components/marketplace/use-marketplace-catalog"
import { serverForItem } from "@/components/marketplace/use-marketplace-catalog"
import {
  MARKETPLACE_CATALOG,
  type MarketplaceItem,
} from "@/lib/marketplace-data"
import type { UiProvider } from "@/lib/provider-types"
import { claudeAppSuggestions } from "./claude-directory"
import type {
  AppDirectoryPage,
  ConnectorSnapshot,
} from "@/services/backend/providersApi"
import type {
  WorkspaceProjectMcpServer,
  WorkspaceProjectSkill,
} from "@/services/backend/workspaceApi"
import {
  appDescription,
  connectorName,
  groups,
  providerTitle,
  toolsFor,
} from "./integration-data"

export type LiveItem = {
  key: string
  channel?: "account" | "server" | "suggestion"
  auth?: string
  name: string
  description: string
  group: string
  source?: string
  enabled?: boolean
  item?: MarketplaceItem
  server?: InstalledServer
  skill?: InstalledSkill
  content?: string
  connector?: ConnectorSnapshot["items"][number]
  app?: NonNullable<AppDirectoryPage>["items"][number]
}

/** Codex publishes its own set of available apps. Keep it independent of
 * the curated fallback and never convert an app into a local server. */
export function withCodexApps(rows: LiveItem[], page?: AppDirectoryPage) {
  const base = rows.filter((row) => row.channel !== "suggestion")
  if (!page) return base
  for (const app of page.items) {
    base.push({
      key: "catalog:" + app.id,
      app,
      channel: "suggestion",
      name: app.name,
      description: app.description ?? appDescription(app.name) ?? "",
      group: "Available in ChatGPT",
    })
  }
  return base
}

export function catalogLink(app: LiveItem["app"]) {
  if (
    !app ||
    !/^[a-z0-9][a-z0-9_-]{0,135}$/.test(app.slug) ||
    !/^[a-zA-Z0-9_-]{5,145}$/.test(app.id)
  )
    return null
  return "https://chatgpt.com/apps/" + app.slug + "/" + app.id
}

// The desktop list formats CLI ids ("project_docs" → "Project Docs").
// Match normalized names only within a source. The item key and any write
// action must still belong to the original configuration.
const identity = (name: string) =>
  connectorName(name)
    .toLowerCase()
    .replace(/[-_ .]+/g, "")

type Source = Pick<MarketplaceCatalog, "servers" | "skills" | "isInstalled">
export function directoryItems(
  page: "integrations" | "skills",
  catalog: Source,
  provider: UiProvider,
  project: {
    servers: WorkspaceProjectMcpServer[]
    skills: WorkspaceProjectSkill[]
  },
  discovered: ConnectorSnapshot["items"] = [],
  providerEnabled = true
) {
  // Catalogue suggestions may be replaced by real tools. Configurations from
  // different sources must never inherit one another's edit/delete handles.
  const available = new Map<string, LiveItem>()
  const configured: LiveItem[] = []
  const kind = provider.providerKind || provider.id
  const claude = kind === "claude" || kind === "claude-terminal"
  const nativeApps = claude || kind === "codex"
  function suggest(row: Omit<LiveItem, "key">) {
    const key = row.name.toLowerCase()
    available.set(key, { ...row, key: "suggestion:" + key })
  }
  function add(row: LiveItem) {
    const key = row.name.toLowerCase()
    const preset = available.get(key)
    if (row.channel !== "server" || !nativeApps) available.delete(key)
    configured.push({
      ...row,
      description:
        row.description || preset?.description || row.source || row.name,
    })
  }

  if (page === "skills") {
    for (const item of MARKETPLACE_CATALOG.filter(
      (i) => i.category === "skill"
    )) {
      suggest({
        item,
        name: item.name,
        description: item.description,
        group: "Discover",
        source: item.source,
      })
    }
    for (const skill of catalog.skills) {
      const match = MARKETPLACE_CATALOG.find(
        (i) =>
          i.category === "skill" &&
          (i.id === skill.id ||
            i.skillName === skill.name ||
            i.name.toLowerCase() === skill.name.toLowerCase())
      )
      if (match) available.delete(match.name.toLowerCase())
      if (skill.providerInstanceIds?.length || skill.providerKinds?.length) {
        const relevant =
          skill.providerInstanceIds?.includes(
            provider.providerInstanceId || provider.id
          ) ||
          skill.providerKinds?.includes(provider.providerKind || provider.id)
        if (!relevant) continue
      }
      add({
        key: "local:" + skill.id,
        name: skill.name,
        description: skill.description || "",
        group: "Installed",
        skill,
        source: skill.sourceUrl || skill.sourcePath || "BetterC0de",
        content: skill.content,
        enabled: skill.enabled !== false,
      })
    }
    for (const row of [...available.values()]) {
      if (row.item && catalog.isInstalled(row.item))
        add({ ...row, enabled: true, group: "Installed" })
    }
    for (const skill of provider.skills ?? []) {
      add({
        key: "provider:" + skill.path,
        name: skill.name,
        description: skill.description || skill.shortDescription || skill.path,
        group: providerTitle(provider),
        enabled: skill.enabled,
        source: skill.path,
      })
    }
    for (const skill of project.skills) {
      add({
        key: "project:" + skill.id,
        name: skill.name,
        description: skill.description || skill.sourcePath,
        group: "Project",
        source: skill.sourcePath,
        content: skill.content,
        enabled: true,
      })
    }
  } else {
    if (claude) {
      for (const { name, description, group } of claudeAppSuggestions)
        suggest({
          name,
          description: description ?? appDescription(name) ?? "",
          group,
          channel: "suggestion",
        })
    } else {
      for (const [group, items] of Object.entries(groups))
        for (const [name, description] of items)
          suggest({ name, description, group, channel: "suggestion" })
    }
    // A provider family may contain several isolated CLI homes. Desktop MCP
    // handles describe the default CLI or an exact instance, never the family.
    const instanceId = provider.providerInstanceId || provider.id
    const servers = catalog.servers.filter(
      (s) => !s.source || (providerEnabled && s.source === instanceId)
    )
    for (const item of MARKETPLACE_CATALOG.filter(
      (i) => i.category === "mcp"
    )) {
      const name = connectorName(item.name)
      if (serverForItem(item, servers)) {
        if (!nativeApps) available.delete(name.toLowerCase())
        continue
      }
      const preset = available.get(name.toLowerCase())
      // These listings are used directly for Claude consent. Codex replaces
      // suggestions wholesale with its own app directory in withCodexApps.
      if (preset && claude) continue
      suggest({
        name,
        item,
        description: preset?.description ?? item.description,
        group: preset?.group ?? "Developer tools",
        channel: preset ? "suggestion" : "server",
      })
    }
    for (const s of servers) {
      const name = connectorName(s.name || s.id)
      add({
        key: "local:" + s.id,
        channel: "server",
        name,
        description: appDescription(name) ?? "",
        group: "Workspace servers",
        server: s,
        source: s.source
          ? "Imported from " + providerTitle(provider)
          : "Workspace settings",
        enabled: s.enabled !== false,
        auth: s.authenticated ? "Authenticated" : undefined,
      })
    }
    for (const s of project.servers) {
      add({
        key: "project:" + s.id,
        channel: "server",
        name: connectorName(s.name || s.id),
        description: s.sourcePath,
        group: "Project",
        source: s.sourcePath,
        enabled: s.enabled,
        auth: s.authStatus?.replaceAll("_", " "),
      })
    }
    const tools = providerEnabled ? toolsFor(provider) : []
    const cliCopies = new Map(
      servers
        .filter((server) => server.source)
        .map((server) => [
          identity(server.name || server.id),
          server.enabled !== false,
        ])
    )
    const seen = new Set<string>()
    const cloud: LiveItem[] = []
    const observed = new Set<string>()
    for (const connector of providerEnabled ? discovered : []) {
      const name = connectorName(connector.name)
      const id = name.toLowerCase()
      const key = connector.source + ":" + identity(name)
      if (seen.has(key)) continue
      seen.add(key)
      // Only suppress another record from the same source. A provider tool
      // should never inherit a similarly named local server's edit actions.
      if (connector.source === "mcp") {
        // The imported copy has its own enable switch. If its state differs
        // from the native CLI, show both sources without sharing controls.
        if (cliCopies.get(identity(name)) === (connector.status !== "disabled"))
          continue
      } else if (
        connector.status === "available" ||
        connector.status === "unavailable" ||
        connector.status === "disabled"
      ) {
        observed.add(identity(name))
      }
      const source =
        connector.source === "claude-ai"
          ? "Claude.ai"
          : connector.source === "codex-app"
            ? "Codex apps"
            : providerTitle(provider) + " settings"
      const previous = connector.status === "previous"
      const row: LiveItem = {
        key,
        channel: connector.source === "mcp" ? "server" : "account",
        name,
        connector,
        source,
        group: previous
          ? "Previously connected"
          : connector.source === "mcp"
            ? providerTitle(provider) + " servers"
            : connector.status === "reported"
              ? "Last reported by " + providerTitle(provider)
              : connector.status === "unavailable" ||
                  connector.status === "disabled"
                ? "Needs attention"
                : connector.source === "claude-ai"
                  ? "Claude connectors"
                  : "Codex apps",
        description: previous
          ? "Seen in Claude.ai history. Verify access in Claude."
          : (appDescription(name) ??
            available.get(id)?.description ??
            (connector.source === "mcp"
              ? "Configured in " + source
              : "Reported by " + source)),
        enabled:
          !previous &&
          connector.status !== "disabled" &&
          connector.status !== "unavailable",
      }
      if (connector.source === "mcp") add(row)
      else cloud.push(row)
    }
    for (const tool of tools) {
      if (
        observed.has(identity(tool.name)) ||
        (nativeApps && tool.name === "codex_apps")
      )
        continue
      add({
        key: "provider:" + tool.name,
        channel: "server",
        name: tool.name,
        description: "",
        group: "Provider tools",
        source: providerTitle(provider),
        enabled: true,
      })
    }
    for (const row of cloud) add(row)
  }
  return [...configured, ...available.values()]
}

export type DirectoryFilter =
  | "All"
  | "Connected"
  | "Installed"
  | "Available"
  | "Servers"

function appOrder(row: LiveItem) {
  switch (row.connector?.status) {
    case "available":
      return 0
    case "disabled":
    case "unavailable":
      return 1
    case "reported":
      return 2
    case "previous":
      return 3
    default:
      return 4
  }
}

/** A local server can have the same display name as a native app. Never
 * count it as connected or let it replace an app's sign-in affordance. */
export function directoryView(
  rows: LiveItem[],
  filter: DirectoryFilter,
  query: string,
  scope: "apps" | "tools" | "skills"
) {
  const native = scope === "apps"
  const groups = new Map<string, LiveItem[]>()
  const filters: DirectoryFilter[] = native
    ? ["All", "Connected", "Available", "Servers"]
    : ["All", "Installed", "Available"]
  const needle = query.trim().toLowerCase()
  let connected = 0
  let installed = 0
  let servers = 0
  let reported = 0
  let needsAccess = 0
  for (const row of native && filter !== "Servers"
    ? rows.slice().sort((a, b) => appOrder(a) - appOrder(b))
    : rows) {
    const server = row.channel === "server"
    const active =
      row.channel === "account" && row.connector?.status === "available"
    const configured = row.enabled !== undefined
    if (server && configured) servers++
    if (active) connected++
    if (configured) installed++
    if (row.channel === "account") {
      if (
        row.connector?.status === "reported" ||
        row.connector?.status === "previous"
      )
        reported++
      if (
        row.connector?.status === "unavailable" ||
        row.connector?.status === "disabled"
      )
        needsAccess++
    }
    if (native && server !== (filter === "Servers")) continue
    if (filter === "Connected" && !active) continue
    if (filter === "Installed" && !configured) continue
    if (filter === "Available" && configured) continue
    if (
      needle &&
      !row.app &&
      ![row.name, row.description, row.source, row.group]
        .join(" ")
        .toLowerCase()
        .includes(needle)
    )
      continue
    if (!groups.has(row.group)) groups.set(row.group, [])
    groups.get(row.group)!.push(row)
  }
  return {
    filters,
    groups,
    connected,
    installed,
    servers,
    reported,
    needsAccess,
  }
}
