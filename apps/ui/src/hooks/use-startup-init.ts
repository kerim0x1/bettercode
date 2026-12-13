import { useEffect, useState } from "react"
import { ensureAppearanceLoaded } from "@/lib/appearance-store"
import { usePluginStore } from "@/lib/plugin-store"
import { ensurePreferencesLoaded } from "@/lib/preferences-store"
import { useSettingsStore } from "@/lib/settings-store"
import { useUserIdentityStore } from "@/lib/user-identity-store"
import { gitUserProfile } from "@/services/backend/gitApi"
import { isOfflineDemo } from "@/services/backend/runtime"

/**
 * Startup initialization for persisted state + local git user info.
 *
 * On mount:
 *  - Loads plugin store (async — plugins are enumerated from disk).
 *  - Loads appearance + preferences stores (sync — just reads localStorage).
 *  - Fetches the effective Git identity through the dedicated read-only
 *    backend endpoint. Repository-local config overrides global config.
 *
 * Returns the two git-derived strings as `{ gitUserName, gitHubUser }` —
 * both default to empty strings so the caller can use them directly in
 * `||` fallback chains without null-checks. The same identity goes to
 * `useUserIdentityStore`, which labels the user's messages in the chat.
 */
const GIT_PROFILE_CLIENT_TTL_MS = 60_000
const gitProfileClientCache = new Map<
  string,
  { checkedAt: number; displayName: string; githubUser: string }
>()
const gitProfileClientInFlight = new Map<
  string,
  Promise<{ displayName: string; githubUser: string }>
>()

function loadGitProfileCached(
  gitCwd?: string | null
): Promise<{ displayName: string; githubUser: string }> {
  const key = gitCwd?.trim() || "__default__"
  const cached = gitProfileClientCache.get(key)
  if (cached && Date.now() - cached.checkedAt < GIT_PROFILE_CLIENT_TTL_MS) {
    return Promise.resolve({
      displayName: cached.displayName,
      githubUser: cached.githubUser,
    })
  }
  const existing = gitProfileClientInFlight.get(key)
  if (existing) return existing
  const promise = gitUserProfile(gitCwd)
    .then((profile) => {
      const githubUser = profile.githubUser?.trim() ?? ""
      const displayName =
        profile.name?.trim() ||
        githubUser ||
        profile.email?.split("@")[0]?.trim() ||
        ""
      const result = { displayName, githubUser }
      gitProfileClientCache.set(key, { checkedAt: Date.now(), ...result })
      return result
    })
    .finally(() => {
      gitProfileClientInFlight.delete(key)
    })
  gitProfileClientInFlight.set(key, promise)
  return promise
}

function applyIdentityIfChanged(displayName: string, githubUser: string): void {
  const current = useUserIdentityStore.getState()
  if (current.name === displayName && current.githubUser === githubUser) return
  current.setIdentity({ name: displayName, githubUser })
}

export function useStartupInit(gitCwd?: string | null) {
  useEffect(() => {
    usePluginStore
      .getState()
      .init()
      .catch(() => {
        console.warn("Failed to initialize plugin store")
      })
  }, [])
  useEffect(() => {
    if (isOfflineDemo()) return
    // Hydrate persisted settings (chat folders, pins, snoozes, archived chats)
    // on app startup so sidebar state never starts empty until Settings opens.
    void useSettingsStore.getState().init()
  }, [])
  useEffect(() => {
    ensureAppearanceLoaded()
  }, [])
  useEffect(() => {
    ensurePreferencesLoaded()
  }, [])

  const cacheKey = gitCwd?.trim() || "__default__"
  const initialCached = gitProfileClientCache.get(cacheKey)
  const [gitUserName, setGitUserName] = useState(
    initialCached?.displayName ?? ""
  )
  const [gitHubUser, setGitHubUser] = useState(initialCached?.githubUser ?? "")

  useEffect(() => {
    if (isOfflineDemo()) return
    let cancelled = false

    void loadGitProfileCached(gitCwd)
      .then(({ displayName, githubUser }) => {
        if (cancelled) return
        setGitUserName((prev) => (prev === displayName ? prev : displayName))
        setGitHubUser((prev) => (prev === githubUser ? prev : githubUser))
        applyIdentityIfChanged(displayName, githubUser)
      })
      .catch(() => {
        if (cancelled) return
        setGitUserName((prev) => (prev === "" ? prev : ""))
        setGitHubUser((prev) => (prev === "" ? prev : ""))
        applyIdentityIfChanged("", "")
      })

    return () => {
      cancelled = true
    }
  }, [gitCwd])

  return { gitUserName, gitHubUser }
}
