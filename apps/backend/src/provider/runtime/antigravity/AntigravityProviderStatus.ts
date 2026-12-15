import { spawn, type ChildProcess } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import { resolveAntigravityBinaryAsync } from "./AntigravityBinaryResolution"
import {
  buildWindowsCmdArgs,
  requiresWindowsCmdWrapper,
  resolveComSpec,
} from "../../../security/windowsCommandLine"
import { sanitizedChildEnvironment } from "../../../security/childEnvironment"
import {
  appendBoundedProcessOutput,
  createBoundedProcessOutput,
  processOutputLimitError,
} from "../BoundedProcessOutput"
import { terminateProviderChildProcessTree } from "../ChildProcessTermination"
import { windowsPowerShellPath } from "../../../services/process-termination"

const PROBE_TIMEOUT_MS = 6_000
const STATUS_CACHE_TTL_MS = 5 * 60_000
const TRANSIENT_ERROR_CACHE_TTL_MS = 60_000
const STATUS_CACHE_MAX_ENTRIES = 32

const ANTIGRAVITY_NOT_INSTALLED_MESSAGE =
  process.platform === "win32"
    ? "Antigravity CLI (`agy`) was not found. Install it via `irm https://antigravity.google/cli/install.ps1 | iex`, or set its full path in Settings → Providers."
    : "Antigravity CLI (`agy`) was not found. Install it via `curl -fsSL https://antigravity.google/cli/install.sh | bash`, or set its full path in Settings → Providers."

export interface AntigravityCommandResult {
  readonly stdout: string
  readonly stderr: string
  readonly code: number
}

export interface AntigravityProviderAuth {
  readonly status: "authenticated" | "unauthenticated" | "unknown"
  readonly type?: string
  readonly label?: string
  readonly email?: string
}

export interface AntigravityProviderStatusProbe {
  readonly installed: boolean
  readonly configured: boolean
  readonly binaryPath: string | null
  readonly version: string | null
  readonly status: "ready" | "warning" | "error"
  readonly auth: AntigravityProviderAuth
  readonly message?: string
}

const statusCache = new Map<
  string,
  { ts: number; ttlMs: number; result: AntigravityProviderStatusProbe }
>()
const versionByBinaryStat = new Map<
  string,
  { readonly mtimeMs: number; readonly size: number; readonly version: string }
>()
const statusInFlight = new Map<
  string,
  Promise<AntigravityProviderStatusProbe>
>()
const latestAuthEmailByBinary = new Map<string, string>()

let failedStatusCommand: ChildProcess | null = null
let statusCleanupInFlight: Promise<void> | null = null

export function __resetAntigravityStatusProbeStateForTests(): void {
  statusCache.clear()
  versionByBinaryStat.clear()
  statusInFlight.clear()
  latestAuthEmailByBinary.clear()
  failedStatusCommand = null
  statusCleanupInFlight = null
}

/**
 * Returns the last signed-in email observed for an Antigravity binary without
 * spawning a process (used to namespace on-disk model snapshots).
 */
export function readCachedAntigravityAuthEmail(
  binaryPath?: string | null
): string | null {
  if (binaryPath) {
    const exact = latestAuthEmailByBinary.get(binaryPath)
    if (exact) return exact
  }
  const first = latestAuthEmailByBinary.values().next()
  return first.done ? null : first.value
}

export function probeAntigravityProviderStatusAsync(input: {
  readonly binaryPath?: string | null
  readonly env?: NodeJS.ProcessEnv
  readonly refresh?: boolean
}): Promise<AntigravityProviderStatusProbe> {
  const env = sanitizedChildEnvironment(input.env ?? process.env)
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        input.binaryPath?.trim() || "",
        env.PATH ?? "",
        env.GEMINI_API_KEY ?? "",
        env.GOOGLE_API_KEY ?? "",
        env.GOOGLE_APPLICATION_CREDENTIALS ?? "",
      ])
    )
    .digest("hex")

  const cached = statusCache.get(key)
  if (
    !input.refresh &&
    !failedStatusCommand &&
    cached &&
    Date.now() - cached.ts < cached.ttlMs
  ) {
    return Promise.resolve(cached.result)
  }

  const inFlight = statusInFlight.get(key)
  if (inFlight) return inFlight

  const promise = probeAntigravityUncached({
    binaryPath: input.binaryPath,
    env,
  })
    .then((result) => {
      if (result.binaryPath && result.auth.email) {
        latestAuthEmailByBinary.set(result.binaryPath, result.auth.email)
      }
      const isTransientError =
        result.status === "error" &&
        result.installed &&
        result.auth.status !== "unauthenticated"
      if (isTransientError && failedStatusCommand) {
        statusCache.delete(key)
        return result
      }
      statusCache.delete(key)
      statusCache.set(key, {
        ts: Date.now(),
        ttlMs: isTransientError
          ? TRANSIENT_ERROR_CACHE_TTL_MS
          : STATUS_CACHE_TTL_MS,
        result,
      })
      while (statusCache.size > STATUS_CACHE_MAX_ENTRIES) {
        statusCache.delete(statusCache.keys().next().value!)
      }
      return result
    })
    .finally(() => {
      if (statusInFlight.get(key) === promise) statusInFlight.delete(key)
    })

  statusInFlight.set(key, promise)
  return promise
}

async function probeAntigravityUncached(input: {
  readonly binaryPath?: string | null
  readonly env: NodeJS.ProcessEnv
}): Promise<AntigravityProviderStatusProbe> {
  const resolved = await resolveAntigravityBinaryAsync(input.binaryPath)
  if (!resolved) {
    return {
      installed: false,
      configured: false,
      binaryPath: null,
      version: null,
      status: "error",
      auth: { status: "unknown" },
      message: ANTIGRAVITY_NOT_INSTALLED_MESSAGE,
    }
  }

  const command = resolved.binaryPath
  const binaryStat = await fs.stat(command).catch(() => null)
  const cachedVersionEntry = binaryStat
    ? versionByBinaryStat.get(command)
    : null
  const cachedVersion =
    cachedVersionEntry &&
    binaryStat &&
    cachedVersionEntry.mtimeMs === binaryStat.mtimeMs &&
    cachedVersionEntry.size === binaryStat.size
      ? cachedVersionEntry.version
      : null

  const [versionResult, loginResult] = await Promise.all([
    cachedVersion !== null
      ? Promise.resolve<AntigravityCommandResult>({
          stdout: cachedVersion,
          stderr: "",
          code: 0,
        })
      : runAntigravityCommand(command, ["--version"], {
          env: input.env,
          timeoutMs: PROBE_TIMEOUT_MS,
        }).catch(toFailedCommandResult),
    runAntigravityCommand(command, ["login", "--status"], {
      env: input.env,
      timeoutMs: PROBE_TIMEOUT_MS,
    }).catch(toFailedCommandResult),
  ])

  if (
    ("commandMissing" in versionResult && versionResult.commandMissing) ||
    ("commandMissing" in loginResult && loginResult.commandMissing)
  ) {
    return {
      installed: false,
      configured: false,
      binaryPath: null,
      version: null,
      status: "error",
      auth: { status: "unknown" },
      message: ANTIGRAVITY_NOT_INSTALLED_MESSAGE,
    }
  }

  const version = cachedVersion ?? parseAntigravityVersion(versionResult)
  if (version && binaryStat && cachedVersion === null) {
    if (versionByBinaryStat.size >= 16) versionByBinaryStat.clear()
    versionByBinaryStat.set(command, {
      mtimeMs: binaryStat.mtimeMs,
      size: binaryStat.size,
      version,
    })
  }
  const parsedLogin = parseAntigravityLoginStatus(loginResult, input.env)

  return {
    installed: true,
    configured: parsedLogin.configured,
    binaryPath: command,
    version,
    status: parsedLogin.status,
    auth: parsedLogin.auth,
    ...(parsedLogin.message ? { message: parsedLogin.message } : {}),
  }
}

export function parseAntigravityVersion(
  result: AntigravityCommandResult
): string | null {
  if (result.code !== 0) return null
  const combined = `${result.stdout}\n${result.stderr}`
  return /(\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?)/i.exec(combined)?.[1] ?? null
}

export function parseAntigravityLoginStatus(
  result: AntigravityCommandResult,
  env: NodeJS.ProcessEnv = {}
): {
  readonly configured: boolean
  readonly status: "ready" | "warning" | "error"
  readonly auth: AntigravityProviderAuth
  readonly message?: string
} {
  const combined = stripAnsi(`${result.stdout}\n${result.stderr}`).trim()
  if (result.code === 0) {
    // `agy login --status` prints e.g.:
    //   Signed in as user@example.com (Google OAuth).
    const signedInMatch = /signed in as\s+([^\s()]+)(?:\s*\(([^)]+)\))?/i.exec(
      combined
    )
    if (signedInMatch) {
      const account = signedInMatch[1]?.trim()
      const method = signedInMatch[2]?.trim()
      const isEmail = Boolean(account && account.includes("@"))
      return {
        configured: true,
        status: "ready",
        auth: {
          status: "authenticated",
          type: /api\s*key/i.test(method ?? "") ? "api-key" : "oauth",
          label: method || "Antigravity CLI",
          ...(isEmail ? { email: account } : {}),
        },
      }
    }
    return {
      configured: true,
      status: "ready",
      auth: {
        status: "authenticated",
        type: "cli",
        label: "Antigravity CLI",
      },
    }
  }

  if (env.GEMINI_API_KEY?.trim()) {
    return {
      configured: true,
      status: "ready",
      auth: {
        status: "authenticated",
        type: "api-key",
        label: "GEMINI_API_KEY",
      },
    }
  }
  if (env.GOOGLE_API_KEY?.trim()) {
    return {
      configured: true,
      status: "ready",
      auth: {
        status: "authenticated",
        type: "api-key",
        label: "GOOGLE_API_KEY",
      },
    }
  }

  if (result.code === -1 && /timed out/i.test(result.stderr)) {
    return {
      configured: false,
      status: "error",
      auth: { status: "unknown" },
      message:
        "Antigravity CLI is installed but timed out while running `agy login --status`.",
    }
  }

  if (result.code === -1) {
    return {
      configured: false,
      status: "error",
      auth: { status: "unknown" },
      message:
        "Antigravity CLI status could not be verified. Retry the status check.",
    }
  }

  if (
    /unknown (?:flag|command|option)|flag provided but not defined/i.test(
      combined
    )
  ) {
    return {
      configured: true,
      status: "warning",
      auth: { status: "unknown" },
      message:
        "Could not verify Antigravity CLI login — run `agy login` if sends fail.",
    }
  }

  return {
    configured: false,
    status: "error",
    auth: { status: "unauthenticated" },
    message:
      "Antigravity CLI is not authenticated. Run `agy login` and try again.",
  }
}

async function runAntigravityCommand(
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly env: NodeJS.ProcessEnv; readonly timeoutMs: number }
): Promise<AntigravityCommandResult> {
  if (failedStatusCommand) {
    if (
      process.platform === "win32" &&
      (failedStatusCommand.exitCode !== null ||
        failedStatusCommand.signalCode !== null)
    ) {
      throw new Error(
        "Antigravity status process-tree cleanup remains unconfirmed after its root exited."
      )
    }
    if (!statusCleanupInFlight) {
      const child = failedStatusCommand
      const cleanup = terminateProviderChildProcessTree(child)
        .then(() => {
          if (failedStatusCommand === child) failedStatusCommand = null
        })
        .finally(() => {
          if (statusCleanupInFlight === cleanup) statusCleanupInFlight = null
        })
      statusCleanupInFlight = cleanup
    }
    await statusCleanupInFlight
  }

  return new Promise((resolve, reject) => {
    const isPs1 = process.platform === "win32" && /\.ps1$/i.test(command)
    const viaCmd = !isPs1 && requiresWindowsCmdWrapper(command)
    const child = spawn(
      isPs1 ? windowsPowerShellPath() : viaCmd ? resolveComSpec() : command,
      isPs1
        ? [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            command,
            ...args,
          ]
        : viaCmd
          ? buildWindowsCmdArgs(command, args)
          : [...args],
      {
        env: options.env,
        shell: false,
        windowsVerbatimArguments: viaCmd,
        detached: process.platform !== "win32",
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      }
    )
    const output = createBoundedProcessOutput()
    let settled = false
    let terminating = false
    const finish = (error?: Error, code?: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else
        resolve({
          stdout: output.stdout,
          stderr: output.stderr,
          code: code ?? -1,
        })
    }
    const beginTermination = (error: Error) => {
      if (settled || terminating) return
      terminating = true
      clearTimeout(timer)
      void terminateProviderChildProcessTree(child).then(
        () => finish(error),
        (cleanupError) => {
          failedStatusCommand = child
          finish(
            new AggregateError(
              [error, cleanupError],
              `${error.message} Process-tree cleanup also failed.`
            )
          )
        }
      )
    }
    const timer = setTimeout(() => {
      beginTermination(
        new Error(`Command timed out after ${options.timeoutMs}ms.`)
      )
    }, options.timeoutMs)
    timer.unref?.()

    child.stdout?.setEncoding("utf8")
    child.stderr?.setEncoding("utf8")
    child.stdout?.on("data", (chunk) => {
      if (
        !settled &&
        !terminating &&
        !appendBoundedProcessOutput(output, "stdout", chunk)
      ) {
        beginTermination(
          processOutputLimitError("Antigravity status probe", output.byteCap)
        )
      }
    })
    child.stderr?.on("data", (chunk) => {
      if (
        !settled &&
        !terminating &&
        !appendBoundedProcessOutput(output, "stderr", chunk)
      ) {
        beginTermination(
          processOutputLimitError("Antigravity status probe", output.byteCap)
        )
      }
    })
    child.once("error", (error) => {
      if (!terminating) finish(error)
    })
    child.once("close", (code) => {
      if (!terminating) finish(undefined, code)
    })
  })
}

function toFailedCommandResult(
  error: unknown
): AntigravityCommandResult & { readonly commandMissing?: boolean } {
  return {
    stdout: "",
    stderr: error instanceof Error ? error.message : String(error),
    code: -1,
    commandMissing: isCommandMissingError(error),
  }
}

function isCommandMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const code = (error as { code?: unknown }).code
  const message = (
    error instanceof Error ? error.message : String(error)
  ).toLowerCase()
  return code === "ENOENT" || message.includes("enoent")
}

const ANSI_SEQUENCE_RE = new RegExp(
  `${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]|${String.fromCharCode(27)}\\].*?${String.fromCharCode(7)}`,
  "g"
)

function stripAnsi(text: string): string {
  return text.replace(ANSI_SEQUENCE_RE, "")
}
