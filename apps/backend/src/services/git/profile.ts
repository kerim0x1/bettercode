/**
 * The user's git identity for commit attribution.
 */

import fs from "node:fs"
import { gitRun } from "./process"

const GIT_PROFILE_TIMEOUT_MS = 3_000

export interface GitUserProfile {
  name: string | null
  email: string | null
  githubUser: string | null
}

const GITHUB_HANDLE_RE = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/i

const GITHUB_NOREPLY_EMAIL_RE =
  /^(?:\d+\+)?([a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38})@users\.noreply\.github\.com$/i

function normalizeGitProfileValue(value: string): string | null {
  const withoutControlCharacters = Array.from(value, (character) => {
    const codePoint = character.codePointAt(0) ?? 0
    return codePoint <= 0x1f || codePoint === 0x7f ? " " : character
  }).join("")
  const normalized = withoutControlCharacters.trim().replace(/\s+/g, " ")
  return normalized.length > 0 ? normalized.slice(0, 1_024) : null
}

async function readGitProfileConfig(cwd: string): Promise<{
  readonly name: string | null
  readonly email: string | null
  readonly githubUser: string | null
}> {
  let name: string | null = null
  let email: string | null = null
  let githubUser: string | null = null
  try {
    const { stdout } = await gitRun(
      cwd,
      [
        "config",
        "--get-regexp",
        "--null",
        "^(user\\.name|user\\.email|github\\.user)$",
      ],
      { timeoutMs: GIT_PROFILE_TIMEOUT_MS }
    )
    for (const entry of stdout.split("\0")) {
      if (!entry) continue
      const newline = entry.indexOf("\n")
      if (newline <= 0) continue
      const key = entry.slice(0, newline).toLowerCase()
      const value = normalizeGitProfileValue(entry.slice(newline + 1))
      if (key === "user.name") name = value
      else if (key === "user.email") email = value
      else if (key === "github.user") githubUser = value
    }
  } catch {
    // Exit code 1 means none of the keys are set. Profile metadata is optional,
    // so a missing key must not make the entire startup request fail.
  }
  return { name, email, githubUser }
}

async function profileWorkingDirectory(cwd?: string | null): Promise<string> {
  const candidate = cwd?.trim()
  if (!candidate) return process.cwd()
  try {
    return (await fs.promises.stat(candidate)).isDirectory()
      ? candidate
      : process.cwd()
  } catch {
    return process.cwd()
  }
}

const GIT_PROFILE_CACHE_TTL_MS = 60_000
const GIT_PROFILE_CACHE_CAPACITY = 256
const profileCache = new Map<
  string,
  { checkedAt: number; promise: Promise<GitUserProfile> }
>()

function trimProfileCache(): void {
  while (profileCache.size > GIT_PROFILE_CACHE_CAPACITY) {
    const first = profileCache.keys().next().value
    if (!first) break
    profileCache.delete(first)
  }
}

/**
 * Read the effective Git identity for a workspace without going through the
 * general-purpose shell endpoint. Local repository config therefore correctly
 * overrides the user's global config, while an absent local value naturally
 * falls back to the global Git setting.
 */
export async function userProfile(
  cwd?: string | null
): Promise<GitUserProfile> {
  const effectiveCwd = await profileWorkingDirectory(cwd)
  const now = Date.now()
  const cached = profileCache.get(effectiveCwd)
  if (cached && now - cached.checkedAt < GIT_PROFILE_CACHE_TTL_MS) {
    return cached.promise
  }

  const promise = readGitProfileConfig(effectiveCwd)
    .then(({ name, email, githubUser: configuredGithubUser }) => {
      const explicitGithubUser =
        configuredGithubUser && GITHUB_HANDLE_RE.test(configuredGithubUser)
          ? configuredGithubUser
          : null
      const noreplyGithubUser =
        email?.match(GITHUB_NOREPLY_EMAIL_RE)?.[1] ?? null
      const nameGithubUser = name && GITHUB_HANDLE_RE.test(name) ? name : null

      return {
        name,
        email,
        githubUser: explicitGithubUser ?? noreplyGithubUser ?? nameGithubUser,
      }
    })
    .catch((error) => {
      if (profileCache.get(effectiveCwd)?.promise === promise) {
        profileCache.delete(effectiveCwd)
      }
      throw error
    })

  profileCache.set(effectiveCwd, { checkedAt: now, promise })
  trimProfileCache()
  return promise
}
