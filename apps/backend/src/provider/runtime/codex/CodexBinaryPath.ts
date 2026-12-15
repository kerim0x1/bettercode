import fs from "node:fs"
import path from "node:path"
import { resolveExecutableOnPath } from "../../../security/executablePath"

/**
 * The Codex executable to launch, as an absolute path whenever one exists.
 *
 * A configured path wins; the bare default `codex` becomes the executable
 * Electron found (macOS, where Finder supplies a minimal PATH) or the one on
 * PATH. Codex runs with the workspace as cwd, usually through `cmd.exe /c`
 * on Windows, and both libuv and cmd look in the cwd before PATH for a bare
 * name, so a `codex.cmd` committed to a repository would otherwise run.
 * When nothing is found the bare name is returned and the launch fails as
 * before; cmd-wrapped launches also carry `NoDefaultCurrentDirectoryInExePath`
 * (see sanitizedChildEnvironment), so even then the cwd is not searched.
 */
const CODEX_BINARY_CACHE_TTL_MS = 5 * 60_000
const codexBinaryCache = new Map<
  string,
  { readonly expiresAt: number; readonly resolved: string }
>()

export function codexBinaryPath(configuredPath?: string | null): string {
  const configured = configuredPath?.trim()
  const fromHost = process.env.BETTERC0DE_CODEX_CLI_PATH?.trim() ?? ""
  const cacheKey = `${configured ?? ""}\0${fromHost}\0${process.env.PATH ?? ""}`
  const cached = codexBinaryCache.get(cacheKey)
  if (cached && Date.now() < cached.expiresAt) {
    if (!path.isAbsolute(cached.resolved) || fs.existsSync(cached.resolved)) {
      return cached.resolved
    }
    codexBinaryCache.delete(cacheKey)
  }

  let resolved: string
  if (configured && configured !== "codex") {
    resolved = isBareCommandName(configured)
      ? (resolveExecutableOnPath(configured, { allowScripts: true }) ??
        configured)
      : configured
  } else if (fromHost) {
    resolved = fromHost
  } else {
    resolved =
      resolveExecutableOnPath("codex", { allowScripts: true }) ?? "codex"
  }

  if (path.isAbsolute(resolved)) {
    if (codexBinaryCache.size >= 16) codexBinaryCache.clear()
    codexBinaryCache.set(cacheKey, {
      expiresAt: Date.now() + CODEX_BINARY_CACHE_TTL_MS,
      resolved,
    })
  }
  return resolved
}

function isBareCommandName(value: string): boolean {
  return !/[\\/]/.test(value) && !path.isAbsolute(value)
}

/** npm's Codex launcher uses /usr/bin/env node; keep its Node visible on macOS. */
export function codexProcessEnvironment(
  binaryPath: string,
  env: NodeJS.ProcessEnv
): NodeJS.ProcessEnv {
  if (process.platform !== "darwin" || !path.isAbsolute(binaryPath)) return env
  const dirs = [
    path.dirname(binaryPath),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ].filter((dir) => {
    try {
      fs.accessSync(path.join(dir, "node"), fs.constants.X_OK)
      return true
    } catch {
      return false
    }
  })
  if (dirs.length === 0) return env
  return {
    ...env,
    PATH: [
      ...new Set([
        ...(env.PATH ?? process.env.PATH ?? "")
          .split(path.delimiter)
          .filter(Boolean),
        ...dirs,
      ]),
    ].join(path.delimiter),
  }
}
