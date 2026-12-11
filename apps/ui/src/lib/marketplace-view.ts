/**
 * What the Marketplace shows about an item, kept out of the components so
 * the wording and the matching can be tested without rendering.
 */

import type { CliPlugin } from "@betterc0de/schema"
import type { MarketplaceItem } from "@/lib/marketplace-data"

/** The Marketplace's places, in sidebar order. */
export const MARKETPLACE_SECTIONS = [
  "skills",
  "mcp",
  "plugins",
  "installed",
  "create",
] as const
export type MarketplaceSection = (typeof MARKETPLACE_SECTIONS)[number]

/** "1.2M", "12K", "940"; empty for nothing worth saying. */
export function formatInstalls(installs: number | undefined): string {
  if (!installs || installs <= 0) return ""
  if (installs >= 1_000_000) {
    return `${(installs / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`
  }
  if (installs >= 1_000) return `${Math.round(installs / 1_000)}K`
  return String(installs)
}

export interface RegistrySkill {
  id: string
  skillId: string
  name: string
  source: string
  installs: number
}

/** A skills.sh registry entry as a catalog item; the description is left to the meta line. */
export function registryEntryToItem(entry: RegistrySkill): MarketplaceItem {
  return {
    id: `sksh:${entry.id}`,
    name: entry.name,
    description: "",
    category: "skill",
    source: entry.source,
    skillName: entry.skillId,
    installs: entry.installs,
  }
}

function normalise(text: string): string {
  return text.toLowerCase().trim()
}

/** Every word of the query must appear in the item's name, description or source. */
export function catalogItemMatches(
  item: MarketplaceItem,
  query: string
): boolean {
  const words = normalise(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const haystack = normalise(
    [item.name, item.description, item.source ?? "", item.skillName ?? ""].join(
      " "
    )
  )
  return words.every((word) => haystack.includes(word))
}

/** Registry results that repeat a curated skill (same repo and skill) are dropped. */
export function withoutCuratedDuplicates(
  registry: readonly MarketplaceItem[],
  curated: readonly MarketplaceItem[]
): MarketplaceItem[] {
  const key = (item: MarketplaceItem) =>
    `${item.source ?? ""}#${item.skillName ?? ""}`.toLowerCase()
  const taken = new Set(curated.filter((item) => item.source).map(key))
  return registry.filter((item) => !taken.has(key(item)))
}

export function pluginDisplayName(plugin: CliPlugin): string {
  return plugin.interface?.displayName || prettifyId(plugin.name)
}

/** "frontend-design" → "Frontend design"; names that already carry capitals stay. */
export function prettifyId(name: string): string {
  if (/[A-Z]/.test(name)) return name
  const words = name.split(/[-_]+/).filter(Boolean)
  if (words.length === 0) return name
  const text = words.join(" ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function pluginSummary(plugin: CliPlugin): string {
  return (
    plugin.interface?.shortDescription ||
    plugin.description ||
    `From ${plugin.marketplace || "a local marketplace"}`
  )
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}

/** "40 skills · 3 agents · 1 MCP server"; empty when the plugin ships nothing we can see. */
export function pluginComponentSummary(plugin: CliPlugin): string {
  const c = plugin.components
  return [
    c.skills.length ? plural(c.skills.length, "skill") : "",
    c.agents.length ? plural(c.agents.length, "agent") : "",
    c.commands.length ? plural(c.commands.length, "command") : "",
    c.mcpServers.length ? plural(c.mcpServers.length, "MCP server") : "",
    c.hooks.length ? plural(c.hooks.length, "hook") : "",
  ]
    .filter(Boolean)
    .join(" · ")
}

export function pluginMatches(plugin: CliPlugin, query: string): boolean {
  const words = normalise(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const haystack = normalise(
    [
      plugin.name,
      plugin.id,
      plugin.description ?? "",
      plugin.interface?.displayName ?? "",
      plugin.interface?.shortDescription ?? "",
      plugin.interface?.category ?? "",
    ].join(" ")
  )
  return words.every((word) => haystack.includes(word))
}

export const CLI_LABEL: Record<CliPlugin["source"], string> = {
  claude: "Claude Code",
  codex: "Codex",
}

/** Service logos shipped in `public/icons/services`, matched on a plugin's or server's name. */
const SERVICE_ICONS = [
  "cloudflare",
  "docker",
  "figma",
  "firebase",
  "github",
  "linear",
  "notion",
  "planetscale",
  "stripe",
  "supabase",
  "vercel",
] as const

export function serviceIconName(name: string): string | null {
  const words = normalise(name).split(/[^a-z0-9]+/)
  return SERVICE_ICONS.find((service) => words.includes(service)) ?? null
}

/** Logos that are black on transparent and need inverting on dark themes. */
export const DARK_SERVICE_ICONS = new Set([
  "github",
  "linear",
  "notion",
  "vercel",
])
