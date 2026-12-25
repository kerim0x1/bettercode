/**
 * Hidden checkpoint refs: capturing the worktree into a ref without
 * touching the index, restoring with a safety ref, diffing and pruning.
 */

import { createHash, randomUUID } from "node:crypto"
import { deflate } from "node:zlib"
import { promisify } from "node:util"
import { HttpError } from "../../errors"
import { logger } from "../../observability/logger"
import {
  checkpointRefForThreadTurn,
  type TurnDiffFileSummary,
} from "@betterc0de/schema"
import fs from "node:fs"
import path from "node:path"
import { boundDisplayDiff, type DisplayDiffResult } from "./diff"
import { gitRun, isMissingRevisionError } from "./process"
import {
  validateCheckpointRef,
  RESTORE_SAFETY_REFS_PREFIX,
  validateRestoreSafetyRef,
  assertValidCheckpointRef,
  resolveGitCommonDir,
  hasHeadCommit,
  resolveHeadCommit,
} from "./refs"
import {
  invalidateStatusCache,
  isRepo,
  locateGitWorktreeDir,
  type LocatedGitWorktree,
} from "./status"

const deflateAsync = promisify(deflate)

const CHECKPOINT_GIT_TIMEOUT_MS = 120_000

const CHECKPOINT_DIFF_SUMMARY_MAX_FILES = 4_096

const CHECKPOINT_DIFF_SUMMARY_MAX_BYTES = 512 * 1024

const COMMIT_TREE_CACHE_MAX = 512
const commitTreeOidCache = new Map<string, string>()

const WORKTREE_SNAPSHOT_CACHE_MAX = 8
const WORKTREE_SNAPSHOT_MAX_FILES = 20_000
const WORKTREE_SNAPSHOT_TTL_MS = 120_000
const WORKTREE_WATCHER_IDLE_MS = 120_000
const RACY_WINDOW_MS = 2_000
const LSTAT_CONCURRENCY = 64

interface WorktreeDirtyWatcher {
  readonly root: string
  readonly watcher: fs.FSWatcher
  generation: number
  errored: boolean
  idleTimer: ReturnType<typeof setTimeout>
}

interface IndexedFileStat {
  readonly absPath: string
  readonly mtimeNs: bigint
  readonly size: bigint
}

interface IndexedDirStat {
  readonly absPath: string
  readonly mtimeNs: bigint
}

interface MetaFileStat {
  readonly absPath: string
  readonly mtimeNs: bigint | null
  readonly size: bigint | null
}

interface WorktreeTreeSnapshot {
  readonly worktreeRoot: string
  readonly commonDir: string
  /** The folder it was taken for: files outside it may be missing. */
  readonly cwd: string
  readonly treeOid: string
  readonly capturedAtMs: number
  readonly watcher: WorktreeDirtyWatcher
  readonly watcherGenerationAtStart: number
  readonly metaFiles: ReadonlyArray<MetaFileStat>
  readonly files: ReadonlyArray<IndexedFileStat>
  readonly dirs: ReadonlyArray<IndexedDirStat>
}

interface ParsedDircEntry {
  readonly name: string
  readonly nameBuf: Buffer
  readonly mode: number
  readonly sha: Buffer
  readonly mtimeSec: number
  readonly mtimeNano: number
  readonly size: number
}

const worktreeWatchers = new Map<string, WorktreeDirtyWatcher>()
const worktreeSnapshots = new Map<string, WorktreeTreeSnapshot>()

function worktreeCacheKey(worktreeRoot: string): string {
  const resolved = path.resolve(worktreeRoot)
  return process.platform === "win32" ? resolved.toLowerCase() : resolved
}

function isBenignCheckpointGitEvent(filename: string | null): boolean {
  if (!filename) return false
  const norm = filename.replace(/\\/g, "/")
  return (
    norm === ".git" ||
    norm === ".git/objects" ||
    norm.startsWith(".git/objects/") ||
    norm === ".git/refs" ||
    norm === ".git/refs/betterc0de" ||
    norm.startsWith(".git/refs/betterc0de/") ||
    norm.startsWith(".git/betterc0de-checkpoint-index-") ||
    norm.startsWith(".git/betterc0de-restore-preview-index-")
  )
}

function closeWorktreeWatcher(key: string, entry?: WorktreeDirtyWatcher): void {
  const existing = worktreeWatchers.get(key)
  if (!existing || (entry && existing !== entry)) return
  worktreeWatchers.delete(key)
  clearTimeout(existing.idleTimer)
  try {
    existing.watcher.close()
  } catch {
    // Best-effort cleanup.
  }
  const snap = worktreeSnapshots.get(key)
  if (snap && snap.watcher === existing) {
    worktreeSnapshots.delete(key)
  }
}

function touchWorktreeWatcher(key: string, entry: WorktreeDirtyWatcher): void {
  clearTimeout(entry.idleTimer)
  entry.idleTimer = setTimeout(() => {
    closeWorktreeWatcher(key, entry)
  }, WORKTREE_WATCHER_IDLE_MS)
  entry.idleTimer.unref?.()
}

function createFreshWorktreeWatcher(
  worktreeRoot: string
): WorktreeDirtyWatcher | null {
  if (process.platform !== "win32" && process.platform !== "darwin") {
    return null
  }
  const key = worktreeCacheKey(worktreeRoot)
  const existing = worktreeWatchers.get(key)
  if (existing) closeWorktreeWatcher(key, existing)
  if (worktreeWatchers.size >= WORKTREE_SNAPSHOT_CACHE_MAX) {
    const oldestKey = worktreeWatchers.keys().next().value
    if (oldestKey !== undefined) closeWorktreeWatcher(oldestKey)
  }
  try {
    const fsWatcher = fs.watch(
      worktreeRoot,
      { recursive: true },
      (_eventType, filename) => {
        const name = typeof filename === "string" ? filename : null
        if (isBenignCheckpointGitEvent(name)) return
        entry.generation += 1
      }
    )
    fsWatcher.unref?.()
    const idleTimer = setTimeout(() => {
      closeWorktreeWatcher(key, entry)
    }, WORKTREE_WATCHER_IDLE_MS)
    idleTimer.unref?.()
    const entry: WorktreeDirtyWatcher = {
      root: worktreeRoot,
      watcher: fsWatcher,
      generation: 0,
      errored: false,
      idleTimer,
    }
    fsWatcher.on("error", () => {
      entry.errored = true
      entry.generation += 1
      closeWorktreeWatcher(key, entry)
    })
    worktreeWatchers.set(key, entry)
    return entry
  } catch {
    return null
  }
}

export function invalidateWorktreeSnapshotCache(cwd?: string): void {
  if (!cwd) {
    for (const key of Array.from(worktreeWatchers.keys())) {
      closeWorktreeWatcher(key)
    }
    worktreeSnapshots.clear()
    return
  }
  const key = worktreeCacheKey(cwd)
  worktreeSnapshots.delete(key)
  closeWorktreeWatcher(key)
}

function rememberCommitTreeOid(commitOid: string, treeOid: string): void {
  if (commitTreeOidCache.size >= COMMIT_TREE_CACHE_MAX) {
    const oldest = commitTreeOidCache.keys().next().value
    if (oldest !== undefined) commitTreeOidCache.delete(oldest)
  }
  commitTreeOidCache.delete(commitOid)
  commitTreeOidCache.set(commitOid, treeOid)
}

// ─── Hidden checkpoint refs ─────────────────────────────────────────────────

export interface CaptureCheckpointInput {
  cwd: string
  checkpointRef: string
}

export interface RestoreCheckpointInput {
  cwd: string
  checkpointRef: string
  fallbackToHead?: boolean
}

export interface DiffCheckpointsInput {
  cwd: string
  fromCheckpointRef: string
  toCheckpointRef: string
  fallbackFromToHead?: boolean
  ignoreWhitespace?: boolean
}

export interface CheckpointDiffSummary {
  readonly files: readonly TurnDiffFileSummary[]
  readonly totalFiles: number
  readonly filesTruncated: boolean
}

export async function captureCheckpoint(
  input: CaptureCheckpointInput
): Promise<void> {
  const checkpointRef = await assertValidCheckpointRef(
    input.cwd,
    input.checkpointRef
  )
  await captureWorktreeSnapshotToRef(input.cwd, checkpointRef)
}

/**
 * Commit the entire worktree (tracked + untracked, respecting .gitignore) to
 * `ref` without touching the user's index, HEAD, or working tree.
 *
 * `ref` must already be validated by the caller — this is shared by
 * `captureCheckpoint` (turn checkpoints) and `restoreCheckpoint` (the
 * pre-restore safety snapshot), which live in different ref namespaces.
 */
async function captureWorktreeSnapshotToRef(
  cwd: string,
  checkpointRef: string,
  options: {
    /**
     * A temporary index that already went through `add -A` for this
     * worktree (the restore preview's). Reusing it lets git's stat cache
     * short-circuit the second snapshot instead of re-hashing every file.
     * Ownership stays with the caller, who removes it.
     */
    readonly reuseIndexPath?: string
    /** Safety refs retain the restore target as their parent: Undo's deletion manifest. */
    readonly restoreTargetCommit?: string
  } = {}
): Promise<void> {
  const input = { cwd }
  const ownsIndex = options.reuseIndexPath === undefined
  const located = await locateGitWorktreeDir(input.cwd)
  const commonDir = located?.commonDir ?? (await resolveGitCommonDir(input.cwd))

  if (ownsIndex && !options.restoreTargetCommit && located) {
    const reusedTreeOid = await tryReuseUnchangedWorktreeTree(
      located,
      input.cwd
    )
    if (reusedTreeOid) {
      const fastCommitOid = await writeCheckpointCommitAndRefFast(
        commonDir,
        checkpointRef,
        reusedTreeOid
      )
      if (fastCommitOid) {
        rememberCommitTreeOid(fastCommitOid, reusedTreeOid)
        return
      }
    }
  }

  const tempIndexPath =
    options.reuseIndexPath ??
    path.join(commonDir, `betterc0de-checkpoint-index-${randomUUID()}`)
  const checkpointEnv = checkpointEnvironment(tempIndexPath)
  const checkpointGitOptions = {
    env: checkpointEnv,
    timeoutMs: CHECKPOINT_GIT_TIMEOUT_MS,
  }
  let cleanupTemporaryIndex = ownsIndex

  let snapshotCandidate: {
    readonly treeOid: string
    readonly parsedEntries: readonly ParsedDircEntry[]
  } | null = null

  try {
    const { treeOid, parsedEntries, stagedCleanly } =
      await writeWorktreeTreeDetailed(input.cwd, tempIndexPath, {
        gitOptions: checkpointGitOptions,
        alreadySeeded: !ownsIndex,
        located,
        commonDir,
      })

    if (
      ownsIndex &&
      !options.restoreTargetCommit &&
      located &&
      stagedCleanly &&
      parsedEntries
    ) {
      snapshotCandidate = { treeOid, parsedEntries }
    }

    const fastCommitOid = !options.restoreTargetCommit
      ? await writeCheckpointCommitAndRefFast(commonDir, checkpointRef, treeOid)
      : null
    if (fastCommitOid) {
      rememberCommitTreeOid(fastCommitOid, treeOid)
    } else {
      const { stdout: commitStdout } = await gitRun(
        input.cwd,
        [
          "-c",
          "commit.gpgSign=false",
          "commit-tree",
          treeOid,
          ...(options.restoreTargetCommit
            ? ["-p", options.restoreTargetCommit]
            : []),
          "-m",
          `betterc0de checkpoint ref=${checkpointRef}`,
        ],
        checkpointGitOptions
      )
      const commitOid = commitStdout.trim()
      if (!commitOid)
        throw new Error("git commit-tree returned an empty commit oid")

      await gitRun(
        input.cwd,
        ["update-ref", checkpointRef, commitOid],
        checkpointGitOptions
      )
      rememberCommitTreeOid(commitOid, treeOid)
    }
  } catch (error) {
    snapshotCandidate = null
    if (
      error &&
      typeof error === "object" &&
      (error as { survivor?: unknown }).survivor === true
    ) {
      cleanupTemporaryIndex = false
    }
    throw error
  } finally {
    if (cleanupTemporaryIndex) removeTemporaryIndex(tempIndexPath)
  }

  if (snapshotCandidate && located) {
    // Record the verified snapshot and open its watcher AFTER `git add -A` and
    // temp-index removal have exited so burst `.git/objects` writes cannot
    // overflow the OS watch buffer.
    await recordWorktreeTreeSnapshot({
      located,
      cwd: input.cwd,
      treeOid: snapshotCandidate.treeOid,
      entries: snapshotCandidate.parsedEntries,
    }).catch(() => undefined)
  }
}

function checkpointEnvironment(tempIndexPath: string): NodeJS.ProcessEnv {
  // Process-local config for every git call that runs against the temporary
  // index. `GIT_CONFIG_COUNT` overrides the repository's own config without
  // rewriting it.
  const config: Array<readonly [key: string, value: string]> = [
    // The temporary index is a byte copy of the user's real index. With
    // `core.splitIndex=true` that copy carries the split-index link
    // extension, and every write to it (`update-index`, `add -A`) would
    // then emit a fresh `sharedindex.<oid>` file into the user's gitdir —
    // one per checkpoint, never garbage-collected because nothing of the
    // user's refers to it. Git drops the link extension on read when the
    // option is false, so the copy is written whole and the gitdir stays
    // untouched. The user's real index is never written through this env.
    ["core.splitIndex", "false"],
    // Suppress multi-line embedded-repo hints on stderr during checkpoint staging.
    ["advice.addEmbeddedRepo", "false"],
  ]
  if (process.platform === "win32") {
    // Git for Windows otherwise rejects generated Unity/npm paths that
    // exceed the legacy MAX_PATH boundary even when Node can access them.
    config.push(["core.longpaths", "true"])
  }
  const env: NodeJS.ProcessEnv = {
    GIT_INDEX_FILE: tempIndexPath,
    GIT_AUTHOR_NAME: "BetterC0de",
    GIT_AUTHOR_EMAIL: "betterc0de@users.noreply.github.com",
    GIT_COMMITTER_NAME: "BetterC0de",
    GIT_COMMITTER_EMAIL: "betterc0de@users.noreply.github.com",
    GIT_CONFIG_COUNT: String(config.length),
  }
  config.forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${index}`] = key
    env[`GIT_CONFIG_VALUE_${index}`] = value
  })
  return env
}

function removeTemporaryIndex(tempIndexPath: string): void {
  fsRmFileQuiet(tempIndexPath)
  // A killed `git add` can leave the temporary index lock behind. Remove it
  // only after gitRun confirmed process-tree termination; an unconfirmed
  // survivor retains both paths for later diagnosis.
  fsRmFileQuiet(`${tempIndexPath}.lock`)
}

function isSurvivorError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    (error as { survivor?: unknown }).survivor === true
  )
}

const SKIPPABLE_CHECKPOINT_ADD_ERROR_PATTERNS: ReadonlyArray<RegExp> = [
  /does not have a commit checked out/i,
  /permission denied/i,
  /unable to index file/i,
  /unable to stat/i,
  /cannot stat/i,
  /filename too long/i,
  /invalid path/i,
  /short read/i,
  /open\([^)]*\):/i,
]

function isSkippableCheckpointAddError(error: unknown): {
  readonly skippable: boolean
  readonly skippedCount: number
} {
  if (!error || typeof error !== "object") {
    return { skippable: false, skippedCount: 0 }
  }
  const gitError = error as {
    readonly exitCode?: unknown
    readonly killed?: unknown
    readonly survivor?: unknown
    readonly stderr?: unknown
    readonly message?: unknown
  }
  if (
    gitError.killed === true ||
    gitError.survivor === true ||
    gitError.exitCode !== 1
  ) {
    return { skippable: false, skippedCount: 0 }
  }
  const rawStderr =
    typeof gitError.stderr === "string" && gitError.stderr.trim()
      ? gitError.stderr
      : typeof gitError.message === "string"
        ? gitError.message
        : ""
  const lines = rawStderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const errorLines: string[] = []
  for (const line of lines) {
    if (/^fatal:/i.test(line)) {
      return { skippable: false, skippedCount: 0 }
    }
    if (/^error:/i.test(line)) {
      errorLines.push(line)
    }
  }
  if (errorLines.length === 0) {
    return { skippable: false, skippedCount: 0 }
  }
  const allSkippable = errorLines.every((line) =>
    SKIPPABLE_CHECKPOINT_ADD_ERROR_PATTERNS.some((pattern) =>
      pattern.test(line)
    )
  )
  return {
    skippable: allSkippable,
    skippedCount: allSkippable ? errorLines.length : 0,
  }
}

async function stageWorktreeIntoTemporaryIndex(
  cwd: string,
  tempIndexPath: string,
  gitOptions: { env: NodeJS.ProcessEnv; timeoutMs: number }
): Promise<boolean> {
  try {
    await gitRun(cwd, ["add", "-A", "--ignore-errors", "--", "."], gitOptions)
    return true
  } catch (error) {
    const result = isSkippableCheckpointAddError(error)
    if (!result.skippable) throw error
    logger.warn(
      { cwd, skippedEntries: result.skippedCount },
      "git checkpoint skipped unstageable worktree entries"
    )
    // On Windows, `git add --ignore-errors` exiting 1 after skipping
    // unstageable entries can leave `${tempIndexPath}.lock` behind. Since
    // `gitRun` has confirmed process exit (`!survivor && !killed`), remove any
    // stale lockfile so the following `git write-tree` can acquire it cleanly.
    fsRmFileQuiet(`${tempIndexPath}.lock`)
    return false
  }
}

/**
 * Inspect a Git v2/v3 binary index (`DIRC`) in memory to determine whether
 * any entry carries `assume-unchanged` (`CE_VALID = 0x8000`) or
 * `skip-worktree` (`CE_SKIP_WORKTREE = 0x4000`), or whether the file uses a
 * split-index (`link` extension) or newer format (v4 / SHA-256).
 *
 * Returning `false` proves no entry suppresses stat-refresh and lets the caller
 * skip spawning `git ls-files -v` altogether. Any uncertainty returns `true`
 * so the caller falls back safely to `clearIndexRefreshSuppressionBits`.
 */
async function indexNeedsRefreshSuppressionClear(
  indexPath: string
): Promise<boolean> {
  try {
    const buf = await fs.promises.readFile(indexPath)
    if (buf.length < 32) return true
    if (
      buf[0] !== 0x44 || // D
      buf[1] !== 0x49 || // I
      buf[2] !== 0x52 || // R
      buf[3] !== 0x43 // C
    ) {
      return true
    }
    const version = buf.readUInt32BE(4)
    if (version !== 2 && version !== 3) return true
    const entryCount = buf.readUInt32BE(8)
    const endOfBody = buf.length - 20
    let offset = 12
    for (let i = 0; i < entryCount; i += 1) {
      if (offset + 62 > endOfBody) return true
      const flags = buf.readUInt16BE(offset + 60)
      if ((flags & 0x8000) !== 0) return true // CE_VALID (assume-unchanged)
      let nameOffset = offset + 62
      if ((flags & 0x4000) !== 0) {
        // CE_EXTENDED (v3)
        if (offset + 64 > endOfBody) return true
        const extFlags = buf.readUInt16BE(offset + 62)
        if ((extFlags & 0x4000) !== 0) return true // CE_SKIP_WORKTREE
        nameOffset = offset + 64
      }
      const nulPos = buf.indexOf(0, nameOffset)
      if (nulPos < 0 || nulPos >= endOfBody) return true
      const entryLen = (nulPos - offset + 8) & ~7
      if (entryLen < 64) return true
      offset += entryLen
    }
    // Verify trailing extensions (if any) and confirm no split-index `link`
    // extension is present (which could hide base-index flags).
    while (offset < endOfBody) {
      if (offset + 8 > endOfBody) return true
      const sig = buf.toString("ascii", offset, offset + 4)
      if (sig === "link") return true
      const extLen = buf.readUInt32BE(offset + 4)
      offset += 8 + extLen
      if (offset > endOfBody) return true
    }
    return offset !== endOfBody
  } catch {
    return true
  }
}

async function clearIndexRefreshSuppressionBits(
  cwd: string,
  gitOptions: { env: NodeJS.ProcessEnv; timeoutMs: number }
): Promise<void> {
  const { stdout } = await gitRun(cwd, ["ls-files", "-v", "-z"], gitOptions)
  const assumeUnchanged: string[] = []
  const skipWorktree: string[] = []
  for (const entry of stdout.split("\0")) {
    if (entry.length < 3 || entry[1] !== " ") continue
    const tag = entry[0]
    const filePath = entry.slice(2)
    if (tag !== tag.toUpperCase()) assumeUnchanged.push(filePath)
    if (tag === "S" || tag === "s") skipWorktree.push(filePath)
  }
  for (const [flag, paths] of [
    ["--no-assume-unchanged", assumeUnchanged],
    ["--no-skip-worktree", skipWorktree],
  ] as const) {
    if (paths.length === 0) continue
    await gitRun(cwd, ["update-index", flag, "-z", "--stdin"], {
      ...gitOptions,
      input: paths.map((filePath) => `${filePath}\0`).join(""),
    })
  }
}

/**
 * Clamp the copied temporary index's mtime to 2 seconds before the source
 * index's whole-second mtime so Git's built-in racy-git check automatically
 * re-hashes any file modified within the same timestamp quantum as the real
 * index, while skipping all older unmodified files via the stat cache.
 */
async function clampRacyIndexMtime(
  tempIndexPath: string,
  sourceStat: fs.Stats
): Promise<void> {
  const clampedMs = Math.max(
    0,
    Math.floor(sourceStat.mtimeMs / 1_000) * 1_000 - 2_000
  )
  await fs.promises.utimes(tempIndexPath, sourceStat.atime, new Date(clampedMs))
}

async function seedTemporaryIndexFromRepository(
  cwd: string,
  tempIndexPath: string,
  gitOptions: { env: NodeJS.ProcessEnv; timeoutMs: number },
  located: LocatedGitWorktree | null
): Promise<boolean> {
  if (!located) return false
  const indexPath = path.join(located.gitDir, "index")
  let sourceStat: fs.Stats
  try {
    sourceStat = await fs.promises.stat(indexPath)
    if (!sourceStat.isFile()) return false
    await fs.promises.copyFile(indexPath, tempIndexPath)
  } catch {
    return false
  }
  try {
    if (await indexNeedsRefreshSuppressionClear(tempIndexPath)) {
      await clearIndexRefreshSuppressionBits(cwd, gitOptions)
    }
    await clampRacyIndexMtime(tempIndexPath, sourceStat)
    return true
  } catch (error) {
    if (isSurvivorError(error)) throw error
    removeTemporaryIndex(tempIndexPath)
    return false
  }
}

/**
 * Pure-JS SHA-1 commit object + loose ref writer for standard `files`-backend
 * repositories. Avoids spawning `git commit-tree` and `git update-ref` (~70–100ms
 * on Windows) while producing byte-identical Git commits and refs. Returns null
 * on any non-standard repository layout so the caller falls back to Git CLI.
 */
async function writeCheckpointCommitAndRefFast(
  commonDir: string,
  checkpointRef: string,
  treeOid: string
): Promise<string | null> {
  if (!/^[0-9a-f]{40}$/.test(treeOid)) return null
  try {
    const objectsDir = path.join(commonDir, "objects")
    const objectsStat = await fs.promises.stat(objectsDir).catch(() => null)
    if (!objectsStat?.isDirectory()) return null
    const reftableStat = await fs.promises
      .stat(path.join(commonDir, "reftable"))
      .catch(() => null)
    if (reftableStat) return null

    const nowSec = Math.floor(Date.now() / 1_000)
    const body =
      `tree ${treeOid}\n` +
      `author BetterC0de <betterc0de@users.noreply.github.com> ${nowSec} +0000\n` +
      `committer BetterC0de <betterc0de@users.noreply.github.com> ${nowSec} +0000\n\n` +
      `betterc0de checkpoint ref=${checkpointRef}\n`
    const bodyBuf = Buffer.from(body, "utf8")
    const headerBuf = Buffer.from(`commit ${bodyBuf.length}\0`, "utf8")
    const storeBuf = Buffer.concat([headerBuf, bodyBuf])
    const commitOid = createHash("sha1").update(storeBuf).digest("hex")

    const objectDir = path.join(objectsDir, commitOid.slice(0, 2))
    const objectPath = path.join(objectDir, commitOid.slice(2))
    const existingObj = await fs.promises.stat(objectPath).catch(() => null)
    if (!existingObj) {
      await fs.promises.mkdir(objectDir, { recursive: true })
      const compressed = await deflateAsync(storeBuf)
      const tmpObjPath = `${objectPath}.tmp-${randomUUID()}`
      await fs.promises.writeFile(tmpObjPath, compressed)
      try {
        await fs.promises.rename(tmpObjPath, objectPath)
      } catch {
        // Another writer may have created the same content-addressed object.
        await fs.promises.rm(tmpObjPath, { force: true }).catch(() => undefined)
        const raced = await fs.promises.stat(objectPath).catch(() => null)
        if (!raced) return null
      }
    }

    const refPath = path.join(commonDir, ...checkpointRef.split("/"))
    await fs.promises.mkdir(path.dirname(refPath), { recursive: true })
    const lockPath = `${refPath}.lock`
    await fs.promises.writeFile(lockPath, `${commitOid}\n`, {
      encoding: "utf8",
      flag: "wx",
    })
    try {
      await fs.promises.rename(lockPath, refPath)
    } catch {
      await fs.promises.rm(lockPath, { force: true }).catch(() => undefined)
      return null
    }
    return commitOid
  } catch {
    return null
  }
}

/**
 * Pure-JS loose-ref reader for hidden checkpoint refs. Avoids spawning
 * `git rev-parse` / `git diff` when two refs point to the same commit or tree.
 */
async function readLooseCheckpointCommit(
  cwd: string,
  checkpointRef: string
): Promise<string | null> {
  const located = await locateGitWorktreeDir(cwd)
  if (!located) return null
  const refPath = path.join(located.commonDir, ...checkpointRef.split("/"))
  const raw = await fs.promises.readFile(refPath, "utf8").catch(() => null)
  const sha = raw?.trim()
  return sha && /^[0-9a-f]{40,64}$/i.test(sha) ? sha : null
}

async function checkpointsHaveIdenticalTree(
  cwd: string,
  fromRef: string,
  toRef: string
): Promise<boolean> {
  const [fromCommit, toCommit] = await Promise.all([
    readLooseCheckpointCommit(cwd, fromRef),
    readLooseCheckpointCommit(cwd, toRef),
  ])
  if (!fromCommit || !toCommit) return false
  if (fromCommit === toCommit) return true
  const fromTree = commitTreeOidCache.get(fromCommit)
  const toTree = commitTreeOidCache.get(toCommit)
  return Boolean(fromTree && toTree && fromTree === toTree)
}

const SLASH_BUF = Buffer.from("/")
const VALID_TREE_ENTRY_MODES = new Set([0o100644, 0o100755, 0o120000, 0o160000])

/**
 * Parse a Git v2/v3 SHA-1 `DIRC` index file in memory. Returns null if the
 * index uses v4, SHA-256, split-index (`link`), unmerged conflict stages,
 * intent-to-add entries, or any non-standard mode so callers fall back to Git.
 */
async function parseDircIndex(
  indexPath: string
): Promise<ParsedDircEntry[] | null> {
  try {
    const buf = await fs.promises.readFile(indexPath)
    if (buf.length < 32) return null
    if (
      buf[0] !== 0x44 ||
      buf[1] !== 0x49 ||
      buf[2] !== 0x52 ||
      buf[3] !== 0x43
    ) {
      return null
    }
    const version = buf.readUInt32BE(4)
    if (version !== 2 && version !== 3) return null
    const entryCount = buf.readUInt32BE(8)
    const endOfBody = buf.length - 20
    const entries: ParsedDircEntry[] = []
    let offset = 12
    for (let i = 0; i < entryCount; i += 1) {
      if (offset + 62 > endOfBody) return null
      const mtimeSec = buf.readUInt32BE(offset + 8)
      const mtimeNano = buf.readUInt32BE(offset + 12)
      const mode = buf.readUInt32BE(offset + 24)
      if (!VALID_TREE_ENTRY_MODES.has(mode)) return null
      const size = buf.readUInt32BE(offset + 36)
      const sha = buf.subarray(offset + 40, offset + 60)
      const flags = buf.readUInt16BE(offset + 60)
      const stage = (flags >> 12) & 0x3
      if (stage !== 0) return null
      let nameOffset = offset + 62
      if ((flags & 0x4000) !== 0) {
        if (offset + 64 > endOfBody) return null
        const extFlags = buf.readUInt16BE(offset + 62)
        // CE_INTENT_TO_ADD (0x2000) must be rejected by `git write-tree`.
        if ((extFlags & 0x2000) !== 0) return null
        nameOffset = offset + 64
      }
      const nulPos = buf.indexOf(0, nameOffset)
      if (nulPos < 0 || nulPos >= endOfBody) return null
      const nameBuf = buf.subarray(nameOffset, nulPos)
      const name = nameBuf.toString("utf8")
      if (!name) return null
      entries.push({ name, nameBuf, mode, sha, mtimeSec, mtimeNano, size })
      const entryLen = (nulPos - offset + 8) & ~7
      if (entryLen < 64) return null
      offset += entryLen
    }
    while (offset < endOfBody) {
      if (offset + 8 > endOfBody) return null
      const sig = buf.toString("ascii", offset, offset + 4)
      if (sig === "link") return null
      const extLen = buf.readUInt32BE(offset + 4)
      offset += 8 + extLen
      if (offset > endOfBody) return null
    }
    if (offset !== endOfBody) return null
    return entries
  } catch {
    return null
  }
}

/**
 * Pure-JS `git write-tree` implementation for standard SHA-1 `files`-backend
 * repositories. Produces byte-identical Git tree objects and skips spawning
 * `git write-tree` (~100–350ms on Windows). Returns null on any non-standard
 * layout so callers seamlessly fall back to `git write-tree`.
 */
async function writeTreeFromIndexFast(
  commonDir: string,
  tempIndexPath: string
): Promise<{
  readonly treeOid: string
  readonly entries: readonly ParsedDircEntry[]
} | null> {
  try {
    const objectsDir = path.join(commonDir, "objects")
    const objectsStat = await fs.promises.stat(objectsDir).catch(() => null)
    if (!objectsStat?.isDirectory()) return null
    const reftableStat = await fs.promises
      .stat(path.join(commonDir, "reftable"))
      .catch(() => null)
    if (reftableStat) return null

    const entries = await parseDircIndex(tempIndexPath)
    if (!entries) return null

    interface TreeDirNode {
      readonly dirs: Map<
        string,
        { readonly nameBuf: Buffer; readonly node: TreeDirNode }
      >
      readonly files: Array<{
        readonly nameBuf: Buffer
        readonly mode: number
        readonly sha: Buffer
      }>
    }

    const root: TreeDirNode = { dirs: new Map(), files: [] }
    for (const entry of entries) {
      const segments = entry.name.split("/")
      let node = root
      for (let i = 0; i < segments.length - 1; i += 1) {
        const segment = segments[i]!
        if (!segment || segment === "." || segment === "..") return null
        let child = node.dirs.get(segment)
        if (!child) {
          child = {
            nameBuf: Buffer.from(segment, "utf8"),
            node: { dirs: new Map(), files: [] },
          }
          node.dirs.set(segment, child)
        }
        node = child.node
      }
      const base = segments[segments.length - 1]!
      if (!base || base === "." || base === "..") return null
      node.files.push({
        nameBuf: Buffer.from(base, "utf8"),
        mode: entry.mode,
        sha: entry.sha,
      })
    }

    const pendingTrees = new Map<string, Buffer>()
    const hashNode = (node: TreeDirNode): Buffer => {
      const items: Array<{
        readonly sortBuf: Buffer
        readonly header: Buffer
        readonly sha: Buffer
      }> = []
      for (const file of node.files) {
        const modeBuf = Buffer.from(`${file.mode.toString(8)} `, "ascii")
        const header = Buffer.concat([modeBuf, file.nameBuf, Buffer.from([0])])
        items.push({ sortBuf: file.nameBuf, header, sha: file.sha })
      }
      for (const { nameBuf, node: childNode } of node.dirs.values()) {
        const childSha = hashNode(childNode)
        const header = Buffer.concat([
          Buffer.from("40000 ", "ascii"),
          nameBuf,
          Buffer.from([0]),
        ])
        items.push({
          sortBuf: Buffer.concat([nameBuf, SLASH_BUF]),
          header,
          sha: childSha,
        })
      }
      items.sort((a, b) => Buffer.compare(a.sortBuf, b.sortBuf))
      let bodyLen = 0
      const parts: Buffer[] = []
      for (const item of items) {
        parts.push(item.header, item.sha)
        bodyLen += item.header.length + 20
      }
      const prefix = Buffer.from(`tree ${bodyLen}\0`, "ascii")
      const storeBuf = Buffer.concat(
        [prefix, ...parts],
        prefix.length + bodyLen
      )
      const digest = createHash("sha1").update(storeBuf).digest()
      const oid = digest.toString("hex")
      if (!pendingTrees.has(oid)) {
        pendingTrees.set(oid, storeBuf)
      }
      return digest
    }

    const rootTreeOid = hashNode(root).toString("hex")
    const treeEntries = Array.from(pendingTrees.entries())
    let cursor = 0
    let writeFailed = false
    const workerCount = Math.min(32, treeEntries.length)
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (!writeFailed) {
          const index = cursor++
          if (index >= treeEntries.length) return
          const [oid, storeBuf] = treeEntries[index]!
          const objectDir = path.join(objectsDir, oid.slice(0, 2))
          const objectPath = path.join(objectDir, oid.slice(2))
          const existing = await fs.promises.stat(objectPath).catch(() => null)
          if (existing) continue
          try {
            await fs.promises.mkdir(objectDir, { recursive: true })
            const compressed = await deflateAsync(storeBuf)
            const tmpPath = `${objectPath}.tmp-${randomUUID()}`
            await fs.promises.writeFile(tmpPath, compressed)
            try {
              await fs.promises.rename(tmpPath, objectPath)
            } catch {
              await fs.promises
                .rm(tmpPath, { force: true })
                .catch(() => undefined)
              const raced = await fs.promises.stat(objectPath).catch(() => null)
              if (!raced) {
                writeFailed = true
                return
              }
            }
          } catch {
            writeFailed = true
            return
          }
        }
      })
    )
    if (writeFailed) return null
    return { treeOid: rootTreeOid, entries }
  } catch {
    return null
  }
}

async function statMetaFile(absPath: string): Promise<MetaFileStat> {
  const st = await fs.promises
    .lstat(absPath, { bigint: true })
    .catch(() => null)
  if (!st || !st.isFile()) {
    return { absPath, mtimeNs: null, size: null }
  }
  return { absPath, mtimeNs: st.mtimeNs, size: st.size }
}

async function recordWorktreeTreeSnapshot(input: {
  readonly located: LocatedGitWorktree
  readonly cwd: string
  readonly treeOid: string
  readonly entries: readonly ParsedDircEntry[]
}): Promise<void> {
  const { located, cwd, treeOid, entries } = input
  if (
    (process.platform !== "win32" && process.platform !== "darwin") ||
    entries.length > WORKTREE_SNAPSHOT_MAX_FILES
  ) {
    return
  }
  const capturedAtMs = Date.now()
  const racyCutoffSec = Math.floor((capturedAtMs - RACY_WINDOW_MS) / 1_000)
  const racyCutoffNs = BigInt(capturedAtMs - RACY_WINDOW_MS) * 1_000_000n

  const files: IndexedFileStat[] = []
  const dirRelSet = new Set<string>([""])
  const metaPathSet = new Set<string>([
    path.join(located.gitDir, "index"),
    path.join(located.commonDir, "info", "exclude"),
    path.join(located.worktreeRoot, ".gitignore"),
  ])

  for (const entry of entries) {
    // Skip caching when symlinks or submodules are present so we never rely on
    // symlink byte-length quirks or miss nested submodule worktree changes.
    if (entry.mode !== 0o100644 && entry.mode !== 0o100755) return
    if (entry.mtimeSec >= racyCutoffSec) return
    const absPath = path.join(located.worktreeRoot, entry.name)
    files.push({
      absPath,
      mtimeNs:
        BigInt(entry.mtimeSec) * 1_000_000_000n + BigInt(entry.mtimeNano),
      size: BigInt(entry.size),
    })
    if (entry.name === ".gitignore" || entry.name.endsWith("/.gitignore")) {
      metaPathSet.add(absPath)
    }
    let dir = path.posix.dirname(entry.name)
    while (dir && dir !== "." && !dirRelSet.has(dir)) {
      dirRelSet.add(dir)
      dir = path.posix.dirname(dir)
    }
  }

  const metaFiles = await Promise.all(
    Array.from(metaPathSet, (absPath) => statMetaFile(absPath))
  )
  for (const meta of metaFiles) {
    if (meta.mtimeNs !== null && meta.mtimeNs >= racyCutoffNs) return
  }

  const dirPaths = Array.from(dirRelSet, (rel) =>
    rel ? path.join(located.worktreeRoot, rel) : located.worktreeRoot
  )
  const dirs: IndexedDirStat[] = new Array(dirPaths.length)
  let dirIdx = 0
  let dirAborted = false
  await Promise.all(
    Array.from(
      { length: Math.min(LSTAT_CONCURRENCY, dirPaths.length) },
      async () => {
        while (!dirAborted) {
          const i = dirIdx++
          if (i >= dirPaths.length) return
          const absPath = dirPaths[i]!
          const st = await fs.promises
            .lstat(absPath, { bigint: true })
            .catch(() => null)
          if (!st || !st.isDirectory() || st.mtimeNs >= racyCutoffNs) {
            dirAborted = true
            return
          }
          dirs[i] = { absPath, mtimeNs: st.mtimeNs }
        }
      }
    )
  )
  if (dirAborted) return

  const watcher = createFreshWorktreeWatcher(located.worktreeRoot)
  if (!watcher || watcher.errored) return

  const key = worktreeCacheKey(located.worktreeRoot)
  if (worktreeSnapshots.size >= WORKTREE_SNAPSHOT_CACHE_MAX) {
    const oldestKey = worktreeSnapshots.keys().next().value
    if (oldestKey !== undefined) worktreeSnapshots.delete(oldestKey)
  }
  worktreeSnapshots.delete(key)
  worktreeSnapshots.set(key, {
    worktreeRoot: located.worktreeRoot,
    commonDir: located.commonDir,
    cwd: path.resolve(cwd),
    treeOid,
    capturedAtMs,
    watcher,
    watcherGenerationAtStart: watcher.generation,
    metaFiles,
    files,
    dirs,
  })
}

async function tryReuseUnchangedWorktreeTree(
  located: LocatedGitWorktree,
  cwd: string
): Promise<string | null> {
  const key = worktreeCacheKey(located.worktreeRoot)
  const snapshot = worktreeSnapshots.get(key)
  if (!snapshot) return null
  if (
    snapshot.worktreeRoot !== located.worktreeRoot ||
    snapshot.commonDir !== located.commonDir ||
    snapshot.cwd !== path.resolve(cwd) ||
    Date.now() - snapshot.capturedAtMs > WORKTREE_SNAPSHOT_TTL_MS ||
    snapshot.watcher.errored ||
    snapshot.watcher.generation !== snapshot.watcherGenerationAtStart
  ) {
    worktreeSnapshots.delete(key)
    return null
  }

  // Confirm root tree object is still present in loose storage (guards against git gc).
  const rootObjPath = path.join(
    located.commonDir,
    "objects",
    snapshot.treeOid.slice(0, 2),
    snapshot.treeOid.slice(2)
  )
  const rootObjStat = await fs.promises.stat(rootObjPath).catch(() => null)
  if (!rootObjStat) {
    worktreeSnapshots.delete(key)
    return null
  }

  // Verify repository index and .gitignore / exclude metadata first (cheap).
  for (const meta of snapshot.metaFiles) {
    const current = await statMetaFile(meta.absPath)
    if (current.mtimeNs !== meta.mtimeNs || current.size !== meta.size) {
      worktreeSnapshots.delete(key)
      return null
    }
  }

  // Verify every indexed file and tracked directory in parallel via nanosecond lstat.
  let mismatched = false
  let fileIdx = 0
  let dirIdx = 0
  const fileCount = snapshot.files.length
  const dirCount = snapshot.dirs.length
  const workerCount = Math.min(
    LSTAT_CONCURRENCY,
    Math.max(1, fileCount + dirCount)
  )
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (!mismatched) {
        const fi = fileIdx++
        if (fi < fileCount) {
          const entry = snapshot.files[fi]!
          const st = await fs.promises
            .lstat(entry.absPath, { bigint: true })
            .catch(() => null)
          if (
            !st ||
            !st.isFile() ||
            st.mtimeNs !== entry.mtimeNs ||
            st.size !== entry.size ||
            st.size > 0xffffffffn
          ) {
            mismatched = true
            return
          }
          continue
        }
        const di = dirIdx++
        if (di < dirCount) {
          const dir = snapshot.dirs[di]!
          const st = await fs.promises
            .lstat(dir.absPath, { bigint: true })
            .catch(() => null)
          if (!st || !st.isDirectory() || st.mtimeNs !== dir.mtimeNs) {
            mismatched = true
            return
          }
          continue
        }
        return
      }
    })
  )

  if (
    mismatched ||
    snapshot.watcher.errored ||
    snapshot.watcher.generation !== snapshot.watcherGenerationAtStart
  ) {
    worktreeSnapshots.delete(key)
    return null
  }

  touchWorktreeWatcher(key, snapshot.watcher)
  return snapshot.treeOid
}

/**
 * Bring `tempIndexPath` to the worktree state and return its tree oid.
 * `alreadySeeded` skips seeding for an index a previous snapshot prepared.
 *
 * Copying the repository's real index preserves Git's stat cache so `add -A`
 * only hashes modified or untracked files rather than re-hashing every file
 * in the worktree. Clamping the copied index's mtime preserves Git's racy-git
 * protection so rapid same-size rewrites are still re-hashed deterministically.
 */
async function writeWorktreeTree(
  cwd: string,
  tempIndexPath: string,
  options: {
    readonly gitOptions: { env: NodeJS.ProcessEnv; timeoutMs: number }
    readonly alreadySeeded: boolean
    readonly located?: LocatedGitWorktree | null
  }
): Promise<string> {
  const result = await writeWorktreeTreeDetailed(cwd, tempIndexPath, options)
  return result.treeOid
}

async function writeWorktreeTreeDetailed(
  cwd: string,
  tempIndexPath: string,
  options: {
    readonly gitOptions: { env: NodeJS.ProcessEnv; timeoutMs: number }
    readonly alreadySeeded: boolean
    readonly located?: LocatedGitWorktree | null
    readonly commonDir?: string
  }
): Promise<{
  readonly treeOid: string
  readonly parsedEntries: readonly ParsedDircEntry[] | null
  readonly stagedCleanly: boolean
}> {
  const { gitOptions } = options
  const located = options.located ?? (await locateGitWorktreeDir(cwd))
  const seedFromHead = async () => {
    if (await hasHeadCommit(cwd)) {
      await gitRun(cwd, ["read-tree", "HEAD"], gitOptions)
    }
  }
  let seededFromRepository = false
  if (!options.alreadySeeded) {
    seededFromRepository = await seedTemporaryIndexFromRepository(
      cwd,
      tempIndexPath,
      gitOptions,
      located
    )
    if (!seededFromRepository) await seedFromHead()
  }
  let stagedCleanly = false
  try {
    stagedCleanly = await stageWorktreeIntoTemporaryIndex(
      cwd,
      tempIndexPath,
      gitOptions
    )
  } catch (error) {
    if (!seededFromRepository || isSurvivorError(error)) throw error
    removeTemporaryIndex(tempIndexPath)
    await seedFromHead()
    stagedCleanly = await stageWorktreeIntoTemporaryIndex(
      cwd,
      tempIndexPath,
      gitOptions
    )
  }
  const commonDir = options.commonDir ?? located?.commonDir
  if (commonDir) {
    const fastTree = await writeTreeFromIndexFast(commonDir, tempIndexPath)
    if (fastTree) {
      return {
        treeOid: fastTree.treeOid,
        parsedEntries: fastTree.entries,
        stagedCleanly,
      }
    }
  }
  const { stdout: treeStdout } = await gitRun(cwd, ["write-tree"], gitOptions)
  const treeOid = treeStdout.trim()
  if (!treeOid) throw new Error("git write-tree returned an empty tree oid")
  return { treeOid, parsedEntries: null, stagedCleanly }
}

export async function hasCheckpointRef(input: {
  cwd: string
  checkpointRef: string
}): Promise<boolean> {
  return (
    (await resolveCheckpointCommit(input.cwd, input.checkpointRef)) !== null
  )
}

/**
 * Everything a restore would overwrite or delete, so the caller can tell the
 * user what they are about to lose BEFORE anything is mutated.
 *
 * `modified` are tracked files whose worktree content differs from the
 * checkpoint (this includes edits the user made by hand while the agent ran —
 * a restore reverts the whole worktree, not only agent-touched files).
 * `removed` are files that exist now but not in the checkpoint, i.e. files
 * created since — `git clean` deletes these and they are NOT recoverable from
 * the checkpoint itself.
 */
export interface CheckpointRestorePreview {
  readonly modified: readonly string[]
  readonly removed: readonly string[]
  readonly truncated: boolean
}

const RESTORE_PREVIEW_MAX_PATHS = 1_000

async function allocateRestoreIndexPath(cwd: string): Promise<string> {
  return path.join(
    await resolveGitCommonDir(cwd),
    `betterc0de-restore-preview-index-${randomUUID()}`
  )
}

/**
 * Snapshot the current worktree into a throwaway tree so a single
 * `diff-tree` can describe the delta including untracked files. Comparing
 * against the live worktree with `git diff` would miss untracked additions.
 * The temporary index is left populated so `restoreCheckpoint` can reuse it
 * for the safety snapshot without hashing the worktree a second time.
 */
async function previewCheckpointRestoreWithIndex(
  cwd: string,
  commitOid: string,
  tempIndexPath: string
): Promise<CheckpointRestorePreview | null> {
  const previewOptions = {
    env: checkpointEnvironment(tempIndexPath),
    timeoutMs: CHECKPOINT_GIT_TIMEOUT_MS,
  }
  {
    const currentTree = await writeWorktreeTree(cwd, tempIndexPath, {
      gitOptions: previewOptions,
      alreadySeeded: false,
    })
    if (!currentTree) return null
    const input = { cwd }

    // checkpoint -> current. An "A" (added going forward) is a file that
    // exists now and not in the checkpoint, i.e. one `clean` would delete.
    const { stdout } = await gitRun(input.cwd, [
      "diff-tree",
      "-r",
      "--name-status",
      "-z",
      "--no-renames",
      commitOid,
      currentTree,
    ])
    const fields = stdout.split("\0").filter(Boolean)
    const modified: string[] = []
    const removed: string[] = []
    let truncated = false
    for (let index = 0; index + 1 < fields.length; index += 2) {
      const status = fields[index]?.[0]
      const filePath = fields[index + 1]
      if (!status || !filePath) continue
      if (modified.length + removed.length >= RESTORE_PREVIEW_MAX_PATHS) {
        truncated = true
        break
      }
      if (status === "A") removed.push(filePath)
      else modified.push(filePath)
    }
    return { modified, removed, truncated }
  }
}

async function resolveRestoreCommit(
  input: RestoreCheckpointInput
): Promise<string | null> {
  const checkpointRef = await assertValidCheckpointRef(
    input.cwd,
    input.checkpointRef
  )
  const commitOid = await resolveCheckpointCommit(input.cwd, checkpointRef)
  if (commitOid) return commitOid
  return input.fallbackToHead === true
    ? await resolveHeadCommit(input.cwd)
    : null
}

export interface RestoreCheckpointResult {
  readonly restored: boolean
  /**
   * Ref holding tracked and nonignored files before restore. Excluded files
   * stay untouched; restore refuses to overwrite them. `null` when the safety
   * snapshot could not be captured and no restore ran.
   */
  readonly safetyRef: string | null
  readonly preview: CheckpointRestorePreview | null
}

export async function restoreCheckpoint(
  input: RestoreCheckpointInput
): Promise<RestoreCheckpointResult> {
  const commitOid = await resolveRestoreCommit(input)
  if (!commitOid) {
    return { restored: false, safetyRef: null, preview: null }
  }

  // Nothing consumes safety refs after their undo window, so they would
  // otherwise accumulate one commit per restore forever.
  await pruneRestoreSafetyRefs(input.cwd).catch((error) => {
    logger.warn(
      {
        cwd: input.cwd,
        err: error instanceof Error ? error.message : String(error),
      },
      "checkpoint restore: could not prune old pre-restore safety refs"
    )
  })

  // What is about to be lost, captured before anything is mutated. The
  // preview leaves its temporary index at the worktree state; the safety
  // snapshot below reuses it so the worktree is hashed once, not twice.
  const tempIndexPath = await allocateRestoreIndexPath(input.cwd)
  let preview: CheckpointRestorePreview | null = null
  let previewIndexReady = false
  try {
    preview = await previewCheckpointRestoreWithIndex(
      input.cwd,
      commitOid,
      tempIndexPath
    )
    previewIndexReady = true
  } catch (error) {
    // A surviving Git process may still hold this index or its lock. Stop
    // before cleanup or a fallback snapshot can race that process.
    if (isSurvivorError(error)) throw error
    preview = null
    removeTemporaryIndex(tempIndexPath)
  }

  // Snapshot the current tracked and nonignored files before any mutation.
  // Restore deletes only paths in that snapshot and leaves excluded files alone.
  const safetyRef = `${RESTORE_SAFETY_REFS_PREFIX}/${randomUUID()}`
  const verifiedSafetyRef = validateRestoreSafetyRef(safetyRef)
  let keepTemporaryIndex = false
  try {
    await captureWorktreeSnapshotToRef(input.cwd, verifiedSafetyRef, {
      ...(previewIndexReady ? { reuseIndexPath: tempIndexPath } : {}),
      restoreTargetCommit: commitOid,
    })
    const { stdout } = await gitRun(input.cwd, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${verifiedSafetyRef}^{commit}`,
    ])
    if (!stdout.trim()) {
      throw new Error("pre-restore snapshot ref is empty")
    }
  } catch (error) {
    keepTemporaryIndex = isSurvivorError(error)
    return { restored: false, safetyRef: null, preview }
  } finally {
    if (previewIndexReady && !keepTemporaryIndex) {
      removeTemporaryIndex(tempIndexPath)
    }
  }

  await restoreSnapshotWorktree(input.cwd, commitOid, verifiedSafetyRef)
  invalidateWorktreeSnapshotCache(input.cwd)
  await invalidateStatusCache(input.cwd)
  return { restored: true, safetyRef: verifiedSafetyRef, preview }
}

/**
 * Pre-restore safety refs older than this are pruned. A week comfortably
 * covers "I restored the wrong checkpoint yesterday" while keeping the
 * repository from growing a commit per restore indefinitely.
 */
export const RESTORE_SAFETY_REF_RETENTION_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Delete pre-restore safety refs whose snapshot commit is older than the
 * retention window. Runs before every restore and during thread checkpoint
 * cleanup; returns how many refs were removed.
 */
export async function pruneRestoreSafetyRefs(
  cwd: string,
  options: { readonly now?: number; readonly retentionMs?: number } = {}
): Promise<number> {
  const now = options.now ?? Date.now()
  const retentionMs = options.retentionMs ?? RESTORE_SAFETY_REF_RETENTION_MS
  const cutoffSeconds = Math.floor((now - retentionMs) / 1000)
  const { stdout } = await gitRun(cwd, [
    "for-each-ref",
    "--format=%(refname)%00%(committerdate:unix)",
    `${RESTORE_SAFETY_REFS_PREFIX}/`,
  ])
  const stale: string[] = []
  for (const line of stdout.split("\n")) {
    const [ref, dateRaw] = line.trim().split("\0")
    if (!ref || !dateRaw) continue
    const committedAt = Number.parseInt(dateRaw, 10)
    if (!Number.isFinite(committedAt) || committedAt > cutoffSeconds) continue
    stale.push(validateRestoreSafetyRef(ref))
  }
  if (stale.length === 0) return 0
  await gitRun(cwd, ["update-ref", "--stdin"], {
    input: [
      "start",
      ...stale.map((ref) => `delete ${ref}`),
      "prepare",
      "commit",
      "",
    ].join("\n"),
  })
  return stale.length
}

/**
 * Undo a restore using the pre-restore snapshot. Its first parent records the
 * snapshot that restore applied; only paths in that manifest may be removed.
 * Older parentless safety refs require manual recovery rather than guessing
 * which currently untracked files the previous restore created.
 */
export async function undoCheckpointRestore(input: {
  cwd: string
  safetyRef: string
}): Promise<boolean> {
  const safetyRef = validateRestoreSafetyRef(input.safetyRef)
  await gitRun(input.cwd, ["check-ref-format", safetyRef])
  let commitOid: string
  try {
    const { stdout } = await gitRun(input.cwd, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${safetyRef}^{commit}`,
    ])
    commitOid = stdout.trim()
  } catch {
    return false
  }
  if (!commitOid) return false

  let restoreTarget: string
  try {
    const { stdout } = await gitRun(input.cwd, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${commitOid}^`,
    ])
    restoreTarget = stdout.trim()
  } catch (error) {
    if (!isMissingRevisionError(error)) throw error
    throw new HttpError(
      409,
      "This older restore has no deletion manifest. Recover files from its safety ref manually.",
      "checkpoint_restore_manifest_missing"
    )
  }
  await restoreSnapshotWorktree(input.cwd, commitOid, restoreTarget)
  invalidateWorktreeSnapshotCache(input.cwd)
  await invalidateStatusCache(input.cwd)
  return true
}

/**
 * The temporary index is the deletion manifest: only paths in currentSnapshot
 * may disappear. A changed .gitignore must never broaden it.
 * Callers hold the workspace recovery fence throughout snapshot and restore.
 */
async function restoreSnapshotWorktree(
  cwd: string,
  targetCommit: string,
  currentSnapshot: string
): Promise<void> {
  const tempIndexPath = await allocateRestoreIndexPath(cwd)
  const gitOptions = {
    env: checkpointEnvironment(tempIndexPath),
    timeoutMs: CHECKPOINT_GIT_TIMEOUT_MS,
  }
  let keepTemporaryIndex = false
  try {
    await gitRun(cwd, ["read-tree", currentSnapshot], gitOptions)
    // Git restore can overwrite files absent from the manifest, including
    // ignored data. Refuse all such collisions and directory/file changes.
    const { stdout: unprotected } = await gitRun(
      cwd,
      ["ls-files", "--others", "--directory", "--full-name", "-z"],
      gitOptions
    )
    if (unprotected) {
      const { stdout: target } = await gitRun(cwd, [
        "ls-tree",
        "-r",
        "--name-only",
        "--full-name",
        "-z",
        targetCommit,
        "--",
        ".",
      ])
      const key = (file: string) =>
        process.platform === "win32" ? file.toLowerCase() : file
      const targetPaths = new Set(target.split("\0").filter(Boolean).map(key))
      const targetDirectories = new Set<string>()
      for (const file of targetPaths) {
        for (
          let parent = path.posix.dirname(file);
          parent !== ".";
          parent = path.posix.dirname(parent)
        ) {
          targetDirectories.add(parent)
        }
      }
      for (const file of unprotected.split("\0").filter(Boolean)) {
        const unprotectedPath = key(file.replace(/\/$/, ""))
        let collision =
          targetPaths.has(unprotectedPath) ||
          targetDirectories.has(unprotectedPath)
        for (
          let parent = path.posix.dirname(unprotectedPath);
          !collision && parent !== ".";
          parent = path.posix.dirname(parent)
        ) {
          collision = targetPaths.has(parent)
        }
        if (collision) {
          throw new HttpError(
            409,
            `Checkpoint restore would overwrite '${file}', which is absent from its deletion manifest. Move it out of the way before retrying.`,
            "checkpoint_restore_unprotected_path"
          )
        }
      }
    }
    await gitRun(
      cwd,
      [
        "restore",
        "--source",
        targetCommit,
        "--worktree",
        "--staged",
        "--",
        ".",
      ],
      gitOptions
    ).catch((error: unknown) => {
      // Git refuses "." when neither side has a file: nothing to restore.
      if (!/pathspec '\.' did not match any file/.test(String(error))) {
        throw error
      }
    })
    await gitRun(cwd, ["reset", "--quiet", "--", "."])
  } catch (error) {
    keepTemporaryIndex = isSurvivorError(error)
    throw error
  } finally {
    if (!keepTemporaryIndex) removeTemporaryIndex(tempIndexPath)
  }
}

export async function diffCheckpoints(
  input: DiffCheckpointsInput
): Promise<DisplayDiffResult> {
  const fromCheckpointRef = await assertValidCheckpointRef(
    input.cwd,
    input.fromCheckpointRef
  )
  const toCheckpointRef = await assertValidCheckpointRef(
    input.cwd,
    input.toCheckpointRef
  )
  let fromRevision = fromCheckpointRef
  if (input.fallbackFromToHead === true) {
    fromRevision =
      (await resolveCheckpointCommit(input.cwd, fromCheckpointRef)) ??
      (await resolveHeadCommit(input.cwd)) ??
      ""
    if (!fromRevision) {
      throw new Error("Checkpoint ref is unavailable for diff operation.")
    }
  }

  if (
    !input.fallbackFromToHead &&
    (await checkpointsHaveIdenticalTree(
      input.cwd,
      fromCheckpointRef,
      toCheckpointRef
    ))
  ) {
    return boundDisplayDiff("")
  }

  const { stdout } = await gitRun(input.cwd, [
    "diff",
    "--patch",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    ...((input.ignoreWhitespace ?? true) ? ["--ignore-all-space"] : []),
    `${fromRevision}^{commit}`,
    `${toCheckpointRef}^{commit}`,
  ])
  // Same ceiling as diff(): the renderer mounts every line it receives.
  return boundDisplayDiff(stdout)
}

/**
 * Bounded fallback for checkpoint patches that exceed the full diff output
 * ceiling. `--numstat -z --no-renames` keeps filenames unambiguous while
 * avoiding file contents; the exact before/after states remain available in
 * the retained checkpoint refs.
 */
export async function summarizeCheckpointDiff(
  input: DiffCheckpointsInput
): Promise<CheckpointDiffSummary> {
  const fromCheckpointRef = await assertValidCheckpointRef(
    input.cwd,
    input.fromCheckpointRef
  )
  const toCheckpointRef = await assertValidCheckpointRef(
    input.cwd,
    input.toCheckpointRef
  )
  let fromRevision = fromCheckpointRef
  if (input.fallbackFromToHead === true) {
    fromRevision =
      (await resolveCheckpointCommit(input.cwd, fromCheckpointRef)) ??
      (await resolveHeadCommit(input.cwd)) ??
      ""
    if (!fromRevision) {
      throw new Error("Checkpoint ref is unavailable for diff operation.")
    }
  }

  if (
    !input.fallbackFromToHead &&
    (await checkpointsHaveIdenticalTree(
      input.cwd,
      fromCheckpointRef,
      toCheckpointRef
    ))
  ) {
    return { files: [], totalFiles: 0, filesTruncated: false }
  }

  const { stdout } = await gitRun(
    input.cwd,
    [
      "diff",
      "--numstat",
      "--no-renames",
      "-z",
      ...((input.ignoreWhitespace ?? true) ? ["--ignore-all-space"] : []),
      `${fromRevision}^{commit}`,
      `${toCheckpointRef}^{commit}`,
    ],
    { timeoutMs: CHECKPOINT_GIT_TIMEOUT_MS }
  )
  return parseCheckpointNumstatSummary(stdout)
}

export function parseCheckpointNumstatSummary(
  output: string
): CheckpointDiffSummary {
  const summaries: TurnDiffFileSummary[] = []
  // Account for the surrounding JSON array. Per-entry JSON sizes include
  // escaped path characters, so the retained summary remains byte-bounded
  // even for legal but unusually long filenames.
  let summaryBytes = 2
  let totalFiles = 0
  for (const record of output.split("\0")) {
    if (!record) continue
    const firstTab = record.indexOf("\t")
    const secondTab = firstTab >= 0 ? record.indexOf("\t", firstTab + 1) : -1
    if (firstTab < 0 || secondTab < 0) continue
    const additions = parseNumstatCount(record.slice(0, firstTab))
    const deletions = parseNumstatCount(record.slice(firstTab + 1, secondTab))
    const filePath = record.slice(secondTab + 1)
    if (!filePath) continue
    totalFiles += 1
    if (summaries.length >= CHECKPOINT_DIFF_SUMMARY_MAX_FILES) continue
    const summary = {
      path: filePath,
      additions,
      deletions,
    }
    const serializedSummary = JSON.stringify(summary)
    const nextSummaryBytes =
      Buffer.byteLength(serializedSummary, "utf8") +
      (summaries.length > 0 ? 1 : 0)
    if (summaryBytes + nextSummaryBytes > CHECKPOINT_DIFF_SUMMARY_MAX_BYTES) {
      continue
    }
    summaries.push(summary)
    summaryBytes += nextSummaryBytes
  }
  return {
    files: summaries.sort((left, right) => left.path.localeCompare(right.path)),
    totalFiles,
    filesTruncated: totalFiles > summaries.length,
  }
}

function parseNumstatCount(value: string): number {
  if (value === "-") return 0
  const parsed = Number.parseInt(value, 10)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0
}

export async function deleteCheckpointRefs(input: {
  cwd: string
  checkpointRefs: string[]
}): Promise<void> {
  // Validate the complete set before mutating anything. The namespace/ref
  // validator rejects whitespace and control characters, so the validated
  // values are also safe for update-ref's line protocol.
  const checkpointRefs = [
    ...new Set(
      input.checkpointRefs.map((value) => validateCheckpointRef(value))
    ),
  ]
  const failures: Error[] = []
  const batchSize = 512
  for (let offset = 0; offset < checkpointRefs.length; offset += batchSize) {
    const batch = checkpointRefs.slice(offset, offset + batchSize)
    try {
      await gitRun(input.cwd, ["update-ref", "--stdin"], {
        input: [
          "start",
          ...batch.map((checkpointRef) => `delete ${checkpointRef}`),
          "prepare",
          "commit",
          "",
        ].join("\n"),
      })
    } catch (error) {
      failures.push(
        new Error(
          `Failed to delete checkpoint ref batch ${offset / batchSize + 1} (${batch.length} refs): ${
            error instanceof Error ? error.message : String(error)
          }`,
          { cause: error }
        )
      )
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(
      failures,
      "One or more checkpoint refs could not be deleted."
    )
  }
}

/**
 * Remove every hidden checkpoint ref owned by one thread, including orphaned
 * baseline refs that may not have reached the SQLite read model. Used only
 * after the thread's provider/turn teardown gates have been acquired.
 */
export async function deleteThreadCheckpointRefs(
  cwd: string,
  threadId: string
): Promise<number> {
  if (!(await isRepo(cwd)).is_repo) return 0
  await pruneRestoreSafetyRefs(cwd).catch((error) => {
    logger.warn(
      { cwd, err: error instanceof Error ? error.message : String(error) },
      "thread checkpoint cleanup: could not prune old pre-restore safety refs"
    )
  })
  const firstRef = checkpointRefForThreadTurn(threadId, 0)
  const prefix = firstRef.replace(/\/turn\/0$/, "/turn")
  const { stdout } = await gitRun(cwd, [
    "for-each-ref",
    "--format=%(refname)",
    prefix,
  ])
  const checkpointRefs = Array.from(
    new Set(
      stdout
        .split("\n")
        .map((candidate) => candidate.trim())
        .filter((candidate) => candidate.startsWith(`${prefix}/`))
    )
  )
  if (checkpointRefs.length === 0) return 0
  await deleteCheckpointRefs({ cwd, checkpointRefs })
  return checkpointRefs.length
}

async function resolveCheckpointCommit(
  cwd: string,
  checkpointRef: string
): Promise<string | null> {
  const cleanCheckpointRef = await assertValidCheckpointRef(cwd, checkpointRef)
  try {
    const { stdout } = await gitRun(cwd, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${cleanCheckpointRef}^{commit}`,
    ])
    const sha = stdout.trim()
    return sha || null
  } catch (error) {
    if (isMissingRevisionError(error)) return null
    throw error
  }
}

function fsRmFileQuiet(filePath: string): void {
  try {
    fs.rmSync(filePath, { force: true })
  } catch {
    // Best-effort cleanup only.
  }
}
