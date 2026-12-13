import { useEffect, useRef, useState } from "react"
import { canManageRuntimeConfig } from "@/lib/runtime-config"
import { checkoutKey } from "@/lib/checkout-path"
import { gitListBranches, isGitRepo } from "@/services/backend/gitApi"

type Path = string | undefined | null
type Branches = ReadonlyMap<string, string>
type Read = Promise<string | undefined>
const inflight = new Map<string, Read>()

async function currentBranch(cwd: string) {
  try {
    if (!(await isGitRepo(cwd))) return
    const branch = (await gitListBranches(cwd)).current.trim()
    return branch && branch !== "HEAD" ? branch : undefined
  } catch {
    // Older chats can refer to folders that have moved or are no longer registered.
    return undefined
  }
}

function readBranch(key: string, cwd: string) {
  const running = inflight.get(key)
  if (running) return running
  const read = currentBranch(cwd).finally(() => {
    if (inflight.get(key) === read) inflight.delete(key)
  })
  inflight.set(key, read)
  return read
}

// Callers pass only visible, explicitly registered project/worktree paths.
// Keep resolved branches available while a user types in a search field.
// A single lookup is shared across mounted surfaces, with no background polling.
export function useCheckoutBranches(
  paths: readonly Path[] | ((known: Branches) => readonly Path[]),
  revision = 0
): Branches {
  const desktop = canManageRuntimeConfig()
  const [branches, setBranches] = useState(new Map<string, string>())
  const requests = useRef(new Map<string, Read | null>())

  useEffect(() => {
    const seen = new Map<string, Read | null>()
    requests.current = seen
    if (!desktop) {
      setBranches((previous) => (previous.size ? new Map() : previous))
      return
    }
    function invalidate(event: Event) {
      const detail = (event as CustomEvent<{ cwd?: string; kind?: string }>)
        .detail
      if (
        detail?.kind &&
        !["init", "checkout", "worktree", "pull", "commit"].includes(
          detail.kind
        )
      )
        return
      const key = checkoutKey(detail?.cwd)
      if (!seen.delete(key)) return
      inflight.delete(key)
      // Re-evaluate the visible set with its previous labels intact. A search
      // can match only the current branch, so clearing it would hide the row
      // and prevent the replacement read from ever starting.
      setBranches((previous) => new Map(previous))
    }
    window.addEventListener("betterc0de:git-mutated", invalidate)
    window.addEventListener("betterc0de:workspace-turn-finished", invalidate)
    return () => {
      seen.clear()
      window.removeEventListener("betterc0de:git-mutated", invalidate)
      window.removeEventListener(
        "betterc0de:workspace-turn-finished",
        invalidate
      )
    }
  }, [desktop, revision])

  useEffect(() => {
    if (!desktop) return
    const seen = requests.current
    let pending = 0
    for (const read of seen.values()) if (read) pending++
    const visible = typeof paths === "function" ? paths(branches) : paths
    for (const path of visible) {
      if (pending >= 3) break
      const cwd = path?.trim()
      if (!cwd || !/^(?:[a-z]:[\\/]|\/(?![\\/]))/i.test(cwd)) continue
      const key = checkoutKey(cwd)
      if (seen.has(key)) continue
      const read = readBranch(key, cwd)
      seen.set(key, read)
      pending++
      void read.then((branch) => {
        if (seen.get(key) !== read) return
        seen.set(key, null)
        // Empty means checked and unavailable. It supersedes any stale cached
        // checkout name and advances the queue without another Git request.
        setBranches((previous) => {
          const next = new Map(previous)
          next.set(key, branch ?? "")
          return next
        })
      })
    }
  }, [desktop, paths, revision, branches])
  return branches
}
