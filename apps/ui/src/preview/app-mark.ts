import { assetUrl } from "@/lib/asset-url"

// Keep this purely presentational. A label can suggest an icon but cannot
// change the identity of a configured server, account or provider tool.
const files = {
  github: "services/github",
  linear: "services/linear",
  stripe: "services/stripe",
  notion: "services/notion",
  supabase: "services/supabase",
  vercel: "services/vercel",
  cloudflare: "services/cloudflare",
  firebase: "services/firebase",
  planetscale: "services/planetscale",
  docker: "services/docker",
  claude: "providers/claude",
  openai: "providers/openai",
  gemini: "providers/gemini",
  cursor: "providers/cursor",
  grok: "providers/grok",
  antigravity: "providers/antigravity",
  slack: "integrations/slack",
  figma: "integrations/figma",
  hubspot: "integrations/hubspot",
  googledrive: "integrations/google-drive",
  googlecalendar: "integrations/google-calendar",
  googlecontacts: "integrations/google-contacts",
  googleanalytics: "integrations/google-analytics",
  googlesheets: "integrations/google-sheets",
  googleslides: "integrations/google-slides",
  googledocs: "integrations/google-docs",
  googlemeet: "integrations/google-meet",
  gmail: "integrations/gmail",
  zoom: "integrations/zoom",
  discord: "integrations/discord",
  intercom: "integrations/intercom",
  calendly: "integrations/calendly",
  typeform: "integrations/typeform",
  dropbox: "integrations/dropbox",
  gitlab: "integrations/gitlab",
  jira: "integrations/jira",
  microsoft: "integrations/microsoft",
  microsoftteams: "integrations/microsoft-teams",
  onenote: "integrations/microsoft-onenote",
  outlookcalendar: "integrations/microsoft-outlook-calendar",
  outlookmail: "integrations/microsoft-outlook-mail",
  sharepoint: "integrations/microsoft-sharepoint",
  onedrive: "integrations/microsoft-onedrive",
  bigquery: "integrations/bigquery",
  canva: "integrations/canva",
  asana: "integrations/asana",
  atlassian: "integrations/atlassian",
  box: "integrations/box",
  icloudmail: "integrations/icloud-mail",
  icloudcalendar: "integrations/icloud-calendar",
  adobeacrobat: "integrations/adobe-acrobat",
  trello: "integrations/trello",
  whatsapp: "integrations/whatsapp",
  youtube: "integrations/youtube",
  aws: "integrations/aws",
  context7: "integrations/context7",
  paper: "integrations/paper",
  automations: "integrations/automations",
  chatgptadsmanager: "integrations/ads",
  chatgptspace: "integrations/space",
  chatgptadmin: "integrations/chatgpt-admin",
  codex: "integrations/codex",
  codexdocumentcontrol: "integrations/document-control",
  codexgoals: "integrations/codex-goals",
  codexsecurityaccess: "integrations/codex-security",
  codextasks: "integrations/codex-tasks",
  meetings: "integrations/meetings",
  capture: "integrations/capture",
  cloudenvironment: "integrations/cloud-environment",
  dailyhealth: "integrations/daily-health",
  cms: "integrations/cms",
  dailymed: "integrations/dailymed",
  daybreakdefensefactory: "integrations/daybreak",
  hotline: "integrations/hotline",
  node: "integrations/node",
  pets: "integrations/pets",
  plugincreator: "integrations/plugin-creator",
  pluginmanagement: "integrations/plugin-management",
  safetysettings: "integrations/safety",
  sites: "integrations/sites",
  spotify: "integrations/spotify",
  unreal: "integrations/unreal",
  videounderstanding: "integrations/video",
  claudecode: "integrations/claude-code",
  clickup: "integrations/clickup",
  circuit: "integrations/circuit",
  clinicaltrialsgov: "integrations/clinical-trials",
  cpeendpointplatform: "integrations/endpoint",
  data: "integrations/data",
  galaxy: "integrations/galaxy",
  nimble: "integrations/nimble",
  cryptocom: "integrations/crypto",
  metaads: "integrations/meta",
  obsidian: "integrations/obsidian",
  cua: "integrations/cua",
}

type App = keyof typeof files
const aliases = new Map<string, App>([
  ["acrobat", "adobeacrobat"],
  ["adobeacrobatreader", "adobeacrobat"],
  ["adsmanager", "chatgptadsmanager"],
  ["amazonwebservices", "aws"],
  ["appleicloudcalendar", "icloudcalendar"],
  ["appleicloudmail", "icloudmail"],
  ["atlassianjira", "jira"],
  ["automation", "automations"],
  ["chatgpt", "openai"],
  ["chatgptcapture", "capture"],
  ["chatgptmeetings", "meetings"],
  ["claudeai", "claude"],
  ["claudecoderemote", "claudecode"],
  ["claudedocs", "claude"],
  ["clinicaltrials", "clinicaltrialsgov"],
  ["cloudflaredeveloperplatform", "cloudflare"],
  ["cmscoverage", "cms"],
  ["cmsopendata", "cms"],
  ["codexcloudenvironment", "cloudenvironment"],
  ["computeruse", "cua"],
  ["cuarepl", "cua"],
  ["defensefactory", "daybreakdefensefactory"],
  ["documentcontrol", "codexdocumentcontrol"],
  ["googlebigquery", "bigquery"],
  ["googlecloudbigquery", "bigquery"],
  ["googlemail", "gmail"],
  ["jirasoftware", "jira"],
  ["meta", "metaads"],
  ["metaadsmanager", "metaads"],
  ["microsoft365", "microsoft"],
  ["microsoftonedrive", "onedrive"],
  ["microsoftonenote", "onenote"],
  ["microsoftoutlook", "outlookmail"],
  ["microsoftoutlookcalendar", "outlookcalendar"],
  ["microsoftoutlookmail", "outlookmail"],
  ["microsoftsharepoint", "sharepoint"],
  ["msteams", "microsoftteams"],
  ["nimbleway", "nimble"],
  ["nodejs", "node"],
  ["noderepl", "node"],
  ["openaideveloperdocs", "openai"],
  ["openaidocs", "openai"],
  ["outlook", "outlookmail"],
  ["teams", "microsoftteams"],
  ["unrealengine", "unreal"],
])

// Transparent single-ink marks follow the resolved theme. Keep brand
// colours intact on the other icons, including when a theme is imported.
const monochrome = new Set<App>([
  "antigravity",
  "codex",
  "cursor",
  "github",
  "grok",
  "intercom",
  "nimble",
  "notion",
  "openai",
  "planetscale",
  "typeform",
  "unreal",
  "vercel",
])

function identify(label: string): App | undefined {
  const raw = label.trim().toLowerCase()
  // Inline activity can carry the full MCP tool id, including the method.
  const tool = /^(?:functions\.)?mcp__(?:codex_apps__)?(.+?)(?:__|$)/.exec(raw)
  const key = (tool?.[1] ?? raw)
    .replace(/^(?:claude[. _]ai|codex[ _]apps|mcp(?:[-_ ]server)?)[-_: ]+/, "")
    .replace(/[-_ ]mcp(?:[-_ ]server)?$/, "")
    .replace(/[-–—_ .]/g, "")
    .replace(/^microsoft365(?=\w)/, "microsoft")
  return Object.hasOwn(files, key) ? (key as App) : aliases.get(key)
}

export function resolveAppMark(name: string) {
  // Match a full product ("Outlook - Calendar") before removing a display
  // suffix. Bare hyphens can be part of a different brand or server name.
  const label = name.trim().replace(/[-–—]\s*(?:work|home|personal)$/iu, "")
  const [base] = label.split(/\s[-(]|[–—·|]|-\s/u, 1)
  const id = identify(label) ?? (base && base !== label ? identify(base) : null)
  if (!id) return null
  return {
    id,
    src: assetUrl(`icons/${files[id]}.svg`),
    monochrome: monochrome.has(id),
  }
}
