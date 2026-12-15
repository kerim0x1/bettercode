import {
  asRecord,
  describeProviderToolActivity,
  isRecord,
  isSensitiveProviderFieldName,
  readString,
} from "@betterc0de/schema"
import type { ToolCallData } from "@/components/chat/tool-call-item"
import { toolStepState } from "./tool-step-state"
import { isLocalHost } from "./canvas-paste"
import { resolveSourceTarget } from "./source-target"

export type ThinkingSource = { label: string; href?: string; brand?: string }
type SearchStatus = "searching" | "searched" | "failed" | null

const MAX_SOURCES = 24
const MAX_TEXT = 32_000
const services = new Map([
  ["github.com", "GitHub"],
  ["slack.com", "Slack"],
  ["notion.so", "Notion"],
  ["notion.site", "Notion"],
  ["linear.app", "Linear"],
  ["figma.com", "Figma"],
  ["openai.com", "OpenAI"],
  ["wikipedia.org", "Wikipedia"],
  ["drive.google.com", "Google Drive"],
  ["docs.google.com", "Google Docs"],
  ["mail.google.com", "Gmail"],
])

function connectorName(server: string, method: string) {
  const name = (server === "codex_apps" ? method : server).replace(/-/g, "_")
  for (const brand of services.values()) {
    const id = brand.toLowerCase().replace(/ /g, "_")
    if (name === id || name.startsWith(id + "_")) return brand
  }
  if (/^[a-z]{2,20}$/.test(server))
    return server[0]!.toUpperCase() + server.slice(1)
}

function searchTool(tool: ToolCallData, input: Record<string, unknown>) {
  const name = tool.name.slice(0, 192).trim().toLowerCase()
  if (
    input.command != null ||
    input.CommandLine != null ||
    input.executable != null
  )
    return
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
  if (mcp) {
    const [, server, method] = mcp
    if (
      /(?:filesystem|local_files|betterc0de|shell|terminal|codebase|^fs$|^workspace$)/.test(
        server
      ) ||
      !/(?:^|[_-])(?:search|websearch)(?:[_-]|$)/.test(method)
    )
      return
    return { fetch: false, brand: connectorName(server, method) }
  }

  // The legacy web_search bucket also holds file searches. A query alone
  // cannot identify the tool, and an ACP title can be the query itself.
  if (
    name === "web_search" &&
    (tool.kind === "search" ||
      input.pattern != null ||
      input.path != null ||
      input.glob != null ||
      input.directory != null ||
      /^file search/i.test(tool.title ?? ""))
  )
    return
  const { action } = describeProviderToolActivity({
    toolName: name,
    title: name === "tool" ? tool.title?.slice(0, 192) : undefined,
    kind:
      tool.kind === "fetch" || tool.kind === "web_fetch"
        ? tool.kind
        : undefined,
  })
  if (action === "web_fetch" || (name === "fetch" && input.url))
    return { fetch: true }
  if (
    action === "web_search" ||
    /^(?:google[ _-]?search|searchweb)$/.test(name)
  )
    return { fetch: false }
}

const sensitive =
  /(?:bearer\s+|\bsk-[\w-]{12,}|gh[pousr]_|github_pat_|xox[baprs]-|eyJ[\w-]+\.eyJ|(?:password|passwd|secret|token|key|auth(?:orization)?|cookie|session(?:id)?|signature|sig)\s*["']?\s*[:=])/i

function shortLabel(value: unknown) {
  if (typeof value !== "string" || value.length > 1024) return
  const label = value.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()
  if (!label || /:\/\/|\S@\S/.test(label) || sensitive.test(label)) return
  return label.length > 80
    ? Array.from(label).slice(0, 79).join("").trimEnd() + "…"
    : label
}

function linkSource(raw: unknown, title: string | undefined) {
  if (typeof raw !== "string" || !/^https?:\/\//i.test(raw)) return
  const target = resolveSourceTarget({ kind: "external", url: raw })
  if (target?.kind !== "external") return
  const url = new URL(target.url)
  const host = url.hostname.replace(/^www\./, "")
  // Only fully qualified domain names. Never resolve a host, request an
  // icon, or promote a signed URL, loopback or LAN address to a chat link.
  if (
    host.length > 253 ||
    !/^(?:[a-z\d][a-z\d-]{0,62}\.)+[a-z]{2,63}$/i.test(host) ||
    isLocalHost(host) ||
    /\.(?:lan|internal|home|corp|localdomain|arpa|onion)$/i.test(host) ||
    [...url.searchParams.keys()].some(
      (key) =>
        isSensitiveProviderFieldName(key) || /^(?:sid|code|ticket)$/i.test(key)
    )
  )
    return
  try {
    const decoded = decodeURIComponent(target.url)
    if (sensitive.test(decoded) || /[\p{Cc}\p{Cf}]/u.test(decoded)) return
  } catch {
    return
  }
  const known =
    services.get(host) ?? services.get(host.split(".").slice(-2).join("."))
  const brand = known ?? (title ? host : undefined)
  return {
    href: target.url,
    label: title ?? known ?? host,
    ...(brand ? { brand } : {}),
  }
}

// Walk only result envelopes. In particular, do not harvest links from a
// fetched page, command output, response headers, or MCP configuration.
function searchResults(
  tool: ToolCallData,
  add: (url: unknown, title?: unknown) => void
) {
  let remaining = 128
  let chars = MAX_TEXT
  // Claude's server tool projects only title/URL pairs into the transcript.
  // Require the whole envelope, so snippets and partial results stay unlabelled.
  if (
    tool.providerKind === "claude" &&
    tool.name === "web_search" &&
    typeof tool.output === "string" &&
    tool.output.length <= chars
  ) {
    const lines = tool.output.trim().split(/\r?\n/, remaining * 2 + 1)
    if (
      lines.length % 2 === 0 &&
      lines.every((line, i) =>
        i % 2 === 1
          ? /^https?:\/\/\S+$/i.test(line)
          : line.trim() && !/^(?:https?:\/\/|URL:|Links:)/i.test(line.trim())
      )
    ) {
      for (let i = 0; i < lines.length; i += 2) add(lines[i + 1], lines[i])
      return
    }
  }
  function visit(value: unknown, depth: number) {
    if (--remaining < 0 || depth > 7) return
    if (Array.isArray(value)) {
      for (const item of value) {
        if (remaining <= 0) break
        visit(item, depth + 1)
      }
    } else if (isRecord(value)) {
      const url = readString(
        value,
        "html_url",
        "webViewLink",
        "permalink",
        "url",
        "uri",
        "href",
        "link"
      )
      if (url) {
        add(url, value.title ?? value.name)
        return
      }
      for (const key of [
        "results",
        "sources",
        "links",
        "items",
        "action",
        "structuredContent",
        "groundingMetadata",
        "groundingChunks",
        "web",
        "rawOutput",
        "result",
        "content",
        "text",
      ]) {
        if (value[key] !== undefined) visit(value[key], depth + 1)
      }
    } else if (typeof value === "string" && chars > 0) {
      let text = value.slice(0, chars)
      chars -= text.length
      if (text.length < value.length)
        text = text.slice(0, Math.max(0, text.lastIndexOf("\n")))
      // MCP content blocks can contain JSON. Claude also emits a single
      // "Links: [...]" line alongside prose.
      const json = /^Links:\s*(\[.*\])/im.exec(text)?.[1] ?? text.trim()
      if (json.startsWith("{") || /^\[\s*[{"]/.test(json)) {
        try {
          visit(JSON.parse(json), depth + 1)
        } catch {
          // A streaming preview can end in the middle of a result.
        }
        return
      }
      for (const match of text.matchAll(
        /\[([^\]\r\n]{1,256})\]\((https?:\/\/[^\s)]+)\)|^(?:URL:\s*)?(https?:\/\/\S+)$/gim
      )) {
        if (--remaining < 0) break
        add(match[2] ?? match[3], match[1])
      }
    }
  }
  visit(tool.output ?? tool.outputPreview, 0)
}

export function thinkingSearch(tools: readonly ToolCallData[]): {
  sources: ThinkingSource[]
  status: SearchStatus
} {
  const sources = new Map<string, ThinkingSource>()
  let status: SearchStatus = null
  for (const tool of tools) {
    const input = asRecord(tool.input)
    const search = searchTool(tool, input)
    if (!search) continue
    const state = toolStepState(tool)
    if (state === "failed") {
      status ??= "failed"
      continue
    }
    if (state === "pending") status = "searching"
    else if (status !== "searching") status = "searched"
    if (sources.size >= MAX_SOURCES) continue

    let linked = false
    function add(url: unknown, title?: unknown) {
      if (sources.size >= MAX_SOURCES) return
      const source = linkSource(url, shortLabel(title))
      if (!source) return
      linked = true
      const previous = sources.get(source.href)
      if (!previous?.brand || previous.label === previous.brand)
        sources.set(source.href, source)
    }
    const action = asRecord(input.action)
    const output = asRecord(tool.output)
    const resultAction = asRecord(output.action)
    // Codex records openPage and findInPage under web_search.
    const fetch = search.fetch || action.url || resultAction.url
    if (fetch) add(output.url ?? resultAction.url, output.title)
    else searchResults(tool, add)
    add(input.url ?? input.Url ?? input.uri ?? action.url, output.title)
    if (linked || fetch) continue

    for (const data of [input, action, output, resultAction]) {
      const queries = Array.isArray(data.queries)
        ? data.queries.slice(0, 8)
        : []
      for (const query of [
        readString(data, "query", "Query", "q", "search_query"),
        ...queries,
      ]) {
        const label = shortLabel(query)
        if (!label || sources.size >= MAX_SOURCES) continue
        const { brand } = search
        sources.set([brand, label].join("\n"), {
          label,
          ...(brand ? { brand } : {}),
        })
      }
    }
  }
  return { status, sources: [...sources.values()] }
}
