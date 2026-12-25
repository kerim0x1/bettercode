import { spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { StringDecoder } from "node:string_decoder"
import { createServerConfig } from "../config"
import { sanitizedChildEnvironment } from "../security/childEnvironment"
import {
  buildWindowsCmdArgs,
  resolveComSpec,
} from "../security/windowsCommandLine"
import { runWindowsTaskkillDetailed } from "../services/process-termination"
import {
  cliVersionAtLeast,
  compareCliVersions,
  normalizeCliVersion,
} from "./versions"
export interface CliStatus {
  installed: boolean
  version: string | null
  binaryPath: string
  authenticated: boolean
  authType: string | null
}

interface AsyncDetectOptions {
  refresh?: boolean
  isAuthenticated?: () => boolean | Promise<boolean>
  authType?: string
}

interface CachedBinary {
  installed: boolean
  version: string | null
  binaryPath: string
  ts: number
}

const CACHE_TTL_MS = 5 * 60 * 1000
export const CLI_DETECTION_CACHE_MAX_ENTRIES = 128
const CLI_VERSION_CACHE_MAX_ENTRIES = 256
const cache = new Map<string, CachedBinary>()
const asyncCache = new Map<string, Promise<CachedBinary>>()
const asyncVersionCache = new Map<string, VersionCacheEntry>()

const VERSION_RE = /(\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?)/i
const HOME = os.homedir()
const IS_WIN = process.platform === "win32"
const SAFE_BARE_BINARY_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/

function setBoundedMapEntry<K, V>(
  target: Map<K, V>,
  key: K,
  value: V,
  maxEntries: number
): void {
  target.delete(key)
  target.set(key, value)
  while (target.size > maxEntries) {
    const oldest = target.keys().next().value as K | undefined
    if (oldest === undefined) break
    target.delete(oldest)
  }
}

function getFreshCachedBinary(key: string): CachedBinary | null {
  const hit = cache.get(key)
  if (!hit) return null
  if (Date.now() - hit.ts >= CACHE_TTL_MS) {
    cache.delete(key)
    return null
  }
  setBoundedMapEntry(cache, key, hit, CLI_DETECTION_CACHE_MAX_ENTRIES)
  return hit
}

function getAsyncInFlight(key: string): Promise<CachedBinary> | null {
  const hit = asyncCache.get(key)
  if (!hit) return null
  setBoundedMapEntry(asyncCache, key, hit, CLI_DETECTION_CACHE_MAX_ENTRIES)
  return hit
}

async function fnmCandidatePathsAsync(bin: string): Promise<string[]> {
  if (IS_WIN) return []
  const roots = [
    process.env.FNM_DIR,
    process.platform === "darwin"
      ? path.join(HOME, "Library", "Application Support", "fnm")
      : null,
    path.join(HOME, ".local", "share", "fnm"),
  ].filter((candidate): candidate is string => Boolean(candidate))
  const out: string[] = []
  const seen = new Set<string>()
  for (const root of roots) {
    if (seen.has(root)) continue
    seen.add(root)
    const versionsDir = path.join(root, "node-versions")
    let versions: string[] = []
    try {
      versions = await fs.promises.readdir(versionsDir)
    } catch {
      continue
    }
    for (const version of versions) {
      const install = path.join(versionsDir, version, "installation")
      out.push(path.join(install, "bin", bin))
      if (bin === "codex") {
        out.push(
          path.join(
            install,
            "lib",
            "node_modules",
            "@openai",
            "codex",
            "bin",
            "codex.js"
          )
        )
      }
      if (bin === "claude") {
        out.push(
          path.join(
            install,
            "lib",
            "node_modules",
            "@anthropic-ai",
            "claude-code",
            "cli.js"
          )
        )
      }
    }
  }
  return out
}

function windowsKnownPathsFor(bin: string): string[] {
  const userProfile = process.env.USERPROFILE || HOME
  const localAppData =
    process.env.LOCALAPPDATA || path.join(userProfile, "AppData", "Local")
  const appData =
    process.env.APPDATA || path.join(userProfile, "AppData", "Roaming")
  return [
    path.join(userProfile, ".local", "bin", `${bin}.exe`),
    path.join(localAppData, "Programs", "Anthropic", "claude", `${bin}.exe`),
    path.join(localAppData, "Programs", bin, `${bin}.exe`),
    path.join(appData, "npm", `${bin}.cmd`),
    path.join(appData, "npm", `${bin}.exe`),
    path.join(userProfile, ".bun", "bin", `${bin}.exe`),
    path.join(localAppData, "pnpm", `${bin}.exe`),
    path.join(userProfile, ".volta", "bin", `${bin}.exe`),
  ]
}

async function knownPathsForAsync(bin: string): Promise<string[]> {
  if (IS_WIN) return windowsKnownPathsFor(bin)
  const fnmPaths = await fnmCandidatePathsAsync(bin)
  if (process.platform === "linux") {
    return [
      `/usr/local/bin/${bin}`,
      `/usr/bin/${bin}`,
      `/snap/bin/${bin}`,
      path.join(HOME, ".claude", "local", bin),
      path.join(HOME, ".bun", "bin", bin),
      path.join(HOME, ".local", "bin", bin),
      path.join(HOME, ".npm-global", "bin", bin),
      path.join(HOME, ".local", "share", "pnpm", bin),
      path.join(HOME, ".volta", "bin", bin),
      ...fnmPaths,
    ]
  }
  return [
    ...(bin === "codex"
      ? [
          path.join(
            "/Applications",
            "Codex.app",
            "Contents",
            "Resources",
            "codex"
          ),
        ]
      : []),
    `/opt/homebrew/bin/${bin}`,
    `/usr/local/bin/${bin}`,
    `/opt/local/bin/${bin}`,
    path.join(HOME, ".claude", "local", bin),
    path.join(HOME, ".bun", "bin", bin),
    path.join(HOME, ".local", "bin", bin),
    path.join(HOME, ".npm-global", "bin", bin),
    path.join(HOME, "Library", "pnpm", bin),
    path.join(HOME, ".volta", "bin", bin),
    ...fnmPaths,
  ]
}

async function isExecutableAsync(candidate: string): Promise<boolean> {
  try {
    await fs.promises.access(
      candidate,
      IS_WIN ? fs.constants.F_OK : fs.constants.X_OK
    )
    return true
  } catch {
    return false
  }
}

function isSafeBareBinaryName(value: string): boolean {
  return SAFE_BARE_BINARY_RE.test(value)
}

async function uniqueExecutablePathsAsync(
  values: Array<string | null | undefined>
): Promise<string[]> {
  const nonEmpty = values.filter((v): v is string => Boolean(v))
  if (nonEmpty.length === 0) return []
  const resolved = await Promise.all(
    nonEmpty.map(async (value) =>
      (await isExecutableAsync(value))
        ? await canonicalExecutablePathAsync(value)
        : null
    )
  )
  const out: string[] = []
  const seen = new Set<string>()
  for (const executablePath of resolved) {
    if (!executablePath || seen.has(executablePath)) continue
    seen.add(executablePath)
    out.push(executablePath)
  }
  return out
}

/**
 * volta, mise and snap link every tool to one program, which picks the tool by
 * the name it was started with.
 */
function isSharedShim(realPath: string): boolean {
  return /^(?:volta-shim|mise|snap)$/.test(path.basename(realPath))
}

async function canonicalExecutablePathAsync(value: string): Promise<string> {
  try {
    const realPath = await fs.promises.realpath(value)
    if (isSharedShim(realPath)) return value
    return (await isExecutableAsync(realPath)) ? realPath : value
  } catch {
    return value
  }
}

/**
 * Persistent `--version` cache. Spawning a Node-based CLI shim on Windows
 * costs 1-3s per binary, and /cli/status probes claude + every codex
 * candidate synchronously — on a cold in-memory cache (i.e. every app
 * start) that serialized into a 5-10s stall that users saw as "Import
 * from CLI takes forever". A binary's version can only change when the
 * file itself changes, so we key on (mtime, size) and skip the spawn
 * entirely when they match. Failed reads are NOT persisted — a null can
 * be a transient 3s-timeout on a cold Node start and must not stick.
 */
interface VersionCacheEntry {
  version: string
  mtimeMs: number
  size: number
}

let resolvedVersionCacheFile: string | null = null
function getVersionCacheFile(): string {
  if (!resolvedVersionCacheFile) {
    resolvedVersionCacheFile = path.join(
      createServerConfig().dataDir,
      "cli-version-cache.json"
    )
  }
  return resolvedVersionCacheFile
}
let versionCacheState: Record<string, VersionCacheEntry> | null = null
let versionCacheLoad: Promise<Record<string, VersionCacheEntry>> | null = null
// Writes are serialized so two concurrent probes cannot interleave partial
// files; the detector itself is async and must not block the event loop on
// the cache file (it sits on the /cli/status request path).
let versionCacheWrite: Promise<void> = Promise.resolve()

function loadVersionCache(): Promise<Record<string, VersionCacheEntry>> {
  if (versionCacheState) return Promise.resolve(versionCacheState)
  if (versionCacheLoad) return versionCacheLoad
  versionCacheLoad = fs.promises
    .readFile(getVersionCacheFile(), "utf8")
    .then((raw) => {
      const parsed: unknown = JSON.parse(raw)
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, VersionCacheEntry>)
        : {}
    })
    .catch(() => ({}) as Record<string, VersionCacheEntry>)
    .then((state) => {
      versionCacheState = state
      versionCacheLoad = null
      return state
    })
  return versionCacheLoad
}

function saveVersionCache(): Promise<void> {
  const state = versionCacheState
  if (!state) return Promise.resolve()
  const cacheFile = getVersionCacheFile()
  versionCacheWrite = versionCacheWrite
    .then(async () => {
      // Prune entries whose binary is gone (uninstalls, temp dirs from tests)
      // so the file doesn't accumulate dead paths.
      await Promise.all(
        Object.keys(state).map(async (key) => {
          try {
            await fs.promises.access(key)
          } catch {
            delete state[key]
          }
        })
      )
      await fs.promises.mkdir(path.dirname(cacheFile), {
        recursive: true,
      })
      await fs.promises.writeFile(cacheFile, JSON.stringify(state))
    })
    .catch(() => {
      /* best-effort cache */
    })
  return versionCacheWrite
}

const CREDENTIAL_PROBE_CACHE_TTL_MS = 15_000
const credentialProbeCache = new Map<
  string,
  { readonly value: boolean; readonly ts: number }
>()
const credentialProbeInFlight = new Map<string, Promise<boolean>>()

async function cachedCredentialStoreProbe(
  key: string,
  probe: () => Promise<boolean>
): Promise<boolean> {
  const cached = credentialProbeCache.get(key)
  if (cached && Date.now() - cached.ts < CREDENTIAL_PROBE_CACHE_TTL_MS) {
    return cached.value
  }
  const inFlight = credentialProbeInFlight.get(key)
  if (inFlight) return inFlight
  const promise = probe()
    .then((value) => {
      credentialProbeCache.set(key, { value, ts: Date.now() })
      return value
    })
    .finally(() => {
      if (credentialProbeInFlight.get(key) === promise) {
        credentialProbeInFlight.delete(key)
      }
    })
  credentialProbeInFlight.set(key, promise)
  return promise
}

export async function isClaudeCliAuthenticatedAsync(): Promise<boolean> {
  if (
    process.env.ANTHROPIC_API_KEY?.trim() ||
    process.env.CLAUDE_CODE_OAUTH_TOKEN?.trim()
  ) {
    return true
  }
  const claudeDir =
    process.env.CLAUDE_CONFIG_DIR?.trim() || path.join(HOME, ".claude")
  const credentialFiles = await Promise.all(
    ["credentials.json", "auth.json", ".credentials.json"].map((name) =>
      fs.promises
        .access(path.join(claudeDir, name))
        .then(() => true)
        .catch(() => false)
    )
  )
  if (credentialFiles.some(Boolean)) return true

  if (process.platform === "darwin") {
    return cachedCredentialStoreProbe("claude:darwin", async () => {
      const probe = await runProbe(
        "security",
        ["find-generic-password", "-s", "Claude Code-credentials", "-w"],
        2_000
      )
      return probe.status === 0 && probe.stdout.trim().length > 0
    })
  }
  if (process.platform === "linux") {
    return cachedCredentialStoreProbe("claude:linux", async () => {
      const probe = await runProbe(
        "secret-tool",
        ["lookup", "service", "Claude Code-credentials"],
        2_000
      )
      return probe.status === 0 && probe.stdout.trim().length > 0
    })
  }
  if (process.platform === "win32") {
    return cachedCredentialStoreProbe("claude:win32", async () => {
      const probe = await runProbe("cmdkey", ["/list"], 2_000)
      return probe.status === 0 && /Claude Code-credentials/i.test(probe.stdout)
    })
  }
  return false
}

export async function isCodexCliAuthenticatedAsync(): Promise<boolean> {
  const codexDir = process.env.CODEX_HOME?.trim() || path.join(HOME, ".codex")
  try {
    await fs.promises.access(path.join(codexDir, "auth.json"))
    return true
  } catch {
    // On macOS Codex may keep the credential exclusively in Keychain.
  }
  if (process.platform !== "darwin") return false
  return cachedCredentialStoreProbe("codex:darwin", async () => {
    // Without -w: Codex owns this entry, and reading its secret would make
    // macOS ask the user for permission.
    const probe = await runProbe(
      "security",
      ["find-generic-password", "-s", "Codex Auth"],
      2_000
    )
    return probe.status === 0
  })
}

/** Version order of two candidates; one without a readable version is lowest. */
function compareCandidateVersions(a: string | null, b: string | null): number {
  const order = compareCliVersions(a, b)
  if (order !== null) return order
  return (
    Number(normalizeCliVersion(a) !== null) -
    Number(normalizeCliVersion(b) !== null)
  )
}

/** Oldest Codex CLI whose `app-server` the binary picker accepts. */
const CODEX_APP_SERVER_CANDIDATE_MIN_VERSION = "0.130.0"

function supportsCodexAppServer(version: string | null): boolean {
  return cliVersionAtLeast(version, CODEX_APP_SERVER_CANDIDATE_MIN_VERSION, {
    prereleaseMeetsRelease: true,
  })
}

export async function detectCliAsync(
  bin: string,
  opts: AsyncDetectOptions = {}
): Promise<CliStatus> {
  const cached = await resolveCachedBinaryAsync(bin, opts.refresh ?? false)
  if (!cached.installed) {
    return {
      installed: false,
      version: null,
      binaryPath: "",
      authenticated: false,
      authType: null,
    }
  }
  // Auth state is recomputed on every call — cheaper than the binary probe
  // and more volatile (user can `claude logout` without uninstalling).
  const authenticated = opts.isAuthenticated
    ? Boolean(await opts.isAuthenticated())
    : false
  return {
    installed: true,
    version: cached.version,
    binaryPath: cached.binaryPath,
    authenticated,
    authType: authenticated ? (opts.authType ?? "cli") : null,
  }
}

export async function detectCodexCliAsync(
  preferredBinaryPath?: string | null,
  opts: AsyncDetectOptions = {}
): Promise<CliStatus> {
  const cached = await resolveCachedCodexBinaryAsync(
    preferredBinaryPath,
    opts.refresh ?? false
  )
  if (!cached.installed) {
    return {
      installed: false,
      version: null,
      binaryPath: "",
      authenticated: false,
      authType: null,
    }
  }
  const authenticated = opts.isAuthenticated
    ? Boolean(await opts.isAuthenticated())
    : false
  return {
    installed: true,
    version: cached.version,
    binaryPath: cached.binaryPath,
    authenticated,
    authType: authenticated ? (opts.authType ?? "cli") : null,
  }
}

async function resolveCachedBinaryAsync(
  bin: string,
  refresh: boolean
): Promise<CachedBinary> {
  const pathLike =
    path.isAbsolute(bin) || bin.includes("/") || bin.includes("\\")
  if (!pathLike && !isSafeBareBinaryName(bin)) {
    return {
      installed: false,
      version: null,
      binaryPath: "",
      ts: Date.now(),
    }
  }
  if (!refresh) {
    const hit = getFreshCachedBinary(bin)
    if (hit) return hit
    const inFlight = getAsyncInFlight(bin)
    if (inFlight) return inFlight
  }
  const promise = (async () => {
    const binaryPath = pathLike
      ? await resolveConfiguredBinaryCandidateAsync(bin)
      : await resolveBinaryAsync(bin)
    const entry: CachedBinary = binaryPath
      ? {
          installed: true,
          version: await readVersionCachedAsync(binaryPath),
          binaryPath,
          ts: Date.now(),
        }
      : {
          installed: false,
          version: null,
          binaryPath: "",
          ts: Date.now(),
        }
    setBoundedMapEntry(cache, bin, entry, CLI_DETECTION_CACHE_MAX_ENTRIES)
    return entry
  })()
  setBoundedMapEntry(asyncCache, bin, promise, CLI_DETECTION_CACHE_MAX_ENTRIES)
  try {
    return await promise
  } finally {
    if (asyncCache.get(bin) === promise) asyncCache.delete(bin)
  }
}

async function resolveCachedCodexBinaryAsync(
  preferredBinaryPath: string | null | undefined,
  refresh: boolean
): Promise<CachedBinary> {
  const preferred = preferredBinaryPath?.trim() || null
  const cacheKey = `codex-app-server:${preferred ?? ""}`
  if (!refresh) {
    const hit = getFreshCachedBinary(cacheKey)
    if (hit) return hit
    const inFlight = getAsyncInFlight(cacheKey)
    if (inFlight) return inFlight
  }
  const promise = (async () => {
    const preferredCandidate = preferred
      ? await resolveConfiguredBinaryCandidateAsync(preferred)
      : null
    const candidates = await uniqueExecutablePathsAsync([
      preferredCandidate,
      ...(await resolveBinaryCandidatesAsync("codex")),
    ])
    const probed = await mapWithConcurrency(
      candidates,
      4,
      async (binaryPath) => {
        const version = await readVersionCachedAsync(binaryPath)
        return {
          binaryPath,
          version,
          supportsAppServer: supportsCodexAppServer(version),
        }
      }
    )
    const preferredProbe = preferredCandidate
      ? probed.find((candidate) => candidate.binaryPath === preferredCandidate)
      : null
    const preferredIsSpecific =
      Boolean(preferred) && preferred !== "codex" && preferred !== "codex-cli"
    const selected =
      preferredIsSpecific && preferredProbe?.supportsAppServer
        ? preferredProbe
        : (probed
            .filter((candidate) => candidate.supportsAppServer)
            .sort((a, b) =>
              compareCandidateVersions(b.version, a.version)
            )[0] ??
          preferredProbe ??
          probed[0])
    const entry: CachedBinary = selected
      ? {
          installed: true,
          version: selected.version,
          binaryPath: selected.binaryPath,
          ts: Date.now(),
        }
      : {
          installed: false,
          version: null,
          binaryPath: "",
          ts: Date.now(),
        }
    setBoundedMapEntry(cache, cacheKey, entry, CLI_DETECTION_CACHE_MAX_ENTRIES)
    return entry
  })()
  setBoundedMapEntry(
    asyncCache,
    cacheKey,
    promise,
    CLI_DETECTION_CACHE_MAX_ENTRIES
  )
  try {
    return await promise
  } finally {
    if (asyncCache.get(cacheKey) === promise) asyncCache.delete(cacheKey)
  }
}

async function resolveConfiguredBinaryCandidateAsync(
  binaryPath: string
): Promise<string | null> {
  const trimmed = binaryPath.trim()
  if (!trimmed) return null
  if (
    path.isAbsolute(trimmed) ||
    trimmed.includes("/") ||
    trimmed.includes("\\")
  ) {
    try {
      await fs.promises.access(
        trimmed,
        IS_WIN ? fs.constants.F_OK : fs.constants.X_OK
      )
      return await canonicalExecutablePathAsync(trimmed)
    } catch {
      return null
    }
  }
  return resolveBinaryAsync(trimmed)
}

async function resolveBinaryAsync(bin: string): Promise<string | null> {
  if (!isSafeBareBinaryName(bin)) return null
  const [pathLookup, knownPath] = await Promise.all([
    tryPathLookupAsync(bin),
    tryKnownPathsAsync(bin),
  ])
  if (pathLookup ?? knownPath) return pathLookup ?? knownPath
  // Only spawn an interactive login shell when PATH and known install paths
  // missed and the desktop shell hasn't already imported the login PATH.
  if (IS_WIN || process.env.BETTERC0DE_LOGIN_SHELL_PATH) return null
  return await tryLoginShellAsync(bin)
}

async function resolveBinaryCandidatesAsync(bin: string): Promise<string[]> {
  if (!isSafeBareBinaryName(bin)) return []
  const [pathLookup, knownPaths] = await Promise.all([
    tryPathLookupAsync(bin),
    knownPathsForAsync(bin),
  ])
  const loginShell =
    !IS_WIN && !process.env.BETTERC0DE_LOGIN_SHELL_PATH && !pathLookup
      ? await tryLoginShellAsync(bin)
      : null
  return await uniqueExecutablePathsAsync([
    pathLookup,
    loginShell,
    ...knownPaths,
  ])
}

async function tryKnownPathsAsync(bin: string): Promise<string | null> {
  if (!isSafeBareBinaryName(bin)) return null
  const candidates = await knownPathsForAsync(bin)
  if (candidates.length === 0) return null
  const checks = await Promise.all(candidates.map(isExecutableAsync))
  const firstIdx = checks.indexOf(true)
  if (firstIdx === -1) return null
  return await canonicalExecutablePathAsync(candidates[firstIdx]!)
}

function pathLookupCandidates(bin: string): string[] {
  const pathValue = process.env.PATH ?? process.env.Path ?? ""
  if (!pathValue) return []
  const seenDirs = new Set<string>()
  const dirs: string[] = []
  for (const raw of pathValue.split(path.delimiter)) {
    const entry = raw
      .trim()
      .replace(/^"(.*)"$/, "$1")
      .trim()
    if (!entry || !path.isAbsolute(entry)) continue
    const key = IS_WIN ? entry.toLowerCase() : entry
    if (seenDirs.has(key)) continue
    seenDirs.add(key)
    dirs.push(entry)
    if (dirs.length >= 512) break
  }
  if (dirs.length === 0) return []
  let fileNames: string[]
  if (IS_WIN) {
    const rawExt = (
      process.env.PATHEXT ??
      process.env.PathExt ??
      ".COM;.EXE;.BAT;.CMD"
    )
      .split(";")
      .map((ext) => ext.trim().toLowerCase())
      .filter((ext) => /^\.[a-z0-9]+$/.test(ext))
    const hasExt = Boolean(path.extname(bin))
    const uniqueNames = new Set<string>()
    if (hasExt) {
      uniqueNames.add(bin)
    } else {
      for (const ext of rawExt) uniqueNames.add(`${bin}${ext}`)
      // Match Windows `where` behavior for extensionless symlinks on PATH.
      uniqueNames.add(bin)
    }
    fileNames = [...uniqueNames]
  } else {
    fileNames = [bin]
  }
  const candidates: string[] = []
  for (const dir of dirs) {
    for (const fileName of fileNames) {
      candidates.push(path.join(dir, fileName))
    }
  }
  return candidates
}

async function isRegularExecutableAsync(candidate: string): Promise<boolean> {
  try {
    const stat = await fs.promises.stat(candidate)
    if (!stat.isFile()) return false
    if (!IS_WIN) await fs.promises.access(candidate, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

async function tryPathLookupAsync(bin: string): Promise<string | null> {
  if (!isSafeBareBinaryName(bin)) return null
  const candidates = pathLookupCandidates(bin)
  if (candidates.length === 0) return null
  const checks = await Promise.all(candidates.map(isRegularExecutableAsync))
  const firstIdx = checks.indexOf(true)
  if (firstIdx === -1) return null
  return await canonicalExecutablePathAsync(candidates[firstIdx]!)
}

async function tryLoginShellAsync(bin: string): Promise<string | null> {
  if (IS_WIN || !isSafeBareBinaryName(bin)) return null
  const shell = process.env.SHELL || "/bin/bash"
  const result = await runProbe(
    shell,
    ["-ilc", 'command -v -- "$1"', "betterc0de-cli-detect", bin],
    2_000
  )
  if (result.status !== 0) return null
  const candidates = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("/"))
  const candidate = candidates.at(-1)
  if (!candidate || !(await isExecutableAsync(candidate))) return null
  return await canonicalExecutablePathAsync(candidate)
}

async function readVersionCachedAsync(
  binaryPath: string
): Promise<string | null> {
  let stat: fs.Stats
  try {
    stat = await fs.promises.stat(binaryPath)
    // Its file stays the same when the tool behind it is updated.
    if (isSharedShim(await fs.promises.realpath(binaryPath))) {
      return readVersionAsync(binaryPath)
    }
  } catch {
    return readVersionAsync(binaryPath)
  }
  const hit = asyncVersionCache.get(binaryPath)
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) {
    setBoundedMapEntry(
      asyncVersionCache,
      binaryPath,
      hit,
      CLI_VERSION_CACHE_MAX_ENTRIES
    )
    return hit.version
  }
  // Fall back to the persistent on-disk cache. Without this the in-memory cache
  // is cold on every app start, so `/cli/status` re-spawns `--version` for
  // claude + every codex candidate (1-3s each on Windows) — the "Import from
  // CLI takes forever" stall. Validated by (mtime, size) like the sync path.
  const disk = await loadVersionCache()
  const diskHit = disk[binaryPath]
  if (
    diskHit &&
    diskHit.mtimeMs === stat.mtimeMs &&
    diskHit.size === stat.size
  ) {
    setBoundedMapEntry(
      asyncVersionCache,
      binaryPath,
      diskHit,
      CLI_VERSION_CACHE_MAX_ENTRIES
    )
    return diskHit.version
  }
  const version = await readVersionAsync(binaryPath)
  if (version) {
    const entry = { version, mtimeMs: stat.mtimeMs, size: stat.size }
    setBoundedMapEntry(
      asyncVersionCache,
      binaryPath,
      entry,
      CLI_VERSION_CACHE_MAX_ENTRIES
    )
    // Persist so the next app start reads the version instead of re-spawning.
    disk[binaryPath] = entry
    void saveVersionCache()
  }
  return version
}

async function readVersionAsync(binaryPath: string): Promise<string | null> {
  const directExe =
    IS_WIN && path.isAbsolute(binaryPath) && /\.exe$/i.test(binaryPath)
  const viaCmd = IS_WIN && !directExe
  const command = viaCmd ? resolveComSpec() : binaryPath
  const args = viaCmd
    ? buildWindowsCmdArgs(binaryPath, ["--version"])
    : ["--version"]
  const result = await runProbe(command, args, 3_000, viaCmd)
  const match = `${result.stdout}\n${result.stderr}`.match(VERSION_RE)
  return match?.[1] ?? null
}

function runProbe(
  command: string,
  args: readonly string[],
  timeoutMs: number,
  windowsVerbatimArguments = false
): Promise<{
  readonly status: number | null
  readonly stdout: string
  readonly stderr: string
}> {
  return new Promise((resolve) => {
    let child: ChildProcess
    try {
      // Probes run `where`, login shells and credential-store CLIs; none of
      // them may inherit the backend's provider API keys.
      child = spawn(command, [...args], {
        env: sanitizedChildEnvironment(),
        shell: false,
        windowsHide: true,
        windowsVerbatimArguments,
        detached: !IS_WIN,
        stdio: ["ignore", "pipe", "pipe"],
      })
    } catch {
      resolve({ status: null, stdout: "", stderr: "" })
      return
    }
    let stdout = ""
    let stderr = ""
    // A multi-byte character split across two chunks must not turn into
    // replacement characters (Windows CLIs print localized text).
    const stdoutDecoder = new StringDecoder("utf8")
    const stderrDecoder = new StringDecoder("utf8")
    let settled = false
    let terminating = false
    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const cleanup = () => {
      if (timer) clearTimeout(timer)
      child.stdout?.removeListener("data", onStdout)
      child.stderr?.removeListener("data", onStderr)
      child.removeListener("error", onError)
      child.removeListener("close", onClose)
    }
    const append = (current: string, text: string) =>
      (current + text).slice(0, 64 * 1024)
    const decode = (decoder: StringDecoder, chunk: unknown): string =>
      Buffer.isBuffer(chunk) ? decoder.write(chunk) : String(chunk)
    const finish = (status: number | null) => {
      if (settled) return
      settled = true
      cleanup()
      stdout = append(stdout, stdoutDecoder.end())
      stderr = append(stderr, stderrDecoder.end())
      resolve({ status, stdout, stderr })
    }
    const onStdout = (chunk: unknown) => {
      stdout = append(stdout, decode(stdoutDecoder, chunk))
    }
    const onStderr = (chunk: unknown) => {
      stderr = append(stderr, decode(stderrDecoder, chunk))
    }
    const terminateAndFinish = () => {
      if (settled || terminating) return
      terminating = true
      void terminateProbeProcessTree(child).finally(() => finish(null))
    }
    const onError = () => terminateAndFinish()
    const onClose = (status: number | null) => {
      if (terminating) return
      finish(timedOut ? null : status)
    }
    child.stdout?.on("data", onStdout)
    child.stderr?.on("data", onStderr)
    child.once("error", onError)
    child.once("close", onClose)
    timer = setTimeout(() => {
      timedOut = true
      terminateAndFinish()
    }, timeoutMs)
    timer.unref?.()
  })
}

async function terminateProbeProcessTree(
  child: ChildProcess
): Promise<boolean> {
  if (hasChildExited(child)) return true
  // Windows has no graceful request for a console process without a window.
  if (!IS_WIN) {
    await signalProbeProcessTree(child, "SIGTERM")
    if (await waitForProbeChildExit(child, 250)) return true
  }
  await signalProbeProcessTree(child, "SIGKILL")
  return await waitForProbeChildExit(child, 2_000)
}

async function signalProbeProcessTree(
  child: ChildProcess,
  signal: NodeJS.Signals
): Promise<void> {
  if (hasChildExited(child)) return
  if (IS_WIN && child.pid) {
    const result = await runWindowsTaskkillDetailed(child.pid, true, {
      timeoutMs: 2_000,
    })
    if (result.status === "closed" && result.code === 0) return
    if (hasChildExited(child)) return
  } else if (child.pid) {
    try {
      process.kill(-child.pid, signal)
      return
    } catch {
      // Fall through to the direct child handle.
    }
  }
  try {
    child.kill(signal)
  } catch {
    // The process may have exited between the state check and signal.
  }
}

function waitForProbeChildExit(
  child: ChildProcess,
  timeoutMs: number
): Promise<boolean> {
  if (hasChildExited(child)) return Promise.resolve(true)
  return new Promise((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = (exited: boolean) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      child.removeListener("exit", onExit)
      child.removeListener("close", onExit)
      resolve(exited)
    }
    const onExit = () => finish(true)
    child.once("exit", onExit)
    child.once("close", onExit)
    timer = setTimeout(() => finish(hasChildExited(child)), timeoutMs)
    timer.unref?.()
  })
}

function hasChildExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

async function mapWithConcurrency<T, R>(
  values: readonly T[],
  concurrency: number,
  mapper: (value: T) => Promise<R>
): Promise<R[]> {
  const output = new Array<R>(values.length)
  let nextIndex = 0
  const worker = async () => {
    while (true) {
      const index = nextIndex
      nextIndex += 1
      if (index >= values.length) return
      output[index] = await mapper(values[index]!)
    }
  }
  await Promise.all(
    Array.from(
      { length: Math.min(Math.max(1, concurrency), values.length) },
      worker
    )
  )
  return output
}

export function __cliDetectionCacheStateForTests(): {
  readonly detectionEntries: number
  readonly inFlightEntries: number
  readonly asyncVersionEntries: number
} {
  return {
    detectionEntries: cache.size,
    inFlightEntries: asyncCache.size,
    asyncVersionEntries: asyncVersionCache.size,
  }
}

export function __resetCliDetectionCachesForTests(): void {
  cache.clear()
  asyncCache.clear()
  asyncVersionCache.clear()
  credentialProbeCache.clear()
  credentialProbeInFlight.clear()
}

/** Awaits any in-flight persistent cache write. */
export function __flushCliVersionCacheForTests(): Promise<void> {
  return versionCacheWrite
}
