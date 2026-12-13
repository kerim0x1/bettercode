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
import type { ConnectorSnapshot } from "@/services/backend/providersApi"
import type {
  WorkspaceProjectMcpServer,
  WorkspaceProjectSkill,
} from "@/services/backend/workspaceApi"
import {
  connectorName,
  groups,
  providerTitle,
  toolsFor,
} from "./integration-data"

export type LiveItem = {
  key: string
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
  function suggest(row: Omit<LiveItem, "key">) {
    const key = row.name.toLowerCase()
    available.set(key, { ...row, key: "suggestion:" + key })
  }
  function add(row: LiveItem) {
    const key = row.name.toLowerCase()
    const preset = available.get(key)
    available.delete(key)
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
    for (const [group, items] of Object.entries(groups))
      for (const [name, description] of items)
        suggest({ name, description, group })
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
        available.delete(name.toLowerCase())
        continue
      }
      suggest({
        name,
        item,
        description: item.description,
        group: available.get(name.toLowerCase())?.group ?? "Developer tools",
      })
    }
    for (const s of servers) {
      const name = connectorName(s.name || s.id)
      add({
        key: "local:" + s.id,
        name,
        description: "",
        group: "Configured",
        server: s,
        source: s.source
          ? "BetterC0de MCP · Imported from " + providerTitle(provider)
          : "BetterC0de MCP",
        enabled: s.enabled !== false,
        auth: s.authenticated ? "Authenticated" : undefined,
      })
    }
    for (const s of project.servers) {
      add({
        key: "project:" + s.id,
        name: connectorName(s.name || s.id),
        description: s.sourcePath,
        group: "Project",
        source: s.sourcePath,
        enabled: s.enabled,
        auth: s.authStatus?.replaceAll("_", " "),
      })
    }
    const tools = providerEnabled ? toolsFor(provider) : []
    const liveNames = new Set(tools.map((tool) => identity(tool.name)))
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
      } else if (liveNames.has(identity(name))) continue
      const source =
        connector.source === "claude-ai"
          ? "Claude.ai"
          : connector.source === "codex-app"
            ? "Codex Apps"
            : providerTitle(provider) + " MCP"
      const previous = connector.status === "previous"
      const row = {
        key,
        name,
        connector,
        source,
        group: previous ? "Previously connected" : source,
        description: previous
          ? "Seen in Claude.ai history. Verify access in Claude."
          : (available.get(id)?.description ??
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
        (tool.name === "codex_apps" && cloud.length > 0)
      )
        continue
      add({
        key: "provider:" + tool.name,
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
