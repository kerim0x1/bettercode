/**
 * Repository status with a short-lived cache, porcelain v2 parsing and
 * branch listing.
 */

import { type GitStatus } from "@betterc0de/schema"
import fs from "node:fs"
import path from "node:path"
import { gitRun } from "./process"

const STATUS_CACHE_TTL_MS = 1_000
const IS_REPO_TRUE_CACHE_TTL_MS = 15_000
const IS_REPO_FALSE_CACHE_TTL_MS = 1_000
const BRANCHES_CACHE_TTL_MS = 5_000
const REALPATH_CACHE_TTL_MS = 5_000

const STATUS_CACHE_CAPACITY = 2_048

const READ_ONLY_GIT_OPTS = { env: { GIT_OPTIONAL_LOCKS: "0" } } as const
const HEX_SHA_PATTERN = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i

// The wire shape lives in @betterc0de/schema (GitStatus) so the renderer's
// git panel and this service cannot drift apart silently.
type GitStatusResult = GitStatus

export interface GitBranchesResult {
  branches: string[]
  current: string
}

export interface LocatedGitWorktree {
  readonly worktreeRoot: string
  readonly gitDir: string
  readonly commonDir: string
}

const statusCache = new Map<
  string,
  {
    checkedAt: number | null
    headIdentity: string | null
    promise: Promise<GitStatusResult>
  }
>()

const isRepoCache = new Map<
  string,
  {
    checkedAt: number
    ttlMs: number
    promise: Promise<{ is_repo: boolean }>
  }
>()

const branchesCache = new Map<
  string,
  {
    checkedAt: number | null
    headIdentity: string | null
    promise: Promise<GitBranchesResult>
  }
>()

const realpathCache = new Map<
  string,
  {
    checkedAt: number
    realPath: string
    cacheKey: string
  }
>()

function normalizeCachePath(target: string): string {
  return process.platform === "win32" ? target.toLowerCase() : target
}

async function resolveCanonicalLocation(
  cwd: string
): Promise<{ realPath: string; cacheKey: string }> {
  const resolved = path.resolve(cwd)
  const rawKey = normalizeCachePath(resolved)
  const now = Date.now()
  const cached = realpathCache.get(rawKey)
  if (cached && now - cached.checkedAt < REALPATH_CACHE_TTL_MS) {
    return { realPath: cached.realPath, cacheKey: cached.cacheKey }
  }
  let realPath = resolved
  try {
    realPath = await fs.promises.realpath(resolved)
  } catch {
    realPath = resolved
  }
  const cacheKey = normalizeCachePath(realPath)
  realpathCache.set(rawKey, { checkedAt: now, realPath, cacheKey })
  trimStatusCache()
  return { realPath, cacheKey }
}

async function statusCacheKey(cwd: string): Promise<string> {
  return (await resolveCanonicalLocation(cwd)).cacheKey
}

function hasCustomGitLocationEnv(): boolean {
  return Boolean(
    process.env.GIT_DIR ||
    process.env.GIT_WORK_TREE ||
    process.env.GIT_CEILING_DIRECTORIES
  )
}

async function isValidGitDir(dir: string): Promise<boolean> {
  const headStat = await fs.promises
    .stat(path.join(dir, "HEAD"))
    .catch(() => null)
  if (!headStat?.isFile()) return false
  const objectsStat = await fs.promises
    .stat(path.join(dir, "objects"))
    .catch(() => null)
  if (objectsStat?.isDirectory()) return true
  const commonDirStat = await fs.promises
    .stat(path.join(dir, "commondir"))
    .catch(() => null)
  return Boolean(commonDirStat?.isFile())
}

async function resolveCommonDir(gitDir: string): Promise<string> {
  const commonDirPointer = await fs.promises
    .readFile(path.join(gitDir, "commondir"), "utf8")
    .catch(() => null)
  const trimmed = commonDirPointer?.trim()
  return trimmed ? path.resolve(gitDir, trimmed) : gitDir
}

/**
 * Pure Node.js Git worktree discovery. Resolves regular repositories,
 * subdirectories, linked worktrees, and submodules without spawning `git`,
 * while returning `null` for non-repositories, bare repositories, and paths
 * inside a `.git` metadata directory.
 */
export async function locateGitWorktreeDir(
  cwd: string
): Promise<LocatedGitWorktree | null> {
  const { realPath } = await resolveCanonicalLocation(cwd)
  const cwdStat = await fs.promises.stat(realPath).catch(() => null)
  if (!cwdStat?.isDirectory()) return null

  let directory = realPath
  for (let depth = 0; depth < 128; depth += 1) {
    const dotGit = path.join(directory, ".git")
    const dotGitStat = await fs.promises.stat(dotGit).catch(() => null)
    if (dotGitStat) {
      if (dotGitStat.isDirectory()) {
        if (await isValidGitDir(dotGit)) {
          return {
            worktreeRoot: directory,
            gitDir: dotGit,
            commonDir: await resolveCommonDir(dotGit),
          }
        }
      } else if (dotGitStat.isFile()) {
        const pointer = await fs.promises
          .readFile(dotGit, "utf8")
          .catch(() => "")
        const match = /^gitdir:\s*(.+?)\s*$/m.exec(pointer)
        if (!match?.[1]) return null
        const gitDir = path.resolve(directory, match[1])
        if (!(await isValidGitDir(gitDir))) return null
        return {
          worktreeRoot: directory,
          gitDir,
          commonDir: await resolveCommonDir(gitDir),
        }
      }
    } else if (await isValidGitDir(directory)) {
      // Inside `.git/` (or a bare repository): not inside a work tree.
      return null
    }

    const parent = path.dirname(directory)
    if (parent === directory) return null
    directory = parent
  }
  return null
}

async function fileIdentityFast(filePath: string): Promise<string | null> {
  try {
    const stat = await fs.promises.stat(filePath, { bigint: true })
    return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}`
  } catch {
    return null
  }
}

async function readHeadIdentity(cwd: string): Promise<string | null> {
  if (hasCustomGitLocationEnv()) return null
  const worktree = await locateGitWorktreeDir(cwd)
  if (!worktree) return null
  return await fileIdentityFast(path.join(worktree.gitDir, "HEAD"))
}

async function readCurrentBranchFromHead(cwd: string): Promise<string | null> {
  if (hasCustomGitLocationEnv()) return null
  const worktree = await locateGitWorktreeDir(cwd)
  if (!worktree) return null
  const headText = await fs.promises
    .readFile(path.join(worktree.gitDir, "HEAD"), "utf8")
    .catch(() => null)
  if (!headText) return null
  const trimmed = headText.trim()
  if (trimmed.startsWith("ref: refs/heads/")) {
    return trimmed.slice("ref: refs/heads/".length)
  }
  if (trimmed.startsWith("ref: ")) {
    return trimmed.slice("ref: ".length)
  }
  if (HEX_SHA_PATTERN.test(trimmed)) {
    return "HEAD"
  }
  return null
}

function trimMapCapacity<K, V>(map: Map<K, V>, capacity: number): void {
  while (map.size > capacity) {
    const first = map.keys().next().value
    if (first === undefined) break
    map.delete(first)
  }
}

function trimStatusCache(): void {
  trimMapCapacity(statusCache, STATUS_CACHE_CAPACITY)
  trimMapCapacity(isRepoCache, STATUS_CACHE_CAPACITY)
  trimMapCapacity(branchesCache, STATUS_CACHE_CAPACITY)
  trimMapCapacity(realpathCache, STATUS_CACHE_CAPACITY)
}

export async function invalidateStatusCache(
  cwd?: string | null
): Promise<void> {
  if (!cwd) {
    statusCache.clear()
    isRepoCache.clear()
    branchesCache.clear()
    realpathCache.clear()
    return
  }
  const rawKey = normalizeCachePath(path.resolve(cwd))
  const previousKey = realpathCache.get(rawKey)?.cacheKey
  realpathCache.delete(rawKey)
  if (previousKey) {
    statusCache.delete(previousKey)
    isRepoCache.delete(previousKey)
    branchesCache.delete(previousKey)
  }
  const key = await statusCacheKey(cwd)
  statusCache.delete(key)
  isRepoCache.delete(key)
  branchesCache.delete(key)
}

export async function invalidateStatusCaches(
  ...cwds: Array<string | null | undefined>
): Promise<void> {
  await Promise.all(
    Array.from(new Set(cwds.filter((cwd): cwd is string => Boolean(cwd)))).map(
      (cwd) => invalidateStatusCache(cwd)
    )
  )
}

async function readStatusUncached(cwd: string): Promise<GitStatusResult> {
  // Porcelain v2 with `-b` reports branch, upstream and ahead/behind in the
  // same output, so one git process replaces the three (status + rev-list +
  // rev-parse) this used to spawn per status poll.
  // `-z` because without it git C-quotes any path with a non-ASCII byte
  // (`"\303\274 \303\244.txt"`), a tab, or a quote — and this parser would
  // then hand the renderer the quoted form. NUL-terminated records carry
  // every path verbatim.
  try {
    const { stdout } = await gitRun(
      cwd,
      ["status", "--porcelain=v2", "-b", "-z", "--untracked-files=all"],
      READ_ONLY_GIT_OPTS
    )
    return parsePorcelainV2Status(stdout)
  } catch (error) {
    if (!(error as { outputExceeded?: unknown } | null)?.outputExceeded) {
      throw error
    }
    // Huge unignored directory trees (e.g. accidental parent `.git` or
    // unignored `node_modules`) can push `--untracked-files=all` past
    // GIT_OUTPUT_MAX_BYTES; collapse untracked directories instead of 500ing.
    const { stdout } = await gitRun(
      cwd,
      ["status", "--porcelain=v2", "-b", "-z", "--untracked-files=normal"],
      READ_ONLY_GIT_OPTS
    )
    return parsePorcelainV2Status(stdout)
  }
}

/**
 * Parse `git status --porcelain=v2 -b -z`. Exported for tests.
 *
 * Records are NUL-terminated. Header records: `# branch.head <name>`
 * (`(detached)` when not on a branch), `# branch.upstream <ref>` and
 * `# branch.ab +<ahead> -<behind>` (both only when an upstream is
 * configured). Entry records start with `1` (ordinary change), `2`
 * (rename/copy — the path ends the record and the ORIGINAL path follows as
 * a record of its own, where the non-`-z` form used a tab), `u` (unmerged),
 * `?` (untracked) or `!` (ignored). The XY column uses `.` for "unchanged"
 * where v1 used a space. Paths are never quoted in `-z` mode.
 */
export function parsePorcelainV2Status(stdout: string): GitStatusResult {
  let branch = ""
  let upstream: string | null = null
  let ahead = 0
  let behind = 0
  const staged: string[] = []
  const modified: string[] = []
  const untracked: string[] = []

  const classify = (xy: string, filePath: string) => {
    const x = xy[0]
    const y = xy[1]
    if (x && x !== "." && x !== "?") staged.push(filePath)
    if (y && y !== "." && y !== "?") modified.push(filePath)
  }

  const records = stdout.split("\0")
  for (let index = 0; index < records.length; index += 1) {
    const line = records[index]!
    if (!line) continue
    if (line.startsWith("# ")) {
      const [key, ...rest] = line.slice(2).split(" ")
      const value = rest.join(" ")
      if (key === "branch.head") {
        // Keep the v1 wording for detached HEAD; the renderer displays it.
        branch = value === "(detached)" ? "HEAD (no branch)" : value
      } else if (key === "branch.upstream") {
        upstream = value || null
      } else if (key === "branch.ab") {
        const match = /^\+(\d+) -(\d+)$/.exec(value)
        if (match) {
          ahead = Number.parseInt(match[1]!, 10) || 0
          behind = Number.parseInt(match[2]!, 10) || 0
        }
      }
      continue
    }
    const kind = line[0]
    if (kind === "?") {
      untracked.push(line.slice(2))
      continue
    }
    if (kind === "!") continue
    if (kind === "1") {
      // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
      const fields = line.split(" ")
      const xy = fields[1] ?? ""
      const filePath = fields.slice(8).join(" ")
      if (filePath) classify(xy, filePath)
      continue
    }
    if (kind === "2") {
      // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <Xscore> <path>NUL<origPath>NUL
      // The original path is its own NUL-terminated record; consume it so
      // it is not read as an entry of unknown kind.
      const fields = line.split(" ")
      const xy = fields[1] ?? ""
      const filePath = fields.slice(9).join(" ")
      index += 1
      if (filePath) classify(xy, filePath)
      continue
    }
    if (kind === "u") {
      // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
      const fields = line.split(" ")
      const xy = fields[1] ?? ""
      const filePath = fields.slice(10).join(" ")
      if (filePath) classify(xy, filePath)
    }
  }

  const is_clean =
    staged.length === 0 && modified.length === 0 && untracked.length === 0
  return {
    branch,
    is_clean,
    staged,
    modified,
    untracked,
    ahead,
    behind,
    upstream,
  }
}

export async function status(cwd: string): Promise<GitStatusResult> {
  const [key, headIdentity] = await Promise.all([
    statusCacheKey(cwd),
    readHeadIdentity(cwd),
  ])
  const now = Date.now()
  const cached = statusCache.get(key)
  if (
    cached &&
    (cached.checkedAt === null ||
      now - cached.checkedAt < STATUS_CACHE_TTL_MS) &&
    cached.headIdentity === headIdentity
  ) {
    return cached.promise
  }

  // A slow git process must still be shared after the usual TTL. Mutations
  // and HEAD changes can replace it; never refresh a newer entry's age.
  const promise = readStatusUncached(cwd)
    .then((result) => {
      const current = statusCache.get(key)
      if (current?.promise === promise) current.checkedAt = Date.now()
      return result
    })
    .catch((error) => {
      if (statusCache.get(key)?.promise === promise) {
        statusCache.delete(key)
      }
      throw error
    })
  statusCache.set(key, { checkedAt: null, headIdentity, promise })
  trimStatusCache()
  return promise
}

async function readBranchesUncached(cwd: string): Promise<GitBranchesResult> {
  const { stdout } = await gitRun(
    cwd,
    ["branch", "--list", "--format=%(HEAD)%09%(refname:short)"],
    READ_ONLY_GIT_OPTS
  )
  const branches: string[] = []
  let current: string | null = null
  for (const line of stdout.split("\n")) {
    const trimmed = line.replace(/\r$/, "")
    if (!trimmed) continue
    const tab = trimmed.indexOf("\t")
    if (tab === -1) {
      const name = trimmed.trim()
      if (name) branches.push(name)
      continue
    }
    const marker = trimmed.slice(0, tab)
    const name = trimmed.slice(tab + 1).trim()
    if (!name) continue
    branches.push(name)
    if (marker === "*") current = name
  }
  if (current === null) {
    current = await readCurrentBranchFromHead(cwd)
  }
  if (current === null) {
    const headRes = await gitRun(
      cwd,
      ["rev-parse", "--abbrev-ref", "HEAD"],
      READ_ONLY_GIT_OPTS
    )
    current = headRes.stdout.trim()
  }
  return { branches, current }
}

/** Resolve local branches and current HEAD for `cwd`. Short-lived cache
 *  invalidates immediately on Git mutations or external `.git/HEAD` changes. */
export async function listBranches(cwd: string): Promise<GitBranchesResult> {
  const [key, headIdentity] = await Promise.all([
    statusCacheKey(cwd),
    readHeadIdentity(cwd),
  ])
  const now = Date.now()
  const cached = branchesCache.get(key)
  if (
    cached &&
    (cached.checkedAt === null ||
      now - cached.checkedAt < BRANCHES_CACHE_TTL_MS) &&
    cached.headIdentity === headIdentity
  ) {
    return cached.promise
  }

  // A slow git process must still be shared after the usual TTL. Mutations
  // and HEAD changes can replace it; never refresh a newer entry's age.
  const promise = readBranchesUncached(cwd)
    .then((result) => {
      const current = branchesCache.get(key)
      if (current?.promise === promise) current.checkedAt = Date.now()
      return result
    })
    .catch((error) => {
      if (branchesCache.get(key)?.promise === promise) {
        branchesCache.delete(key)
      }
      throw error
    })
  branchesCache.set(key, { checkedAt: null, headIdentity, promise })
  trimStatusCache()
  return promise
}

export async function isRepo(cwd: string): Promise<{ is_repo: boolean }> {
  const key = await statusCacheKey(cwd)
  const now = Date.now()
  const cached = isRepoCache.get(key)
  if (cached && now - cached.checkedAt < cached.ttlMs) {
    return cached.promise
  }

  const entry: {
    checkedAt: number
    ttlMs: number
    promise: Promise<{ is_repo: boolean }>
  } = {
    checkedAt: now,
    ttlMs: IS_REPO_TRUE_CACHE_TTL_MS,
    promise: Promise.resolve({ is_repo: false }),
  }
  entry.promise = (
    hasCustomGitLocationEnv()
      ? gitRun(cwd, ["rev-parse", "--is-inside-work-tree"], READ_ONLY_GIT_OPTS)
          .then(({ stdout }) => ({ is_repo: stdout.trim() === "true" }))
          .catch(() => ({ is_repo: false }))
      : locateGitWorktreeDir(cwd)
          .then((worktree) => ({ is_repo: worktree !== null }))
          .catch(() => ({ is_repo: false }))
  ).then((result) => {
    entry.ttlMs = result.is_repo
      ? IS_REPO_TRUE_CACHE_TTL_MS
      : IS_REPO_FALSE_CACHE_TTL_MS
    return result
  })
  isRepoCache.set(key, entry)
  trimStatusCache()
  return entry.promise
}

async function readHeadShaFast(
  cwd: string
): Promise<string | null | undefined> {
  if (hasCustomGitLocationEnv()) return undefined
  const worktree = await locateGitWorktreeDir(cwd)
  if (!worktree) {
    // Only fall back to git if cwd itself looks like a bare git directory.
    const bareHead = await fs.promises
      .stat(path.join(path.resolve(cwd), "HEAD"))
      .catch(() => null)
    return bareHead?.isFile() ? undefined : null
  }
  const headText = await fs.promises
    .readFile(path.join(worktree.gitDir, "HEAD"), "utf8")
    .catch(() => null)
  if (!headText) return undefined
  const trimmed = headText.trim()
  if (HEX_SHA_PATTERN.test(trimmed)) return trimmed
  if (!trimmed.startsWith("ref: ")) return undefined
  const refName = trimmed.slice(5).trim()
  if (
    !refName ||
    refName.startsWith("/") ||
    refName.includes("..") ||
    refName.includes("\\")
  ) {
    return undefined
  }
  const candidateDirs =
    worktree.gitDir === worktree.commonDir
      ? [worktree.commonDir]
      : [worktree.gitDir, worktree.commonDir]
  for (const baseDir of candidateDirs) {
    const refText = await fs.promises
      .readFile(path.join(baseDir, refName), "utf8")
      .catch(() => null)
    const refTrimmed = refText?.trim()
    if (refTrimmed && HEX_SHA_PATTERN.test(refTrimmed)) {
      return refTrimmed
    }
  }
  // Could be packed-refs, reftable, or unborn HEAD; let git resolve it.
  return undefined
}

/** Resolve HEAD commit SHA (fast loose-ref read with `git rev-parse HEAD` fallback). */
export async function headSha(cwd: string): Promise<string | null> {
  const fast = await readHeadShaFast(cwd)
  if (fast !== undefined) return fast
  try {
    const { stdout } = await gitRun(
      cwd,
      ["rev-parse", "HEAD"],
      READ_ONLY_GIT_OPTS
    )
    const sha = stdout.trim()
    return sha.length > 0 ? sha : null
  } catch {
    return null
  }
}
