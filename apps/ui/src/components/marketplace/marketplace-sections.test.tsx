import { describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import type { CliPlugin, CliPluginInventory } from "@betterc0de/schema"
import type { MarketplaceItem } from "@/lib/marketplace-data"
import { MarketplaceBody } from "@/components/marketplace-modal"
import {
  createPluginActions,
  PluginsSection,
} from "@/components/marketplace-cli-plugins-tab"
import { InstalledSection } from "@/components/marketplace/installed-section"
import { McpSection } from "@/components/marketplace/catalog-sections"
import { serverForItem } from "@/components/marketplace/use-marketplace-catalog"

// The sections never call the backend while rendering; mocked (and hoisted
// above the imports) so they do not pull the backend runtime into the test.
vi.mock("@/services/backend/chatApi", () => ({
  generateSkillContent: vi.fn(),
}))
vi.mock("@/services/backend/providersApi", () => ({
  refreshProviderInstance: vi.fn(async () => undefined),
}))

const components = () => ({
  skills: [] as CliPlugin["components"]["skills"],
  agents: [] as CliPlugin["components"]["agents"],
  commands: [] as CliPlugin["components"]["commands"],
  mcpServers: [] as CliPlugin["components"]["mcpServers"],
  hooks: [] as string[],
})

function plugin(overrides: Partial<CliPlugin>): CliPlugin {
  return {
    source: "claude",
    id: "x@m",
    name: "x",
    marketplace: "m",
    version: "1",
    scope: "user",
    enabled: true,
    installPath: "/plugins/x",
    components: components(),
    ...overrides,
  }
}

const inventory: CliPluginInventory = {
  claude: {
    cliDetected: true,
    plugins: [
      plugin({
        id: "vercel@official",
        name: "vercel",
        description: "Deploy",
        components: {
          ...components(),
          skills: [{ name: "deploy" }, { name: "logs" }],
          mcpServers: [{ name: "vercel" }],
        },
      }),
    ],
  },
  codex: { cliDetected: false, plugins: [] },
  scannedAt: 1,
}

const pluginsState = {
  inventory,
  available: {
    claude: [
      plugin({
        id: "linear@official",
        name: "linear",
        enabled: false,
        installPath: "",
      }),
    ],
    codex: [
      plugin({
        source: "codex",
        id: "chrome@bundled",
        name: "chrome",
        enabled: false,
        installPath: "",
        description: "Chrome automation",
      }),
    ],
  },
  loading: false,
  availableLoading: false,
  error: null,
  mutating: null,
  refresh: async () => {},
  loadAvailable: async () => {},
  mutate: async () => ({ ok: true }),
}
const actions = createPluginActions(pluginsState, () => {})

const catalog = {
  skills: [
    {
      id: "my",
      name: "My skill",
      version: "1.0",
      content: "---\nname: my\n---\n# Title\nDoes things well.",
    },
  ],
  servers: [
    {
      id: "mcp-github",
      name: "GitHub",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      enabled: false,
    },
    { id: "mcp-notion", name: "Notion", enabled: true },
  ],
  busy: new Set<string>(),
  isInstalled: (item: MarketplaceItem) =>
    ["mcp-github", "mcp-notion"].includes(item.id),
  install: () => {},
  removeServer: () => {},
  setServerEnabled: async () => {},
  removeSkill: () => {},
  refresh: async () => {},
  confirmRequest: null,
  setConfirmRequest: () => {},
}

describe("MarketplaceBody", () => {
  it("has one sidebar with the five places and a header with the search", () => {
    const html = renderToStaticMarkup(<MarketplaceBody onClose={() => {}} />)
    for (const label of [
      "Skills",
      "MCP servers",
      "Plugins",
      "Installed",
      "Create skill",
    ]) {
      expect(html).toContain(`>${label}<`)
    }
    expect(html).toMatch(/aria-current="page"[^>]*>.*?>Skills</)
    expect(html).toContain('placeholder="Search skills and skills.sh"')
    expect(html).not.toContain('role="tablist"')
  })
})

describe("PluginsSection", () => {
  it("lists installed plugins with a switch and offered ones with Install", () => {
    const html = renderToStaticMarkup(
      <PluginsSection query="" plugins={pluginsState} actions={actions} />
    )
    expect(html).toContain(">Installed<")
    expect(html).toContain(">Available<")
    expect(html).toContain("2 skills · 1 MCP server")
    expect(html.match(/role="switch"/g)).toHaveLength(1)
    expect(html.match(/>Install</g)).toHaveLength(2)
    expect(html).toContain("Codex isn&#x27;t set up on this computer")
  })

  it("filters both lists by the query", () => {
    const html = renderToStaticMarkup(
      <PluginsSection query="chrome" plugins={pluginsState} actions={actions} />
    )
    expect(html).toContain("Chrome automation")
    expect(html).not.toContain(">Vercel<")
    expect(html).not.toContain(">Installed<")
  })
})

describe("InstalledSection", () => {
  it("groups plugins, MCP servers and skills", () => {
    const html = renderToStaticMarkup(
      <InstalledSection
        query=""
        plugins={pluginsState}
        actions={actions}
        catalog={catalog}
      />
    )
    expect(html).toContain(">Plugins<")
    expect(html).toContain(">MCP servers<")
    expect(html).toContain(">Skills<")
    expect(html).toContain("Does things well.")
    expect(html).toContain("npx -y @modelcontextprotocol/server-github")
  })
})

describe("McpSection", () => {
  it("leaves out entries it cannot install and puts installed ones first", () => {
    const html = renderToStaticMarkup(<McpSection query="" catalog={catalog} />)
    expect(html).not.toContain(">AWS<")
    expect(html.indexOf(">Installed<")).toBeLessThan(
      html.indexOf(">Available<")
    )
    expect(html).toContain('role="switch"')
  })
})

describe("serverForItem", () => {
  const item = (id: string, args: string[]): MarketplaceItem => ({
    id,
    name: id,
    description: "",
    category: "mcp",
    command: "npx",
    args,
  })

  it("does not call every npx entry installed because one npx server is", () => {
    const servers = [
      { id: "mine", command: "npx", args: ["-y", "@supabase/mcp-server"] },
    ]
    expect(
      serverForItem(item("mcp-github", ["-y", "server-github"]), servers)
    ).toBeNull()
    expect(
      serverForItem(
        item("mcp-supabase", ["-y", "@supabase/mcp-server"]),
        servers
      )
    ).toBe(servers[0])
    expect(serverForItem(item("mine", ["anything"]), servers)).toBe(servers[0])
  })
})
