// @ts-check
/**
 * Finds web servers running on this computer for the Canvas preview: the
 * TCP ports something listens on at localhost, the process behind each, and
 * a plain HTTP request to tell a page from any other service.
 *
 * - Listening ports: `netstat -ano` (Windows), `lsof` (macOS), `ss` (Linux).
 * - Processes: CIM through PowerShell (Windows), `ps` and `lsof` (macOS),
 *   `/proc` (Linux). A server belongs to a project when its process runs in
 *   the project folder or its command line names a path inside it (`node
 *   C:\app\node_modules\vite\bin\vite.js`).
 * - A port counts when `/` answers with HTML or a redirect. JSON APIs, RPC
 *   endpoints and the like are left out.
 *
 * A scan is shared by every caller for a few seconds, and process details
 * are kept per PID, so several Canvas cards polling at once cost one scan.
 * The renderer gets ports, titles and process names, never command lines.
 */

const { execFile } = require("node:child_process")
const fs = require("node:fs/promises")
const http = require("node:http")

const SCAN_TTL_MS = 2_500
const PROCESS_TTL_MS = 60_000
const COMMAND_TIMEOUT_MS = 6_000
const PROBE_TIMEOUT_MS = 1_200
const PROBE_MAX_BYTES = 64 * 1024
const MAX_PROBES = 48
// Privileged ports and the OS's ephemeral range hold system services and
// outgoing sockets; dev servers sit between them.
const MIN_PORT = 1024
const MAX_PORT = 49151

const SYSTEM_PROCESSES = new Set([
  "system",
  "idle",
  "svchost.exe",
  "lsass.exe",
  "wininit.exe",
  "services.exe",
  "spoolsv.exe",
  "smss.exe",
  "csrss.exe",
  "winlogon.exe",
  "launchd",
  "rapportd",
  "controlcenter",
  "systemd",
  "systemd-resolved",
  "cupsd",
  "sshd",
])

const LOOPBACK_OR_ANY = new Set([
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "::",
  "*",
  "localhost",
])

/** @typedef {{ host: string, port: number, pid: number | null, name: string | null }} Listener */
/** @typedef {{ name: string | null, commandLine: string | null, cwd: string | null, at: number }} ProcessInfo */
/**
 * @typedef {{
 *   url: string,
 *   port: number,
 *   title: string | null,
 *   processName: string | null,
 *   commandLine: string | null,
 *   cwd: string | null,
 * }} ScannedServer
 */
/**
 * What the renderer receives.
 * @typedef {{ url: string, port: number, title: string | null, processName: string | null, inProject: boolean }} RunningDevServer
 */

/**
 * `[::1]` and `::1` alike, lower case.
 * @param {string} host
 */
function bareHost(host) {
  return host.replace(/^\[|\]$/g, "").toLowerCase()
}

/**
 * Split `host:port`, `[v6]:port` or `*:port`.
 * @param {string} address
 */
function splitAddress(address) {
  const index = address.lastIndexOf(":")
  if (index <= 0) return null
  const port = Number.parseInt(address.slice(index + 1), 10)
  if (!Number.isInteger(port)) return null
  return { host: bareHost(address.slice(0, index)), port }
}

/**
 * `netstat -ano` rows. The state column is localized ("LISTENING",
 * "ABHÖREN"), so a listener is recognised by its foreign address instead:
 * a wildcard host with port 0.
 * @param {string} output
 * @returns {Listener[]}
 */
function parseNetstat(output) {
  /** @type {Listener[]} */
  const rows = []
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*TCP\s+(\S+)\s+(\S+)\s+\S+\s+(\d+)\s*$/i.exec(line)
    if (!match) continue
    const local = splitAddress(match[1])
    const foreign = splitAddress(match[2])
    if (!local || !foreign || foreign.port !== 0) continue
    if (!["0.0.0.0", "::", "*"].includes(foreign.host)) continue
    rows.push({ ...local, pid: Number(match[3]), name: null })
  }
  return rows
}

/**
 * `lsof -nP -iTCP -sTCP:LISTEN -Fpcn`: a `p` line starts a process, `c`
 * names it, each `n` is one listening address.
 * @param {string} output
 * @returns {Listener[]}
 */
function parseLsof(output) {
  /** @type {Listener[]} */
  const rows = []
  /** @type {number | null} */
  let pid = null
  /** @type {string | null} */
  let name = null
  for (const line of output.split(/\r?\n/)) {
    const field = line.charAt(0)
    const value = line.slice(1)
    if (field === "p") {
      pid = Number.parseInt(value, 10)
      name = null
    } else if (field === "c") {
      name = value
    } else if (field === "n") {
      const local = splitAddress(value.split("->")[0] ?? value)
      if (local) rows.push({ ...local, pid, name })
    }
  }
  return rows
}

/**
 * `ss -ltnpH`: `LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=12,fd=20))`.
 * The process column shows only for the user's own processes.
 * @param {string} output
 * @returns {Listener[]}
 */
function parseSs(output) {
  /** @type {Listener[]} */
  const rows = []
  for (const line of output.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/)
    if (fields.length < 5) continue
    const local = splitAddress(fields[3])
    if (!local) continue
    const rest = fields.slice(5).join(" ")
    const pid = /pid=(\d+)/.exec(rest)
    const name = /\(\("([^"]+)"/.exec(rest)
    rows.push({
      ...local,
      pid: pid ? Number(pid[1]) : null,
      name: name ? name[1] : null,
    })
  }
  return rows
}

/**
 * @param {string} file
 * @param {string[]} args
 * @returns {Promise<string>}
 */
function run(file, args) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        windowsHide: true,
        timeout: COMMAND_TIMEOUT_MS,
        maxBuffer: 8 * 1024 * 1024,
        encoding: "utf8",
      },
      (error, stdout) => {
        // lsof exits 1 when nothing matches; its output is still valid.
        if (error && !stdout) reject(error)
        else resolve(String(stdout))
      }
    )
  })
}

/**
 * @param {string} platform
 * @returns {Promise<Listener[]>}
 */
async function listListeners(platform) {
  if (platform === "win32") return parseNetstat(await run("netstat", ["-ano"]))
  if (platform === "darwin") {
    return parseLsof(
      await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn"])
    )
  }
  return parseSs(await run("ss", ["-ltnpH"]))
}

/** @type {Map<number, ProcessInfo>} */
const processCache = new Map()

/**
 * Name, command line and working folder for each PID not looked up in the
 * last minute.
 * @param {number[]} pids
 * @param {string} platform
 */
async function loadProcesses(pids, platform) {
  const now = Date.now()
  const missing = pids.filter((pid) => {
    const cached = processCache.get(pid)
    return !cached || now - cached.at > PROCESS_TTL_MS
  })
  if (missing.length === 0) return
  /** @type {Map<number, Omit<ProcessInfo, "at">>} */
  const found = new Map()
  try {
    if (platform === "win32") {
      const filter = missing.map((pid) => `ProcessId=${pid}`).join(" OR ")
      const output = await run("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Get-CimInstance Win32_Process -Filter '${filter}' | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress`,
      ])
      const parsed = output.trim() ? JSON.parse(output) : []
      for (const row of Array.isArray(parsed) ? parsed : [parsed]) {
        if (!row || typeof row.ProcessId !== "number") continue
        found.set(row.ProcessId, {
          name: typeof row.Name === "string" ? row.Name : null,
          commandLine:
            typeof row.CommandLine === "string" ? row.CommandLine : null,
          cwd: null,
        })
      }
    } else if (platform === "darwin") {
      const list = missing.join(",")
      const [args, cwds] = await Promise.all([
        run("ps", ["-o", "pid=,args=", "-p", list]).catch(() => ""),
        run("lsof", ["-a", "-d", "cwd", "-Fn", "-p", list]).catch(() => ""),
      ])
      for (const line of args.split("\n")) {
        const match = /^\s*(\d+)\s+(.*)$/.exec(line)
        if (match) {
          found.set(Number(match[1]), {
            name: null,
            commandLine: match[2],
            cwd: null,
          })
        }
      }
      /** @type {number | null} */
      let pid = null
      for (const line of cwds.split("\n")) {
        if (line.startsWith("p")) pid = Number.parseInt(line.slice(1), 10)
        else if (line.startsWith("n") && pid !== null) {
          const entry = found.get(pid) ?? {
            name: null,
            commandLine: null,
            cwd: null,
          }
          found.set(pid, { ...entry, cwd: line.slice(1) })
        }
      }
    } else {
      await Promise.all(
        missing.map(async (pid) => {
          const [cmdline, cwd] = await Promise.all([
            fs.readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => null),
            fs.readlink(`/proc/${pid}/cwd`).catch(() => null),
          ])
          found.set(pid, {
            name: null,
            commandLine: cmdline ? cmdline.split("\0").join(" ").trim() : null,
            cwd,
          })
        })
      )
    }
  } catch {
    // Details are a bonus: without them servers still list, unmatched.
  }
  for (const pid of missing) {
    processCache.set(pid, {
      name: null,
      commandLine: null,
      cwd: null,
      ...found.get(pid),
      at: now,
    })
  }
  for (const [pid, info] of processCache) {
    if (now - info.at > PROCESS_TTL_MS * 5) processCache.delete(pid)
  }
}

/**
 * GET / on the port, reading at most 64 KB. A page answers with HTML or a
 * redirect; its `<title>` names it in the list.
 * @param {string} host
 * @param {number} port
 * @returns {Promise<{ page: boolean, title: string | null }>}
 */
function probe(host, port) {
  return new Promise((resolve) => {
    let settled = false
    /** @param {{ page: boolean, title: string | null }} result */
    const finish = (result) => {
      if (settled) return
      settled = true
      request.destroy()
      resolve(result)
    }
    const request = http.get(
      {
        host,
        port,
        path: "/",
        timeout: PROBE_TIMEOUT_MS,
        headers: { accept: "text/html", "user-agent": "BetterC0de-Canvas" },
      },
      (response) => {
        const status = response.statusCode ?? 0
        const type = String(response.headers["content-type"] ?? "")
        if (status >= 300 && status < 400) {
          finish({ page: true, title: null })
          return
        }
        if (status >= 500 || !/text\/html/i.test(type)) {
          finish({ page: false, title: null })
          return
        }
        let body = ""
        response.setEncoding("utf8")
        response.on("data", (chunk) => {
          body += chunk
          const title = /<title[^>]*>([^<]*)<\/title>/i.exec(body)
          if (title || body.length >= PROBE_MAX_BYTES) {
            finish({ page: true, title: cleanTitle(title?.[1]) })
          }
        })
        response.on("end", () => {
          const title = /<title[^>]*>([^<]*)<\/title>/i.exec(body)
          finish({ page: true, title: cleanTitle(title?.[1]) })
        })
        response.on("error", () => finish({ page: true, title: null }))
      }
    )
    request.on("timeout", () => finish({ page: false, title: null }))
    request.on("error", () => finish({ page: false, title: null }))
  })
}

/** @param {string | undefined} raw */
function cleanTitle(raw) {
  if (!raw) return null
  const text = raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
  return text ? text.slice(0, 120) : null
}

/**
 * Where to send the probe: the bound loopback address, else IPv4.
 * @param {string} host
 */
function probeHost(host) {
  return host === "::1" ? "::1" : "127.0.0.1"
}

/**
 * Every page served on this computer's loopback, one per port.
 * @param {{ platform?: string, excludePorts?: ReadonlySet<number> }} [options]
 * @returns {Promise<ScannedServer[]>}
 */
async function scanServers(options = {}) {
  const platform = options.platform ?? process.platform
  const exclude = options.excludePorts ?? new Set()
  const listeners = (await listListeners(platform)).filter(
    (row) =>
      LOOPBACK_OR_ANY.has(row.host) &&
      row.port >= MIN_PORT &&
      row.port <= MAX_PORT &&
      !exclude.has(row.port) &&
      row.pid !== 0 &&
      row.pid !== 4 &&
      row.pid !== process.pid
  )
  // One entry per port; a server bound to both IPv4 and IPv6 is one server.
  /** @type {Map<number, Listener>} */
  const byPort = new Map()
  for (const row of listeners) {
    const known = byPort.get(row.port)
    if (!known || (known.host !== "::1" && row.host === "::1")) {
      byPort.set(row.port, { ...row, name: row.name ?? known?.name ?? null })
    }
  }
  const pids = [
    ...new Set(
      [...byPort.values()]
        .map((row) => row.pid)
        .filter((pid) => typeof pid === "number" && pid > 0)
    ),
  ]
  await loadProcesses(/** @type {number[]} */ (pids), platform)
  const candidates = [...byPort.values()]
    .map((row) => {
      const info = row.pid ? processCache.get(row.pid) : undefined
      return { row, info, name: info?.name ?? row.name }
    })
    .filter(({ name }) => !name || !SYSTEM_PROCESSES.has(name.toLowerCase()))
    .sort((a, b) => a.row.port - b.row.port)
    .slice(0, MAX_PROBES)
  const probed = await Promise.all(
    candidates.map(async ({ row, info, name }) => {
      const result = await probe(probeHost(row.host), row.port)
      if (!result.page) return null
      /** @type {ScannedServer} */
      const server = {
        url: `http://localhost:${row.port}/`,
        port: row.port,
        title: result.title,
        processName: name ?? null,
        commandLine: info?.commandLine ?? null,
        cwd: info?.cwd ?? null,
      }
      return server
    })
  )
  return /** @type {ScannedServer[]} */ (probed.filter(Boolean))
}

/**
 * Forward slashes, no trailing slash, case folded where paths ignore case.
 * @param {string} value
 * @param {string} platform
 */
function normalizePath(value, platform) {
  const text = value.replace(/\\/g, "/").replace(/\/+$/, "")
  return platform === "win32" || platform === "darwin"
    ? text.toLowerCase()
    : text
}

/**
 * Whether the server's process runs in the project or names a path in it.
 * @param {ScannedServer} server
 * @param {string} projectPath
 * @param {string} [platform]
 */
function belongsToProject(server, projectPath, platform = process.platform) {
  const project = normalizePath(projectPath, platform)
  if (!project) return false
  if (server.cwd) {
    const cwd = normalizePath(server.cwd, platform)
    if (cwd === project || cwd.startsWith(`${project}/`)) return true
  }
  if (server.commandLine) {
    const command = normalizePath(server.commandLine, platform)
    return (
      command.includes(`${project}/`) ||
      new RegExp(`${escapeRegExp(project)}(?=["'\\s]|$)`).test(command)
    )
  }
  return false
}

/** @param {string} text */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/**
 * A scanner that shares one scan between callers for a short while.
 * @param {{ platform?: string, now?: () => number, scan?: typeof scanServers }} [deps]
 */
function createDevServerScanner(deps = {}) {
  const platform = deps.platform ?? process.platform
  const now = deps.now ?? Date.now
  const scan = deps.scan ?? scanServers
  /** @type {{ key: string, at: number, result: Promise<ScannedServer[]> } | null} */
  let last = null

  /**
   * @param {{ projectPath: string | null, excludePorts?: number[] }} input
   * @returns {Promise<RunningDevServer[]>}
   */
  async function list(input) {
    const excludePorts = [...new Set(input.excludePorts ?? [])].sort()
    const key = excludePorts.join(",")
    if (!last || last.key !== key || now() - last.at > SCAN_TTL_MS) {
      const result = scan({ platform, excludePorts: new Set(excludePorts) })
      last = { key, at: now(), result }
      // A failed scan is not kept; the next call tries again.
      result.catch(() => {
        if (last?.result === result) last = null
      })
    }
    const servers = await last.result
    return servers
      .map((server) => ({
        url: server.url,
        port: server.port,
        title: server.title,
        processName: server.processName,
        inProject: input.projectPath
          ? belongsToProject(server, input.projectPath, platform)
          : false,
      }))
      .sort(
        (a, b) => Number(b.inProject) - Number(a.inProject) || a.port - b.port
      )
  }

  return { list }
}

module.exports = {
  createDevServerScanner,
  belongsToProject,
  parseNetstat,
  parseLsof,
  parseSs,
  scanServers,
}
