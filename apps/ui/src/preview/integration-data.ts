import type { UiProvider } from "@/lib/provider-types"
import type { Detection } from "./studio-store"

export const groups: Record<string, [string, string][]> = {
  Popular: [
    ["Slack", "Follow channel activity and share team updates."],
    ["Notion", "Search notes and turn findings into project pages."],
    ["Linear", "Track issues and link them to release work."],
    ["Figma", "Preview designs and reference frames in chat."],
    ["GitHub", "Review pull requests, issues and build results."],
    ["HubSpot", "Bring contacts, companies and deals into a report."],
    ["Stripe", "Compare payments and subscription activity."],
    ["Vercel", "Inspect previews and deployment status."],
    ["Supabase", "Explore the project schema and query data."],
    ["Cloudflare", "Check deployments, domains and traffic."],
  ],
  Google: [
    ["Google Drive", "Find files and reference documents in chat."],
    ["Google Calendar", "See upcoming meetings and check availability."],
    ["Google Analytics", "Compare traffic and signups across campaigns."],
    ["Google Sheets", "Read rows and prepare updates for a sheet."],
    ["Gmail", "Find conversations and prepare email drafts."],
  ],
  Communication: [
    ["Zoom", "Review meeting notes and recording links."],
    ["Discord", "Follow channels and share project updates."],
    ["Intercom", "Find customer conversations and summarize issues."],
    ["Calendly", "Review scheduled calls and booking details."],
    ["Typeform", "Turn form responses into project tasks."],
    ["Dropbox", "Find shared files and add them to a task."],
  ],
}
const known = Object.values(groups)
  .flat()
  .map(([name]) => name)
const normalize = (key: string) => key.toLowerCase().replace(/[-_ .]/g, "")
const aliases: Record<string, string> = {
  openaideveloperdocs: "OpenAI Developer Docs",
  noderepl: "Node REPL",
  unreal: "Unreal Engine",
  cuarepl: "CUA REPL",
  metaads: "Meta Ads",
  googledocs: "Google Docs",
  googlecontacts: "Google Contacts",
  claudeai: "Claude",
}

export function connectorName(key: string) {
  const label = key.replace(/^claude[._ ]ai[_ ]+/i, "").trim()
  const slug = normalize(label.replace(/^mcp[-_ ]|[-_ ]mcp$/gi, ""))
  if (Object.hasOwn(aliases, slug)) return aliases[slug]!
  return known.find((n) => normalize(n) === slug) ?? label
}

const descriptions: Record<string, string> = {
  "Google Contacts": "Find people and look up contact details.",
  "Google Docs": "Read, draft and edit shared documents.",
  "Claude Code Remote": "Work with Claude Code sessions across devices.",
  "Claude Docs": "Create documents and review drafts in Claude.",
  ClickUp: "Find tasks, track projects and update team work.",
  Nimble: "Search the web and extract data from pages.",
  "Crypto.com": "Look up prices and market data.",
  "Meta Ads": "Review campaigns, ad sets and performance.",
  Spotify: "Find songs, explore playlists and manage playback.",
  "ChatGPT Ads Manager": "Review campaigns, audiences and account activity.",
  "ChatGPT Space": "Find pages and work on shared documents.",
  "Codex Document Control": "Work with open document sessions.",
  "Daybreak Defense Factory": "Review security scans and findings.",
  Hotline: "Find local crisis support resources.",
  "Safety Settings": "Review family and account safety settings.",
  Automations: "Manage scheduled tasks and reminders.",
  Pets: "Manage your workspace companion.",
  "Plugin Creator": "Create and update private plugins.",
  "Plugin Management": "Manage installed apps and plugins.",
  Sites: "Build, preview and publish sites.",
  "Video Understanding": "Review videos and find specific moments.",
  "OpenAI Developer Docs": "Search the OpenAI API and developer guides.",
  "Node REPL": "Run JavaScript in a persistent Node.js session.",
  "Unreal Engine": "Work with projects and assets in the editor.",
  "CUA REPL": "Interact with browser tabs and desktop apps.",
  Obsidian: "Search notes and work with your vault.",
  Paper: "Search and read research papers.",
}

export function appDescription(name: string) {
  const base = name.split(/\s+[-–]\s+/)[0]!
  const common = Object.values(groups)
    .flat()
    .find(([key]) => key === base)
  return (
    common?.[1] ??
    (Object.hasOwn(descriptions, base) ? descriptions[base] : undefined)
  )
}
export function providerTitle(provider: UiProvider) {
  switch (provider.id) {
    case "claude":
      return "Claude"
    case "codex":
      return "Codex"
    case "antigravity":
      return "AGY · Gemini"
    default:
      return provider.name
  }
}

export function toolsFor(provider: UiProvider) {
  const tools = new Set<string>()
  for (const tool of provider.tools ?? []) {
    const match = /^(?:functions\.)?mcp__([^/]+?)__/.exec(tool.id)
    if (match) tools.add(connectorName(match[1]!))
  }
  return [...tools].map((name) => ({ name, source: "Provider tools" }))
}

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v)

// Only copy the display key and enabled flag. Never retain commands, URLs or environment values.
export function readServerNames(
  file: string,
  text: string,
  selected: string
): { provider: string; items: Detection[] } {
  const found = new Map<string, Detection>()
  let provider = selected
  const add = (id: string, disabled: boolean) => {
    if (!id.trim() || !/^[\w .@-]{1,90}$/.test(id)) return
    const name = connectorName(id)
    found.set(name, { name, source: "Local config", disabled })
  }
  const input = text.replace(/^\uFEFF/, "")
  if (/\.toml$/i.test(file)) {
    provider = "codex"
    let current = ""
    // Only server table headers and their top-level enabled flag are relevant.
    for (const line of input.split(/\r?\n/)) {
      if (/^\s*\[/.test(line)) {
        const header =
          /^\s*\[\s*mcp_servers\s*\.\s*(?:([\w-]+)|"([\w .@-]+)"|'([\w .@-]+)')\s*\]\s*(?:#.*)?$/.exec(
            line
          )
        current = header?.[1] ?? header?.[2] ?? header?.[3] ?? ""
        if (current) add(current, false)
      } else if (current && /^\s*enabled\s*=\s*false\s*(?:#.*)?$/.test(line))
        add(current, true)
    }
  } else {
    const data: unknown = JSON.parse(input)
    if (!record(data)) throw new Error("Invalid config")
    if (/claude|^\.mcp\.json$/i.test(file)) provider = "claude"
    if (/gemini|^mcp_config\.json$/i.test(file)) provider = "antigravity"
    function extract(servers: unknown) {
      if (!record(servers)) return
      for (const [id, value] of Object.entries(servers)) {
        if (record(value))
          add(id, value.enabled === false || value.disabled === true)
      }
    }
    extract(data.mcpServers)
    if (record(data.projects)) {
      for (const project of Object.values(data.projects))
        if (record(project)) extract(project.mcpServers)
    }
  }
  return { provider, items: [...found.values()] }
}

export function runtimeServers(
  servers: readonly {
    id: string
    name: string
    source?: string
    enabled: boolean
    authenticated?: boolean
    authStatus?: string
  }[],
  provider: UiProvider
): Detection[] {
  return servers
    .filter(
      (s) =>
        !s.source ||
        s.source === provider.id ||
        s.source === provider.providerKind
    )
    .map((s) => ({
      name: connectorName(s.name || s.id),
      source: s.source ? "CLI · " + s.source : "Workspace MCP",
      disabled: !s.enabled,
      authenticated:
        s.enabled &&
        (s.authenticated === true || s.authStatus === "authenticated"),
    }))
}
