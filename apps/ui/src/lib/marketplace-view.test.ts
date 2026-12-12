import { describe, expect, it } from "vitest"
import type { CliPlugin } from "@betterc0de/schema"
import type { MarketplaceItem } from "@/lib/marketplace-data"
import {
  catalogItemMatches,
  formatInstalls,
  pluginComponentSummary,
  pluginDisplayName,
  pluginMatches,
  prettifyId,
  registryEntryToItem,
  serviceIconName,
  withoutCuratedDuplicates,
} from "@/lib/marketplace-view"

function plugin(overrides: Partial<CliPlugin> = {}): CliPlugin {
  return {
    source: "claude",
    id: "frontend-design@official",
    name: "frontend-design",
    marketplace: "official",
    version: "1.0.0",
    scope: "user",
    enabled: true,
    installPath: "",
    components: {
      skills: [],
      agents: [],
      commands: [],
      mcpServers: [],
      hooks: [],
    },
    ...overrides,
  }
}

function skill(overrides: Partial<MarketplaceItem>): MarketplaceItem {
  return {
    id: "x",
    name: "X",
    description: "",
    category: "skill",
    ...overrides,
  }
}

describe("formatInstalls", () => {
  it("shortens large counts and stays empty for none", () => {
    expect(formatInstalls(1_234_567)).toBe("1.2M")
    expect(formatInstalls(2_000_000)).toBe("2M")
    expect(formatInstalls(12_345)).toBe("12K")
    expect(formatInstalls(940)).toBe("940")
    expect(formatInstalls(0)).toBe("")
    expect(formatInstalls(undefined)).toBe("")
  })
})

describe("plugin wording", () => {
  it("prefers the display name and otherwise prettifies the id", () => {
    expect(pluginDisplayName(plugin())).toBe("Frontend design")
    expect(
      pluginDisplayName(plugin({ interface: { displayName: "Frontend" } }))
    ).toBe("Frontend")
    expect(prettifyId("GitHub")).toBe("GitHub")
  })

  it("sums up only the components a plugin ships", () => {
    expect(pluginComponentSummary(plugin())).toBe("")
    expect(
      pluginComponentSummary(
        plugin({
          components: {
            skills: [{ name: "a" }],
            agents: [{ name: "b" }, { name: "c" }],
            commands: [],
            mcpServers: [{ name: "s" }],
            hooks: ["h"],
          },
        })
      )
    ).toBe("1 skill · 2 agents · 1 MCP server · 1 hook")
  })

  it("matches every word of the query across name, id, description and category", () => {
    const linear = plugin({
      id: "linear@openai-curated",
      name: "linear",
      description: "Issues and projects",
      interface: { category: "Productivity" },
    })
    expect(pluginMatches(linear, "linear issues")).toBe(true)
    expect(pluginMatches(linear, "productivity")).toBe(true)
    expect(pluginMatches(linear, "linear github")).toBe(false)
    expect(pluginMatches(linear, "   ")).toBe(true)
  })
})

describe("catalog matching", () => {
  it("needs every word somewhere in the item", () => {
    const item = skill({
      name: "React Best Practices",
      description: "React patterns",
      source: "vercel-labs/agent-skills",
    })
    expect(catalogItemMatches(item, "react vercel")).toBe(true)
    expect(catalogItemMatches(item, "react svelte")).toBe(false)
  })

  it("drops registry results that repeat a curated skill, ignoring case", () => {
    const registry = [
      skill({ id: "1", source: "x/y", skillName: "pdf" }),
      skill({ id: "2", source: "x/y", skillName: "docx" }),
    ]
    const curated = [skill({ id: "c", source: "X/Y", skillName: "PDF" })]
    expect(
      withoutCuratedDuplicates(registry, curated).map((item) => item.id)
    ).toEqual(["2"])
  })

  it("maps a registry entry without inventing a description", () => {
    expect(
      registryEntryToItem({
        id: "a/b/c",
        skillId: "c",
        name: "C",
        source: "a/b",
        installs: 5,
      })
    ).toEqual({
      id: "sksh:a/b/c",
      name: "C",
      description: "",
      category: "skill",
      source: "a/b",
      skillName: "c",
      installs: 5,
    })
  })
})

describe("serviceIconName", () => {
  it("finds a bundled logo by whole word only", () => {
    expect(serviceIconName("github-agent")).toBe("github")
    expect(serviceIconName("Vercel")).toBe("vercel")
    expect(serviceIconName("chrome")).toBeNull()
    expect(serviceIconName("notionally")).toBeNull()
  })
})
