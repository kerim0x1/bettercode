import fs from "node:fs"
import os from "node:os"
import path from "node:path"

/**
 * Trusted filesystem-only resolver for Google's Antigravity CLI (`agy`).
 *
 * Resolution never spawns a child process:
 *  1. An explicit, user-configured absolute file path is trusted as-is.
 *  2. Antigravity's canonical installer directories are checked first
 *     (`%LOCALAPPDATA%\agy\bin` on Windows; `~/.local/bin`, `~/.agy/bin`,
 *     and Homebrew locations on macOS/Linux).
 *  3. `agy` found on `PATH` is trusted: the binary name is vendor-specific.
 */
export interface ResolvedAntigravityBinary {
  readonly binaryPath: string
  readonly source: "config" | "antigravity-home" | "path"
}

export const ANTIGRAVITY_BINARY_NAME = "agy"

function isWindows(): boolean {
  return process.platform === "win32"
}

function executableNames(base: string): string[] {
  return isWindows()
    ? [`${base}.exe`, `${base}.cmd`, `${base}.ps1`, base]
    : [base]
}

function antigravityHomeDirectories(): string[] {
  const home = os.homedir()
  const directories: string[] = []
  if (isWindows()) {
    const localAppData = process.env.LOCALAPPDATA
    if (localAppData) {
      directories.push(
        path.join(localAppData, "agy", "bin"),
        path.join(localAppData, "Programs", "agy", "bin")
      )
    }
    directories.push(
      path.join(home, ".local", "bin"),
      path.join(home, ".agy", "bin")
    )
    return directories
  }
  directories.push(
    path.join(home, ".local", "bin"),
    path.join(home, ".agy", "bin")
  )
  if (process.platform === "darwin") {
    directories.push("/opt/homebrew/bin", "/usr/local/bin")
  }
  return directories
}

function pathDirectories(): string[] {
  return (process.env.PATH ?? "").split(isWindows() ? ";" : ":").filter(Boolean)
}

const ANTIGRAVITY_BINARY_CACHE_TTL_MS = 5 * 60_000
const ANTIGRAVITY_BINARY_NEGATIVE_TTL_MS = 30_000
const antigravityBinaryCache = new Map<
  string,
  {
    readonly expiresAt: number
    readonly resolved: ResolvedAntigravityBinary | null
  }
>()

function antigravityBinaryCacheKey(explicit: string | undefined): string {
  return `${explicit ?? ""}\0${os.homedir()}\0${process.env.LOCALAPPDATA ?? ""}\0${process.env.PATH ?? ""}`
}

function cacheAntigravityBinary(
  key: string,
  resolved: ResolvedAntigravityBinary | null
): ResolvedAntigravityBinary | null {
  if (resolved === null && process.env.VITEST === "true") return null
  if (antigravityBinaryCache.size >= 32) antigravityBinaryCache.clear()
  antigravityBinaryCache.set(key, {
    expiresAt:
      Date.now() +
      (resolved
        ? ANTIGRAVITY_BINARY_CACHE_TTL_MS
        : ANTIGRAVITY_BINARY_NEGATIVE_TTL_MS),
    resolved,
  })
  return resolved
}

export function resolveAntigravityBinary(
  configuredPath?: string | null
): ResolvedAntigravityBinary | null {
  const explicit = configuredPath?.trim()
  const key = antigravityBinaryCacheKey(explicit)
  const cached = antigravityBinaryCache.get(key)
  if (cached && Date.now() < cached.expiresAt) {
    if (!cached.resolved) return null
    if (isRegularFile(cached.resolved.binaryPath)) return cached.resolved
    antigravityBinaryCache.delete(key)
  }
  if (explicit && explicit !== ANTIGRAVITY_BINARY_NAME) {
    if (path.isAbsolute(explicit) && isRegularFile(explicit)) {
      return cacheAntigravityBinary(key, {
        binaryPath: path.resolve(explicit),
        source: "config",
      })
    }
    return cacheAntigravityBinary(key, null)
  }

  const names = executableNames(ANTIGRAVITY_BINARY_NAME)
  for (const directory of antigravityHomeDirectories()) {
    for (const name of names) {
      const candidate = path.join(directory, name)
      if (isRegularFile(candidate)) {
        return cacheAntigravityBinary(key, {
          binaryPath: path.resolve(candidate),
          source: "antigravity-home",
        })
      }
    }
  }

  for (const directory of pathDirectories()) {
    for (const name of names) {
      const candidate = path.join(directory, name)
      if (isRegularFile(candidate)) {
        return cacheAntigravityBinary(key, {
          binaryPath: path.resolve(candidate),
          source: "path",
        })
      }
    }
  }

  return cacheAntigravityBinary(key, null)
}

async function firstExistingCandidateAsync(
  directories: ReadonlyArray<string>,
  names: ReadonlyArray<string>
): Promise<string | null> {
  const candidates: string[] = []
  for (const directory of directories) {
    for (const name of names) {
      candidates.push(path.join(directory, name))
    }
  }
  if (candidates.length === 0) return null
  const checks = await Promise.all(candidates.map(isRegularFileAsync))
  const firstIdx = checks.indexOf(true)
  return firstIdx === -1 ? null : candidates[firstIdx]!
}

export async function resolveAntigravityBinaryAsync(
  configuredPath?: string | null
): Promise<ResolvedAntigravityBinary | null> {
  const explicit = configuredPath?.trim()
  const cacheKey = antigravityBinaryCacheKey(explicit)
  const cached = antigravityBinaryCache.get(cacheKey)
  if (cached && Date.now() < cached.expiresAt) {
    if (!cached.resolved) return null
    if (await isRegularFileAsync(cached.resolved.binaryPath)) {
      return cached.resolved
    }
    antigravityBinaryCache.delete(cacheKey)
  }

  let resolved: ResolvedAntigravityBinary | null = null
  if (explicit && explicit !== ANTIGRAVITY_BINARY_NAME) {
    if (path.isAbsolute(explicit) && (await isRegularFileAsync(explicit))) {
      resolved = { binaryPath: path.resolve(explicit), source: "config" }
    }
  } else {
    const names = executableNames(ANTIGRAVITY_BINARY_NAME)
    const homeMatch = await firstExistingCandidateAsync(
      antigravityHomeDirectories(),
      names
    )
    if (homeMatch) {
      resolved = {
        binaryPath: path.resolve(homeMatch),
        source: "antigravity-home",
      }
    } else {
      const pathMatch = await firstExistingCandidateAsync(
        pathDirectories(),
        names
      )
      if (pathMatch) {
        resolved = { binaryPath: path.resolve(pathMatch), source: "path" }
      }
    }
  }

  return cacheAntigravityBinary(cacheKey, resolved)
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

async function isRegularFileAsync(filePath: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(filePath)).isFile()
  } catch {
    return false
  }
}
