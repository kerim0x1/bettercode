import fs from "node:fs"
import os from "node:os"
import path from "node:path"

/**
 * Trusted resolver for Cursor's agent CLI binary.
 *
 * The provider used to default to the bare command `agent`, which is not a
 * Cursor-specific name: on a machine with xAI's Grok Build installed, `agent`
 * resolves to `~/.grok/bin/agent.exe` instead. Probing it would run a foreign
 * coding agent with piped stdio — the same failure mode that once turned app
 * start into a process storm (see `GrokBinaryResolution`), and it also made
 * Cursor report "not installed" on machines where it was installed fine.
 *
 * Resolution is filesystem-only — nothing here spawns a process:
 *
 *  1. An explicit user-configured path is trusted when it points at a file.
 *  2. Cursor's installer locations are trusted.
 *  3. `cursor-agent` found on PATH is trusted: the name is vendor-specific.
 *  4. A bare `agent` on PATH is trusted ONLY when its shim text provably
 *     belongs to Cursor. Anything else — notably Grok's `agent` — is rejected.
 */
export interface ResolvedCursorBinary {
  readonly binaryPath: string
  readonly source: "config" | "cursor-home" | "path" | "path-shim"
}

/** The unambiguous, vendor-prefixed name the Cursor installer ships. */
export const CURSOR_BINARY_NAME = "cursor-agent"
/** The legacy bare name; usable only after shim verification. */
const AMBIGUOUS_BINARY_NAME = "agent"

const CURSOR_PACKAGE_MARKER = /cursor-agent|@cursor[\\/]+|cursor\.com/i
const NUL_BYTE = String.fromCharCode(0)

function isWindows(): boolean {
  return process.platform === "win32"
}

function executableNames(base: string): string[] {
  return isWindows()
    ? [`${base}.exe`, `${base}.cmd`, `${base}.ps1`, base]
    : [base]
}

/**
 * Directories the Cursor CLI installer writes to. `~/.local/bin` is the
 * documented target of `curl https://cursor.com/install | bash`.
 */
function cursorHomeDirectories(): string[] {
  const home = os.homedir()
  const directories = [
    path.join(home, ".local", "bin"),
    path.join(home, ".cursor", "bin"),
  ]
  if (isWindows()) {
    const localAppData = process.env.LOCALAPPDATA
    if (localAppData) {
      directories.push(
        path.join(localAppData, "Programs", "cursor-agent"),
        path.join(localAppData, "Programs", "cursor-agent", "bin"),
        path.join(localAppData, "cursor-agent"),
        path.join(localAppData, "cursor-agent", "bin")
      )
    }
  }
  return directories
}

function pathDirectories(): string[] {
  return (process.env.PATH ?? "").split(isWindows() ? ";" : ":").filter(Boolean)
}

const CURSOR_BINARY_CACHE_TTL_MS = 5 * 60_000
const CURSOR_BINARY_NEGATIVE_TTL_MS = 30_000
const cursorBinaryCache = new Map<
  string,
  { readonly expiresAt: number; readonly resolved: ResolvedCursorBinary | null }
>()

function cursorBinaryCacheKey(explicit: string | undefined): string {
  return `${explicit ?? ""}\0${os.homedir()}\0${process.env.LOCALAPPDATA ?? ""}\0${process.env.PATH ?? ""}`
}

function cacheCursorBinary(
  key: string,
  resolved: ResolvedCursorBinary | null
): ResolvedCursorBinary | null {
  if (resolved === null && process.env.VITEST === "true") return null
  if (cursorBinaryCache.size >= 32) cursorBinaryCache.clear()
  cursorBinaryCache.set(key, {
    expiresAt:
      Date.now() +
      (resolved ? CURSOR_BINARY_CACHE_TTL_MS : CURSOR_BINARY_NEGATIVE_TTL_MS),
    resolved,
  })
  return resolved
}

export function resolveCursorBinary(
  configuredPath?: string | null
): ResolvedCursorBinary | null {
  const explicit = configuredPath?.trim()
  const key = cursorBinaryCacheKey(explicit)
  const cached = cursorBinaryCache.get(key)
  if (cached && Date.now() < cached.expiresAt) {
    if (!cached.resolved) return null
    if (isRegularFile(cached.resolved.binaryPath)) return cached.resolved
    cursorBinaryCache.delete(key)
  }
  if (
    explicit &&
    explicit !== AMBIGUOUS_BINARY_NAME &&
    explicit !== CURSOR_BINARY_NAME
  ) {
    // A relative path would be resolved again from the workspace cwd at spawn
    // time. Accept only an absolute file, the same rule the Grok resolver uses.
    if (path.isAbsolute(explicit) && isRegularFile(explicit)) {
      return cacheCursorBinary(key, {
        binaryPath: path.resolve(explicit),
        source: "config",
      })
    }
    return cacheCursorBinary(key, null)
  }

  for (const directory of cursorHomeDirectories()) {
    for (const name of executableNames(CURSOR_BINARY_NAME)) {
      const candidate = path.join(directory, name)
      if (isRegularFile(candidate)) {
        return cacheCursorBinary(key, {
          binaryPath: path.resolve(candidate),
          source: "cursor-home",
        })
      }
    }
  }

  for (const directory of pathDirectories()) {
    for (const name of executableNames(CURSOR_BINARY_NAME)) {
      const candidate = path.join(directory, name)
      if (isRegularFile(candidate)) {
        return cacheCursorBinary(key, {
          binaryPath: path.resolve(candidate),
          source: "path",
        })
      }
    }
  }

  return cacheCursorBinary(key, verifiedAmbiguousShim())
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

export async function resolveCursorBinaryAsync(
  configuredPath?: string | null
): Promise<ResolvedCursorBinary | null> {
  const explicit = configuredPath?.trim()
  const key = cursorBinaryCacheKey(explicit)
  const cached = cursorBinaryCache.get(key)
  if (cached && Date.now() < cached.expiresAt) {
    if (!cached.resolved) return null
    if (await isRegularFileAsync(cached.resolved.binaryPath)) {
      return cached.resolved
    }
    cursorBinaryCache.delete(key)
  }
  if (
    explicit &&
    explicit !== AMBIGUOUS_BINARY_NAME &&
    explicit !== CURSOR_BINARY_NAME
  ) {
    if (path.isAbsolute(explicit) && (await isRegularFileAsync(explicit))) {
      return cacheCursorBinary(key, {
        binaryPath: path.resolve(explicit),
        source: "config",
      })
    }
    return cacheCursorBinary(key, null)
  }

  const vendorNames = executableNames(CURSOR_BINARY_NAME)
  const homeMatch = await firstExistingCandidateAsync(
    cursorHomeDirectories(),
    vendorNames
  )
  if (homeMatch) {
    return cacheCursorBinary(key, {
      binaryPath: path.resolve(homeMatch),
      source: "cursor-home",
    })
  }

  const pathMatch = await firstExistingCandidateAsync(
    pathDirectories(),
    vendorNames
  )
  if (pathMatch) {
    return cacheCursorBinary(key, {
      binaryPath: path.resolve(pathMatch),
      source: "path",
    })
  }

  return cacheCursorBinary(key, await verifiedAmbiguousShimAsync())
}

/**
 * The first `agent` on PATH decides, exactly as the shell would. If it does
 * not belong to Cursor we return null rather than scanning on, so we never run
 * a different binary than the user's own shell would.
 */
function verifiedAmbiguousShim(): ResolvedCursorBinary | null {
  for (const directory of pathDirectories()) {
    for (const name of executableNames(AMBIGUOUS_BINARY_NAME)) {
      const candidate = path.join(directory, name)
      if (!isRegularFile(candidate)) continue
      return isVerifiedCursorShim(candidate)
        ? { binaryPath: path.resolve(candidate), source: "path-shim" }
        : null
    }
  }
  return null
}

async function verifiedAmbiguousShimAsync(): Promise<ResolvedCursorBinary | null> {
  const candidate = await firstExistingCandidateAsync(
    pathDirectories(),
    executableNames(AMBIGUOUS_BINARY_NAME)
  )
  if (!candidate) return null
  return (await isVerifiedCursorShimAsync(candidate))
    ? { binaryPath: path.resolve(candidate), source: "path-shim" }
    : null
}

/**
 * Shims are small text scripts naming the package they launch. Compiled
 * executables contain NUL bytes in their first 4 KiB and cannot be inspected,
 * so they are rejected — only a vendor-named file may be a native binary.
 */
function isVerifiedCursorShim(shimPath: string): boolean {
  const text = readHead(shimPath)
  if (text === null || text.includes(NUL_BYTE)) return false
  return CURSOR_PACKAGE_MARKER.test(text)
}

async function isVerifiedCursorShimAsync(shimPath: string): Promise<boolean> {
  const text = await readHeadAsync(shimPath)
  if (text === null || text.includes(NUL_BYTE)) return false
  return CURSOR_PACKAGE_MARKER.test(text)
}

function readHead(filePath: string): string | null {
  try {
    const fd = fs.openSync(filePath, "r")
    try {
      const buffer = Buffer.alloc(4096)
      const bytes = fs.readSync(fd, buffer, 0, buffer.length, 0)
      return buffer.subarray(0, bytes).toString("utf8")
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return null
  }
}

async function readHeadAsync(filePath: string): Promise<string | null> {
  let handle: fs.promises.FileHandle | null = null
  try {
    handle = await fs.promises.open(filePath, "r")
    const buffer = Buffer.alloc(4096)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    return buffer.subarray(0, bytesRead).toString("utf8")
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => undefined)
  }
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
