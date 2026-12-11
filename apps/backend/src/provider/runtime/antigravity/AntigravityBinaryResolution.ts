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

export function resolveAntigravityBinary(
  configuredPath?: string | null
): ResolvedAntigravityBinary | null {
  const explicit = configuredPath?.trim()
  if (explicit && explicit !== ANTIGRAVITY_BINARY_NAME) {
    if (path.isAbsolute(explicit) && isRegularFile(explicit)) {
      return { binaryPath: path.resolve(explicit), source: "config" }
    }
    return null
  }

  const names = executableNames(ANTIGRAVITY_BINARY_NAME)
  for (const directory of antigravityHomeDirectories()) {
    for (const name of names) {
      const candidate = path.join(directory, name)
      if (isRegularFile(candidate)) {
        return {
          binaryPath: path.resolve(candidate),
          source: "antigravity-home",
        }
      }
    }
  }

  for (const directory of pathDirectories()) {
    for (const name of names) {
      const candidate = path.join(directory, name)
      if (isRegularFile(candidate)) {
        return { binaryPath: path.resolve(candidate), source: "path" }
      }
    }
  }

  return null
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

const ANTIGRAVITY_BINARY_CACHE_TTL_MS = 15_000
const antigravityBinaryCache = new Map<
  string,
  { readonly expiresAt: number; readonly resolved: ResolvedAntigravityBinary }
>()

export async function resolveAntigravityBinaryAsync(
  configuredPath?: string | null
): Promise<ResolvedAntigravityBinary | null> {
  const explicit = configuredPath?.trim()
  const cacheKey = `${explicit ?? ""}\0${process.env.LOCALAPPDATA ?? ""}\0${process.env.PATH ?? ""}`
  const cached = antigravityBinaryCache.get(cacheKey)
  if (cached && Date.now() < cached.expiresAt) {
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

  if (resolved) {
    if (antigravityBinaryCache.size >= 16) antigravityBinaryCache.clear()
    antigravityBinaryCache.set(cacheKey, {
      expiresAt: Date.now() + ANTIGRAVITY_BINARY_CACHE_TTL_MS,
      resolved,
    })
  }
  return resolved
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
