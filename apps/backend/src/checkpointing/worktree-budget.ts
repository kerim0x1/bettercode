import { lstat } from "node:fs/promises"
import path from "node:path"
import { gitRun } from "../services/git"

// Guard automatic snapshots on very large worktrees (multi-GB game/asset repos
// or >50k files). Check the same pathspec as the snapshot, including untracked
// files while respecting ignores, bounded by a short timeout so huge trees
// fail open instead of blocking a turn for minutes.
const MAX_BYTES = 1024 ** 3
const MAX_PATHS = 50_000
const STAT_CONCURRENCY = 32
const LS_FILES_TIMEOUT_MS = 5_000

export async function exceedsAutomaticCheckpointBudget(
  cwd: string
): Promise<boolean> {
  let stdout: string
  try {
    const listing = await gitRun(
      cwd,
      [
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        ".",
      ],
      { timeoutMs: LS_FILES_TIMEOUT_MS }
    )
    stdout = listing.stdout
  } catch (error) {
    // Never swallow a process that may still be running.
    if (
      error instanceof Error &&
      !("survivor" in error && error.survivor) &&
      (("outputExceeded" in error && error.outputExceeded === true) ||
        ("killed" in error && error.killed === true))
    ) {
      return true
    }
    throw error
  }
  const paths = stdout.split("\0", MAX_PATHS + 2)
  if (paths.at(-1) === "") paths.pop()
  if (paths.length > MAX_PATHS) return true
  let bytes = 0
  for (let i = 0; i < paths.length; i += STAT_CONCURRENCY) {
    const sizes = await Promise.all(
      paths.slice(i, i + STAT_CONCURRENCY).map(async (relative) => {
        // Never follow symlinks to count bytes outside the worktree.
        // A missing/unreadable file is handled by the real capture.
        const fileStat = await lstat(path.join(cwd, relative)).catch(() => null)
        return fileStat?.isFile() ? fileStat.size : 0
      })
    )
    for (const size of sizes) bytes += size
    if (bytes > MAX_BYTES) return true
  }
  return false
}
