import { readFileSync } from "node:fs"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { AppBadge, AppMark } from "./app-badge"
import { resolveAppMark } from "./app-mark"
import { groups } from "./integration-data"

describe("integration marks", () => {
  it("uses only bundled SVGs for directory entries and known provider apps", () => {
    const names = [
      ...Object.values(groups)
        .flat()
        .map(([name]) => name),
      "Automations",
      "ChatGPT Ads Manager",
      "ChatGPT Space",
      "Codex Document Control",
      "Daybreak Defense Factory",
      "Google Contacts",
      "Google Docs",
      "Hotline",
      "Node REPL",
      "OpenAI Developer Docs",
      "Pets",
      "Plugin Creator",
      "Plugin Management",
      "Safety Settings",
      "Sites",
      "Spotify",
      "Unreal Engine",
      "Video Understanding",
      "Claude Code Remote",
      "Claude Docs",
      "ClickUp",
      "Nimble",
      "Circuit",
      "ClinicalTrials.gov",
      "CPE Endpoint Platform",
      "Data",
      "Galaxy",
      "Atlassian",
      "Cloudflare Developer Platform",
      "Crypto.com",
      "Meta Ads",
      "Obsidian",
      "Paper",
      "CUA REPL",
      "Context7",
      "Docker",
      "PlanetScale",
      "Firebase",
      "AWS",
      "Microsoft Teams",
      "Microsoft OneNote",
      "Microsoft Outlook Calendar",
      "Microsoft Outlook Mail",
      "Microsoft SharePoint",
      "Microsoft OneDrive",
      "BigQuery",
      "Canva",
      "Asana",
      "Box",
      "iCloud Mail",
      "iCloud Calendar",
      "Adobe Acrobat",
      "ChatGPT Admin",
      "Codex Goals",
      "Codex Security Access",
      "Codex Tasks",
      "GitLab",
      "Jira",
      "Meetings",
      "Capture",
      "Cloud Environment",
      "Daily Health",
      "CMS",
      "DailyMed",
    ]
    for (const name of names) {
      const mark = resolveAppMark(name)
      expect(mark?.src, name).toMatch(/^\.?\/icons\/[\w/-]+\.svg$/)
      const svg = readFileSync(
        new URL("../../public/" + mark!.src, import.meta.url),
        "utf8"
      )
      expect(svg).toContain("<svg")
      expect(svg).not.toMatch(
        /<script|<foreignObject|(?:href|src)="(?!#)|url\((?!#)/i
      )
    }
  })

  it.each([
    ["node_repl", "Node REPL"],
    ["claude.ai Nimble", "Nimble"],
    ["CMS Coverage", "CMS"],
    ["CMS Open Data", "CMS"],
    ["unreal_mcp", "Unreal Engine"],
    ["openaiDeveloperDocs", "OpenAI Developer Docs"],
    ["CUA_repl", "CUA REPL"],
    ["claude.ai Gmail - Work", "Gmail"],
    ["Gmail (Home)", "Gmail"],
    ["meta-ads", "Meta Ads"],
    ["functions.mcp__codex_apps__google_drive", "Google Drive"],
    ["mcp__codex_apps__google_calendar__list_events", "Google Calendar"],
    ["functions.mcp__node_repl__js", "Node REPL"],
    ["mcp__github__pull", "GitHub"],
    ["mcp-server-github", "GitHub"],
    ["GitLab–Team", "GitLab"],
    ["Gmail-Work", "Gmail"],
    ["Microsoft OneDrive - Personal", "OneDrive"],
    ["Google BigQuery", "BigQuery"],
    ["Microsoft Outlook - Calendar", "Outlook Calendar"],
    ["Microsoft Outlook - Calendar - Work", "Outlook Calendar"],
    ["Microsoft 365 OneDrive", "Microsoft OneDrive"],
    ["Microsoft Outlook – Mail", "Outlook Mail"],
    ["Outlook Calendar- Work", "Outlook Calendar"],
    ["mcp__codex_apps__microsoft_teams__messages", "Microsoft Teams"],
    ["iCloud Mail | Home", "iCloud Mail"],
    ["jira-software", "Jira"],
    ["Adobe Acrobat Reader", "Adobe Acrobat"],
  ])("matches %s to the %s mark", (source, name) => {
    const mark = resolveAppMark(source)
    expect(mark).not.toBeNull()
    expect(mark).toEqual(resolveAppMark(name))
  })

  it("distinguishes calendar and mail apps from the same vendor", () => {
    for (const brand of ["Microsoft Outlook", "iCloud"]) {
      expect(resolveAppMark(brand + " Calendar")?.src).not.toEqual(
        resolveAppMark(brand + " Mail")?.src
      )
    }
  })

  it("keeps the mark decorative and supports smaller inline sizes", () => {
    const inline = renderToStaticMarkup(<AppMark name="Figma" size={14} />)
    expect(inline).toContain('aria-hidden="true"')
    expect(inline).toContain('alt=""')
    expect(inline).toContain("width:14px;height:14px")
    expect(inline).not.toContain("app-badge")
  })

  it("uses stable initials without turning an unknown name into an asset URL", () => {
    const render = () => renderToStaticMarkup(<AppBadge name="Local Search" />)
    expect(render()).toContain(">LS<")
    expect(render()).toEqual(render())
    for (const name of [
      "constructor",
      "__proto__",
      "../github",
      "https://example.test/figma.svg",
      "Local GitHub Mirror",
      "github-mirror",
      "Gmail-exporter",
    ]) {
      expect(resolveAppMark(name)).toBeNull()
      expect(renderToStaticMarkup(<AppBadge name={name} />)).not.toContain(
        "<img"
      )
    }
  })
})
