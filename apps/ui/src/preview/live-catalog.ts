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
}

type Source = Pick<MarketplaceCatalog, "servers" | "skills" | "isInstalled">
export function directoryItems(
  page: "integrations" | "skills",
  catalog: Source,
  provider: UiProvider,
  project: {
    servers: WorkspaceProjectMcpServer[]
    skills: WorkspaceProjectSkill[]
  }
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
    const servers = catalog.servers.filter(
      (s) =>
        !s.source ||
        [
          provider.id,
          provider.providerKind,
          provider.providerInstanceId,
        ].includes(s.source)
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
        source: s.source ? "CLI · " + s.source : "BetterC0de MCP",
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
    for (const tool of toolsFor(provider)) {
      add({
        key: "provider:" + tool.name,
        name: tool.name,
        description: "",
        group: "Provider tools",
        source: providerTitle(provider),
        enabled: true,
      })
    }
  }
  return [...configured, ...available.values()]
}
