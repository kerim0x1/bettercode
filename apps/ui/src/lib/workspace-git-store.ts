import { useCallback, useEffect, useSyncExternalStore } from "react"
import type { GitStatus } from "@betterc0de/schema"
import {
  gitDiff,
  gitListBranches,
  gitStatus,
  isGitRepo,
} from "@/services/backend/gitApi"
import {
  parseDiffStats,
  type FileDiffStats,
} from "@/components/git-panel/git-panel-utils"
import { countDiffTotals } from "@/lib/diff-totals"
import { onBackendReady } from "@/services/backend/runtime"
import { normalizeWorkspaceGitKey } from "@/lib/checkout-path"

export { normalizeWorkspaceGitKey }

export interface WorkspaceDiffStats {
  readonly additions: number
  readonly deletions: number
  readonly byFile: Record<string, FileDiffStats>
  readonly truncated: boolean
}

export interface WorkspaceBranchesSnapshot {
  readonly branches: string[]
  readonly current: string
}

export interface WorkspaceGitSnapshot {
  readonly cwd: string | null
  readonly isRepo: boolean | null
  readonly status: GitStatus | null
  readonly diffStats: WorkspaceDiffStats | null
  readonly branches: WorkspaceBranchesSnapshot | null
  readonly loading: boolean
  readonly branchesLoading: boolean
  readonly error: string | null
  readonly updatedAt: number
}

const POLL_INTERVAL_MS = 6_000
const MAX_ERROR_BACKOFF_MS = 60_000
const STALE_ON_FOCUS_MS = 1_500
const PREFETCH_FRESH_MS = 4_000
const BRANCHES_STALE_MS = 10_000
const FILE_CHANGE_DEBOUNCE_MS = 250
const MAX_IDLE_WORKSPACES = 16

const EMPTY_DIFF_STATS: WorkspaceDiffStats = {
  additions: 0,
  deletions: 0,
  byFile: {},
  truncated: false,
}

const NULL_SNAPSHOT: WorkspaceGitSnapshot = {
  cwd: null,
  isRepo: null,
  status: null,
  diffStats: null,
  branches: null,
  loading: false,
  branchesLoading: false,
  error: null,
  updatedAt: 0,
}

const LOADING_SNAPSHOT: WorkspaceGitSnapshot = {
  ...NULL_SNAPSHOT,
  loading: true,
}

type Listener = { readonly notify: () => void }

interface WorkspaceGitEntry {
  readonly key: string
  cwd: string
  snapshot: WorkspaceGitSnapshot
  readonly listeners: Set<Listener>
  diffStatsConsumers: number
  inFlight: Promise<void> | null
  requestedDiffStats: boolean
  diffInFlight: Promise<void> | null
  branchesInFlight: Promise<WorkspaceBranchesSnapshot | null> | null
  branchesUpdatedAt: number
  revision: number
  diffRevision: number
  pollTimer: ReturnType<typeof setInterval> | null
  debounceTimer: ReturnType<typeof setTimeout> | null
  lastTouchedAt: number
  consecutiveErrors: number
  nextPollAllowedAt: number
}

const entries = new Map<string, WorkspaceGitEntry>()
let globalEventsAttached = false

/** True when `candidatePath` equals `workspaceKey` or sits inside it on a segment boundary. */
export function isPathInWorkspace(
  workspaceKey: string,
  candidatePath: string | null | undefined
): boolean {
  const candidateKey = normalizeWorkspaceGitKey(candidatePath)
  if (!candidateKey) return false
  if (candidateKey === workspaceKey) return true
  const prefix = workspaceKey.endsWith("/") ? workspaceKey : `${workspaceKey}/`
  return candidateKey.startsWith(prefix)
}

function isDocumentVisible(): boolean {
  if (typeof document === "undefined") return true
  return document.visibilityState !== "hidden"
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function sameGitStatus(a: GitStatus | null, b: GitStatus | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.branch === b.branch &&
    a.is_clean === b.is_clean &&
    a.ahead === b.ahead &&
    a.behind === b.behind &&
    a.upstream === b.upstream &&
    sameStringArray(a.staged, b.staged) &&
    sameStringArray(a.modified, b.modified) &&
    sameStringArray(a.untracked, b.untracked)
  )
}

function sameDiffStats(
  a: WorkspaceDiffStats | null,
  b: WorkspaceDiffStats | null
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (
    a.additions !== b.additions ||
    a.deletions !== b.deletions ||
    a.truncated !== b.truncated
  ) {
    return false
  }
  const aKeys = Object.keys(a.byFile)
  const bKeys = Object.keys(b.byFile)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    const av = a.byFile[key]
    const bv = b.byFile[key]
    if (!bv || av.additions !== bv.additions || av.deletions !== bv.deletions) {
      return false
    }
  }
  return true
}

function sameBranches(
  a: WorkspaceBranchesSnapshot | null,
  b: WorkspaceBranchesSnapshot | null
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.current === b.current && sameStringArray(a.branches, b.branches)
}

function emit(entry: WorkspaceGitEntry): void {
  for (const listener of [...entry.listeners]) {
    listener.notify()
  }
}

function updateSnapshot(
  entry: WorkspaceGitEntry,
  patch: Partial<WorkspaceGitSnapshot>
): void {
  const prev = entry.snapshot
  const nextStatus =
    patch.status !== undefined
      ? sameGitStatus(prev.status, patch.status)
        ? prev.status
        : patch.status
      : prev.status
  const nextDiffStats =
    patch.diffStats !== undefined
      ? sameDiffStats(prev.diffStats, patch.diffStats)
        ? prev.diffStats
        : patch.diffStats
      : prev.diffStats
  const nextBranches =
    patch.branches !== undefined
      ? sameBranches(prev.branches, patch.branches)
        ? prev.branches
        : patch.branches
      : prev.branches

  const next: WorkspaceGitSnapshot = {
    cwd: patch.cwd !== undefined ? patch.cwd : prev.cwd,
    isRepo: patch.isRepo !== undefined ? patch.isRepo : prev.isRepo,
    status: nextStatus,
    diffStats: nextDiffStats,
    branches: nextBranches,
    loading: patch.loading !== undefined ? patch.loading : prev.loading,
    branchesLoading:
      patch.branchesLoading !== undefined
        ? patch.branchesLoading
        : prev.branchesLoading,
    error: patch.error !== undefined ? patch.error : prev.error,
    updatedAt: patch.updatedAt !== undefined ? patch.updatedAt : prev.updatedAt,
  }

  if (
    next.cwd === prev.cwd &&
    next.isRepo === prev.isRepo &&
    next.status === prev.status &&
    next.diffStats === prev.diffStats &&
    next.branches === prev.branches &&
    next.loading === prev.loading &&
    next.branchesLoading === prev.branchesLoading &&
    next.error === prev.error
  ) {
    // Still bump updatedAt internally without triggering subscriber re-renders.
    entry.snapshot = { ...prev, updatedAt: next.updatedAt }
    return
  }

  entry.snapshot = next
  emit(entry)
}

function pruneIdleEntries(): void {
  const idle: WorkspaceGitEntry[] = []
  for (const entry of entries.values()) {
    if (entry.listeners.size === 0 && !entry.inFlight && !entry.diffInFlight) {
      idle.push(entry)
    }
  }
  if (idle.length <= MAX_IDLE_WORKSPACES) return
  idle.sort((a, b) => a.lastTouchedAt - b.lastTouchedAt)
  const excess = idle.length - MAX_IDLE_WORKSPACES
  for (let i = 0; i < excess; i += 1) {
    const victim = idle[i]!
    stopEntryTimers(victim)
    entries.delete(victim.key)
  }
}

function getOrCreateEntry(cwd: string): WorkspaceGitEntry | null {
  const key = normalizeWorkspaceGitKey(cwd)
  if (!key) return null
  const existing = entries.get(key)
  if (existing) {
    existing.cwd = cwd.trim()
    existing.lastTouchedAt = Date.now()
    return existing
  }
  const entry: WorkspaceGitEntry = {
    key,
    cwd: cwd.trim(),
    snapshot: {
      ...NULL_SNAPSHOT,
      cwd: cwd.trim(),
      loading: true,
    },
    listeners: new Set(),
    diffStatsConsumers: 0,
    inFlight: null,
    requestedDiffStats: false,
    diffInFlight: null,
    branchesInFlight: null,
    branchesUpdatedAt: 0,
    revision: 0,
    diffRevision: 0,
    pollTimer: null,
    debounceTimer: null,
    lastTouchedAt: Date.now(),
    consecutiveErrors: 0,
    nextPollAllowedAt: 0,
  }
  entries.set(key, entry)
  pruneIdleEntries()
  return entry
}

function stopEntryTimers(entry: WorkspaceGitEntry): void {
  if (entry.pollTimer !== null) {
    clearInterval(entry.pollTimer)
    entry.pollTimer = null
  }
  if (entry.debounceTimer !== null) {
    clearTimeout(entry.debounceTimer)
    entry.debounceTimer = null
  }
}

function startPolling(entry: WorkspaceGitEntry): void {
  if (entry.pollTimer !== null || entry.listeners.size === 0) return
  if (!isDocumentVisible()) return
  entry.pollTimer = setInterval(() => {
    if (entry.listeners.size === 0 || !isDocumentVisible()) {
      stopEntryTimers(entry)
      return
    }
    if (Date.now() < entry.nextPollAllowedAt) return
    void refreshEntry(entry, {
      force: false,
      includeDiffStats: entry.diffStatsConsumers > 0,
    })
  }, POLL_INTERVAL_MS)
}

function invalidateBranches(entry: WorkspaceGitEntry): void {
  entry.branchesUpdatedAt = 0
  entry.branchesInFlight = null
  if (entry.snapshot.branchesLoading) {
    updateSnapshot(entry, { branchesLoading: false })
  }
}

function discardPendingDiff(entry: WorkspaceGitEntry): void {
  entry.diffRevision += 1
  entry.diffInFlight = null
}

function discardPendingStatus(entry: WorkspaceGitEntry): void {
  entry.revision += 1
  entry.inFlight = null
  discardPendingDiff(entry)
}

function scheduleDebouncedRefresh(entry: WorkspaceGitEntry): void {
  if (entry.listeners.size === 0) {
    discardPendingStatus(entry)
    entry.snapshot = { ...entry.snapshot, updatedAt: 0 }
    return
  }
  if (entry.debounceTimer !== null) {
    clearTimeout(entry.debounceTimer)
  }
  entry.debounceTimer = setTimeout(() => {
    entry.debounceTimer = null
    if (entry.listeners.size === 0) return
    void refreshEntry(entry, {
      force: true,
      includeDiffStats: entry.diffStatsConsumers > 0,
    })
  }, FILE_CHANGE_DEBOUNCE_MS)
}

function readWorkspaceDiffStats(
  text: string,
  truncated: boolean
): WorkspaceDiffStats {
  // An older sidecar ignores the requested format and returns a patch.
  if (!text.includes("\0")) {
    return { ...countDiffTotals(text), byFile: parseDiffStats(text), truncated }
  }
  const byFile: Record<string, FileDiffStats> = Object.create(null)
  let additions = 0
  let deletions = 0
  const records = text.split("\0")
  for (let i = 0; i < records.length - 1; i++) {
    const row = records[i]
    // Split only the numeric columns. A file name may contain tabs or LF.
    const first = row.indexOf("\t")
    const second = row.indexOf("\t", first + 1)
    if (first < 1 || second <= first + 1) continue
    let path = row.slice(second + 1)
    if (!path) {
      // -z emits a separate old and new name for a rename or copy.
      i += 2
      if (i >= records.length - 1) break
      path = records[i]
    }
    // Git uses a pair of dashes for a binary file.
    const added = Number(row.slice(0, first)) || 0
    const removed = Number(row.slice(first + 1, second)) || 0
    byFile[path] = { additions: added, deletions: removed }
    additions += added
    deletions += removed
  }
  return { additions, deletions, byFile, truncated }
}

function loadDiffStatsForEntry(
  entry: WorkspaceGitEntry,
  status: GitStatus | null,
  force = false
): Promise<void> {
  if (!status || status.modified.length === 0) {
    discardPendingDiff(entry)
    updateSnapshot(entry, { diffStats: EMPTY_DIFF_STATS })
    return Promise.resolve()
  }
  if (entry.diffInFlight && !force) return entry.diffInFlight
  const diffReq = ++entry.diffRevision
  const run = gitDiff(entry.cwd, "numstat")
    .then((result) => {
      if (diffReq !== entry.diffRevision) return
      updateSnapshot(entry, {
        diffStats: readWorkspaceDiffStats(result.diffText, result.truncated),
      })
    })
    .catch(() => {
      // Diff stats are supplementary; keep last-known stats on transient error.
    })
    .finally(() => {
      if (entry.diffInFlight === run) {
        entry.diffInFlight = null
      }
    })
  entry.diffInFlight = run
  return run
}

function refreshEntry(
  entry: WorkspaceGitEntry,
  options: {
    force?: boolean
    includeDiffStats?: boolean
    recheckRepo?: boolean
  } = {}
): Promise<void> {
  const {
    force = false,
    includeDiffStats = entry.diffStatsConsumers > 0,
    recheckRepo = false,
  } = options
  entry.lastTouchedAt = Date.now()
  if (entry.inFlight && !force) {
    // A Git panel may subscribe while a hover prefetch is still resolving.
    // The pending status request should fetch the diff exactly once.
    entry.requestedDiffStats ||= includeDiffStats
    return entry.inFlight
  }

  entry.requestedDiffStats = includeDiffStats
  if (force) discardPendingDiff(entry)
  const requestId = ++entry.revision
  const run = (async () => {
    try {
      let nextStatus: GitStatus | null = null
      let nextIsRepo: boolean

      // Skip the extra `/git/is-repo` round-trip whenever this workspace is
      // already known to be a Git repo; fall back to `isGitRepo` if status fails.
      if (entry.snapshot.isRepo === true && !recheckRepo) {
        try {
          nextStatus = await gitStatus(entry.cwd)
          nextIsRepo = true
        } catch (statusErr) {
          if (requestId !== entry.revision) return
          const stillRepo = await isGitRepo(entry.cwd).catch(() => null)
          if (requestId !== entry.revision) return
          if (stillRepo === false) {
            discardPendingDiff(entry)
            invalidateBranches(entry)
            updateSnapshot(entry, {
              isRepo: false,
              status: null,
              diffStats: null,
              branches: null,
              loading: false,
              error: null,
              updatedAt: Date.now(),
            })
            return
          }
          throw statusErr
        }
      } else {
        const repo = await isGitRepo(entry.cwd)
        if (requestId !== entry.revision) return
        nextIsRepo = repo
        if (!repo) {
          discardPendingDiff(entry)
          invalidateBranches(entry)
          updateSnapshot(entry, {
            isRepo: false,
            status: null,
            diffStats: null,
            branches: null,
            loading: false,
            error: null,
            updatedAt: Date.now(),
          })
          return
        }
        nextStatus = await gitStatus(entry.cwd)
      }

      if (requestId !== entry.revision) return
      const previousBranch = entry.snapshot.status?.branch
      if (
        previousBranch !== undefined &&
        nextStatus &&
        previousBranch !== nextStatus.branch
      ) {
        // Branch switched externally — mark cached branch list stale.
        invalidateBranches(entry)
      }

      const clean = nextStatus.modified.length === 0
      if (clean) discardPendingDiff(entry)

      entry.consecutiveErrors = 0
      entry.nextPollAllowedAt = 0
      updateSnapshot(entry, {
        isRepo: nextIsRepo,
        status: nextStatus,
        diffStats: clean
          ? EMPTY_DIFF_STATS
          : entry.requestedDiffStats && previousBranch === nextStatus.branch
            ? undefined
            : null,
        loading: false,
        error: null,
        updatedAt: Date.now(),
      })

      if (entry.requestedDiffStats && !clean && requestId === entry.revision) {
        await loadDiffStatsForEntry(entry, nextStatus, force)
      }
    } catch (error) {
      if (requestId !== entry.revision) return
      entry.consecutiveErrors += 1
      const backoffMs = Math.min(
        MAX_ERROR_BACKOFF_MS,
        POLL_INTERVAL_MS * 2 ** Math.min(entry.consecutiveErrors - 1, 4)
      )
      entry.nextPollAllowedAt = Date.now() + backoffMs
      updateSnapshot(entry, {
        loading: false,
        error: error instanceof Error ? error.message : String(error),
        updatedAt: Date.now(),
      })
    } finally {
      if (requestId === entry.revision) {
        entry.inFlight = null
      }
    }
  })()

  entry.inFlight = run
  return run
}

function handleVisibilityChange(): void {
  if (isDocumentVisible()) {
    const now = Date.now()
    for (const entry of entries.values()) {
      if (entry.listeners.size === 0) continue
      startPolling(entry)
      if (
        entry.snapshot.error ||
        now - entry.snapshot.updatedAt >= STALE_ON_FOCUS_MS
      ) {
        void refreshEntry(entry, {
          force: false,
          includeDiffStats: entry.diffStatsConsumers > 0,
        })
      }
    }
  } else {
    for (const entry of entries.values()) {
      stopEntryTimers(entry)
    }
  }
}

function handleWindowFocus(): void {
  if (!isDocumentVisible()) return
  const now = Date.now()
  for (const entry of entries.values()) {
    if (entry.listeners.size === 0) continue
    if (
      entry.snapshot.error ||
      now - entry.snapshot.updatedAt >= STALE_ON_FOCUS_MS
    ) {
      void refreshEntry(entry, {
        force: false,
        includeDiffStats: entry.diffStatsConsumers > 0,
      })
    }
  }
}

function handleFileChangedEvent(event: Event): void {
  const detail = (event as CustomEvent<{ path?: string; projectPath?: string }>)
    .detail
  const changedPath = detail?.path || detail?.projectPath || ""
  for (const entry of entries.values()) {
    if (
      !changedPath ||
      isPathInWorkspace(entry.key, detail?.projectPath) ||
      isPathInWorkspace(entry.key, detail?.path)
    ) {
      scheduleDebouncedRefresh(entry)
    }
  }
}

function handleGitCommitEvent(event: Event): void {
  const detail = (event as CustomEvent<{ cwd?: string }>).detail
  if (detail?.cwd) {
    invalidateWorkspaceGit(detail.cwd, { branches: true })
  }
}

function handleGitMutatedEvent(event: Event): void {
  const detail = (
    event as CustomEvent<{
      cwd?: string
      kind?: string
      status?: GitStatus
    }>
  ).detail
  const cwd = detail?.cwd
  if (!cwd) return
  const entry = getOrCreateEntry(cwd)
  if (!entry) return

  if (detail.status) {
    discardPendingStatus(entry)
    invalidateBranches(entry)
    updateSnapshot(entry, {
      isRepo: true,
      status: detail.status,
      diffStats: detail.status.modified.length === 0 ? EMPTY_DIFF_STATS : null,
      loading: false,
      error: null,
      updatedAt: Date.now(),
    })
    if (entry.diffStatsConsumers > 0 && detail.status.modified.length > 0) {
      void loadDiffStatsForEntry(entry, detail.status, true)
    }
    return
  }

  const affectsBranches =
    detail.kind === "checkout" ||
    detail.kind === "init" ||
    detail.kind === "commit" ||
    detail.kind === "pull" ||
    detail.kind === "worktree"
  invalidateWorkspaceGit(cwd, {
    branches: affectsBranches,
    recheckRepo: detail.kind === "init",
  })
}

function handleTurnFinishedEvent(event: Event): void {
  const detail = (event as CustomEvent<{ cwd?: string }>).detail
  if (detail?.cwd) {
    invalidateWorkspaceGit(detail.cwd, { branches: true })
  }
}

function ensureGlobalEvents(): void {
  if (globalEventsAttached || typeof window === "undefined") return
  globalEventsAttached = true
  onBackendReady(() => {
    // A restart invalidates requests from the old sidecar. A first "ready"
    // can also arrive while initial requests are waiting for the port.
    for (const entry of entries.values()) {
      if (entry.snapshot.loading && entry.inFlight) continue
      entry.consecutiveErrors = entry.nextPollAllowedAt = 0
      invalidateWorkspaceGit(entry.cwd, { branches: true, recheckRepo: true })
    }
  })
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange)
  }
  window.addEventListener("focus", handleWindowFocus)
  window.addEventListener("betterc0de:file-changed", handleFileChangedEvent)
  window.addEventListener("betterc0de:git-commit", handleGitCommitEvent)
  window.addEventListener("betterc0de:git-mutated", handleGitMutatedEvent)
  window.addEventListener(
    "betterc0de:workspace-turn-finished",
    handleTurnFinishedEvent
  )
}

/** Synchronously read the last cached snapshot for `cwd`, or null state if unseen. */
export function getWorkspaceGitSnapshot(
  cwd: string | null | undefined
): WorkspaceGitSnapshot {
  const key = normalizeWorkspaceGitKey(cwd)
  if (!key) return NULL_SNAPSHOT
  return (
    entries.get(key)?.snapshot ?? {
      ...NULL_SNAPSHOT,
      cwd: cwd?.trim() ?? null,
      loading: true,
    }
  )
}

/** Refresh a workspace's git status (and diff stats when requested). */
export function refreshWorkspaceGit(
  cwd: string | null | undefined,
  options: { force?: boolean; includeDiffStats?: boolean } = {}
): Promise<void> {
  if (!cwd) return Promise.resolve()
  const entry = getOrCreateEntry(cwd)
  if (!entry) return Promise.resolve()
  return refreshEntry(entry, options)
}

/**
 * Mark `cwd` stale and immediately refresh it if any UI surface is subscribed.
 * Call after Git mutations, worktree creation, or turn completion.
 */
export function invalidateWorkspaceGit(
  cwd: string | null | undefined,
  options: { branches?: boolean; recheckRepo?: boolean } = {}
): void {
  const key = normalizeWorkspaceGitKey(cwd)
  if (!key) return
  const entry = entries.get(key)
  if (!entry) return
  if (options.branches) {
    invalidateBranches(entry)
  }
  discardPendingStatus(entry)
  entry.snapshot = { ...entry.snapshot, updatedAt: 0 }
  if (entry.listeners.size > 0) {
    void refreshEntry(entry, {
      force: true,
      includeDiffStats: entry.diffStatsConsumers > 0,
      recheckRepo: options.recheckRepo,
    })
  }
}

/**
 * Fire-and-forget warm-up when hovering a thread in another repo or opening a
 * workspace so branch & git status render at 0ms on switch.
 */
export function prefetchWorkspaceGit(cwd: string | null | undefined): void {
  if (!cwd) return
  const entry = getOrCreateEntry(cwd)
  if (!entry) return
  if (
    entry.inFlight ||
    (entry.snapshot.error === null &&
      entry.snapshot.updatedAt > 0 &&
      Date.now() - entry.snapshot.updatedAt < PREFETCH_FRESH_MS)
  ) {
    return
  }
  void refreshEntry(entry, { force: false, includeDiffStats: false })
}

/** Load local branches with single-flight dedupe and short staleness caching. */
export function loadWorkspaceBranches(
  cwd: string | null | undefined,
  options: { force?: boolean } = {}
): Promise<WorkspaceBranchesSnapshot | null> {
  if (!cwd) return Promise.resolve(null)
  const entry = getOrCreateEntry(cwd)
  if (!entry) return Promise.resolve(null)
  const { force = false } = options
  if (entry.branchesInFlight && !force) return entry.branchesInFlight
  if (
    !force &&
    entry.snapshot.branches &&
    entry.branchesUpdatedAt > 0 &&
    Date.now() - entry.branchesUpdatedAt < BRANCHES_STALE_MS
  ) {
    return Promise.resolve(entry.snapshot.branches)
  }

  updateSnapshot(entry, { branchesLoading: true })
  const run: Promise<WorkspaceBranchesSnapshot | null> = gitListBranches(
    entry.cwd
  )
    .then((result) => {
      if (entry.branchesInFlight !== run) {
        return entry.branchesInFlight ?? entry.snapshot.branches
      }
      const next: WorkspaceBranchesSnapshot = {
        branches: result.branches,
        current: result.current,
      }
      entry.branchesUpdatedAt = Date.now()
      updateSnapshot(entry, { branches: next, branchesLoading: false })
      return next
    })
    .catch(() => {
      if (entry.branchesInFlight === run) {
        updateSnapshot(entry, { branchesLoading: false })
      }
      return entry.snapshot.branches
    })
    .finally(() => {
      if (entry.branchesInFlight === run) {
        entry.branchesInFlight = null
      }
    })
  entry.branchesInFlight = run
  return run
}

/** Reset all cached workspace git state (for tests). */
export function resetWorkspaceGitStore(): void {
  for (const entry of entries.values()) {
    stopEntryTimers(entry)
    entry.listeners.clear()
  }
  entries.clear()
}

export interface UseWorkspaceGitOptions {
  /** Pause polling & initial fetch while false (e.g. hidden tab or closed popover). */
  readonly enabled?: boolean
  /** Also maintain parsed unstaged diff totals + per-file stats (skipped at 0ms when clean). */
  readonly includeDiffStats?: boolean
}

export interface UseWorkspaceGitResult extends WorkspaceGitSnapshot {
  readonly refresh: (options?: { force?: boolean }) => Promise<void>
  readonly loadBranches: (options?: {
    force?: boolean
  }) => Promise<WorkspaceBranchesSnapshot | null>
}

export function useWorkspaceGit(
  cwd: string | null | undefined,
  options: UseWorkspaceGitOptions = {}
): UseWorkspaceGitResult {
  const { enabled = true, includeDiffStats = false } = options
  const normalizedKey = enabled ? normalizeWorkspaceGitKey(cwd) : null
  const activeCwd = enabled ? cwd?.trim() || null : null

  const subscribe = useCallback(
    (notify: () => void) => {
      if (!activeCwd || !normalizedKey) return () => {}
      ensureGlobalEvents()
      const entry = getOrCreateEntry(activeCwd)
      if (!entry) return () => {}
      const listener: Listener = { notify }
      entry.listeners.add(listener)
      if (includeDiffStats) {
        entry.diffStatsConsumers += 1
      }
      if (entry.listeners.size === 1) {
        startPolling(entry)
      }
      // Load immediately if unseen or stale; otherwise reuse cached snapshot at 0ms.
      const isStale =
        entry.snapshot.error !== null ||
        entry.snapshot.updatedAt === 0 ||
        Date.now() - entry.snapshot.updatedAt >= STALE_ON_FOCUS_MS
      if (isStale) {
        void refreshEntry(entry, {
          force: false,
          includeDiffStats: entry.diffStatsConsumers > 0,
        })
      } else if (
        includeDiffStats &&
        entry.snapshot.isRepo === true &&
        !entry.snapshot.diffStats
      ) {
        void loadDiffStatsForEntry(entry, entry.snapshot.status, false)
      }

      return () => {
        entry.listeners.delete(listener)
        if (includeDiffStats) {
          entry.diffStatsConsumers = Math.max(0, entry.diffStatsConsumers - 1)
        }
        if (entry.listeners.size === 0) {
          stopEntryTimers(entry)
          entry.lastTouchedAt = Date.now()
          pruneIdleEntries()
        }
      }
    },
    [activeCwd, normalizedKey, includeDiffStats]
  )

  const getSnapshot = useCallback((): WorkspaceGitSnapshot => {
    if (!activeCwd || !normalizedKey) return NULL_SNAPSHOT
    return entries.get(normalizedKey)?.snapshot ?? LOADING_SNAPSHOT
  }, [activeCwd, normalizedKey])

  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  // If `includeDiffStats` turns on while already mounted, warm diff stats right away.
  useEffect(() => {
    if (!activeCwd || !includeDiffStats) return
    const entry = getOrCreateEntry(activeCwd)
    if (!entry) return
    if (entry.snapshot.isRepo === true && !entry.snapshot.diffStats) {
      void loadDiffStatsForEntry(entry, entry.snapshot.status, false)
    }
  }, [activeCwd, includeDiffStats])

  const refresh = useCallback(
    (opts?: { force?: boolean }) =>
      refreshWorkspaceGit(activeCwd, {
        force: opts?.force ?? true,
        includeDiffStats,
      }),
    [activeCwd, includeDiffStats]
  )

  const loadBranches = useCallback(
    (opts?: { force?: boolean }) => loadWorkspaceBranches(activeCwd, opts),
    [activeCwd]
  )

  return {
    ...snapshot,
    refresh,
    loadBranches,
  }
}
