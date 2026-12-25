// Starts a coding agent CLI with the login the user already has and turns its
// JSON event stream into one common transcript.

import { spawn, spawnSync } from "node:child_process"

/** The shell tool whose commands a case allows. */
export const SHELL_TOOL = process.platform === "win32" ? "PowerShell" : "Bash"

// Reading is allowed in every case; what else may run is up to the case.
const READ_COMMANDS = [
  "rg *",
  ...["status", "diff", "log", "show", "ls-files", "grep"].flatMap((name) => [
    `git ${name}`,
    `git ${name} *`,
  ]),
  "node --version",
  "npm --version",
  ...(SHELL_TOOL === "PowerShell"
    ? ["Get-Content *", "Get-ChildItem *", "Select-String *", "Test-Path *"]
    : ["cat *", "ls *", "grep *", "find *", "head *", "tail *"]),
]

const KEEP_ENV = new Set(["CLAUDE_CONFIG_DIR", "CODEX_HOME"])
const AGENT_ENV = /^(ANTHROPIC|CLAUDE|OPENAI|AZURE_OPENAI|CODEX|AI_AGENT)/i
const SECRET_ENV = /(API_KEY|AUTH_TOKEN|ACCESS_TOKEN|GH_TOKEN|GITHUB_TOKEN)$/i

/** No API key, and nothing a surrounding agent session left behind. */
export function childEnv(env = process.env) {
  const kept = Object.entries(env).filter(
    ([name]) =>
      KEEP_ENV.has(name) || !(AGENT_ENV.test(name) || SECRET_ENV.test(name))
  )
  return {
    ...Object.fromEntries(kept),
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  }
}

const TRUNCATED =
  /<persisted-output>|Output too large|\[\d+ characters truncated\]|tokens truncated|exceeds maximum allowed/i

function toolCall(fields) {
  const output = fields.output ?? ""
  return {
    error: false,
    denied: false,
    command: "",
    ...fields,
    output,
    truncated: fields.truncated === true || TRUNCATED.test(output),
  }
}

const textOf = (content) =>
  typeof content === "string"
    ? content
    : (content ?? []).map((part) => part.text ?? "").join("\n")

// Only the flags that keep this PC's setup out. `project` still loads the
// instructions, skills and settings inside the workspace: they are under test.
const CLAUDE_ISOLATION = [
  "--setting-sources",
  "project",
  "--strict-mcp-config",
  "--no-session-persistence",
  "--no-chrome",
]

const claude = {
  command: "claude",
  defaultModel: "sonnet",
  args: ({ model, tools, shell }) => [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    model,
    ...CLAUDE_ISOLATION,
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    "--tools",
    tools.join(","),
    "--allowedTools",
    ...tools.filter((tool) => tool !== SHELL_TOOL),
    ...[...READ_COMMANDS, ...shell].map(
      (pattern) => `${SHELL_TOOL}(${pattern})`
    ),
    // Without this, one denied command makes the agent stop using the shell.
    "--append-system-prompt",
    `Only these shell commands are allowed in this session, everything else is denied: ${[...READ_COMMANDS, ...shell].join(", ")}. A denied command is no reason to skip the allowed ones.`,
  ],
  loginProblem(env) {
    const result = spawnSync("claude", ["auth", "status", "--json"], {
      env,
      encoding: "utf8",
      windowsHide: true,
    })
    let status = {}
    try {
      status = JSON.parse(result.stdout)
    } catch {
      // Reported below as "not logged in".
    }
    return status.loggedIn && status.authMethod === "claude.ai"
      ? null
      : "Log in with `claude auth login` (Claude subscription) first."
  },
  /** `/context` is answered locally, so this costs no model call. */
  instructionFiles({ cwd, env, model }) {
    const result = spawnSync(
      "claude",
      ["-p", "--output-format", "json", "--model", model, ...CLAUDE_ISOLATION],
      { cwd, env, input: "/context", encoding: "utf8", windowsHide: true }
    )
    const report = String(JSON.parse(result.stdout).result)
    const section = report.split("### Memory Files")[1]?.split("###")[0] ?? ""
    return [...section.matchAll(/^\| (\w+) \| (.+?) \| [\d.k]+ \|$/gm)].map(
      ([, type, file]) => ({ type, file })
    )
  },
  parse(events) {
    const calls = new Map()
    const transcript = { calls: [], final: "", turns: 0, usageLimit: null }
    for (const event of events) {
      if (event.type === "system" && event.subtype === "init") {
        transcript.model = event.model
        transcript.cliVersion = event.claude_code_version
        transcript.apiKeySource = event.apiKeySource
      } else if (
        event.type === "system" &&
        event.subtype === "permission_denied"
      ) {
        calls.set(`denied:${event.tool_use_id}`, true)
      } else if (event.type === "rate_limit_event") {
        const windows = Object.values(
          event.rate_limit_info?.unifiedWindows ?? {}
        )
        transcript.usageLimit = Math.max(
          event.rate_limit_info?.utilization ?? 0,
          ...windows.map((window) => window.utilization ?? 0)
        )
      } else if (event.type === "assistant") {
        for (const part of event.message.content) {
          if (part.type === "tool_use")
            calls.set(part.id, { part, at: event.at })
        }
      } else if (
        event.type === "user" &&
        Array.isArray(event.message.content)
      ) {
        for (const part of event.message.content) {
          const started = calls.get(part.tool_use_id)
          if (part.type !== "tool_result" || !started) continue
          transcript.calls.push(
            toolCall({
              tool: started.part.name,
              input: started.part.input,
              command: started.part.input.command ?? "",
              output: textOf(part.content),
              error: part.is_error === true,
              truncated: event.tool_use_result?.file?.truncatedByTokenCap,
              denied: calls.has(`denied:${part.tool_use_id}`),
              start: started.at,
              end: event.at,
            })
          )
        }
      } else if (event.type === "result") {
        const usage = event.usage ?? {}
        transcript.final = event.result ?? ""
        transcript.turns = event.num_turns
        transcript.failed = event.is_error ? event.subtype : null
        transcript.tokens = {
          input: usage.input_tokens ?? 0,
          cacheWrite: usage.cache_creation_input_tokens ?? 0,
          cacheRead: usage.cache_read_input_tokens ?? 0,
          output: usage.output_tokens ?? 0,
        }
      }
    }
    return transcript
  },
}

/** `"…\\pwsh.exe" -Command 'rg x'` → `rg x`. */
export function unwrapShell(command) {
  const inner =
    /^"?[^"]*?(?:powershell|pwsh|bash|zsh|sh)(?:\.exe)?"?\s+(?:-(?!Command|l?c\b)\w+\s+)*-(?:Command|l?c)\s+([\s\S]*)$/i.exec(
      command
    )?.[1]
  if (!inner) return command
  const quoted = /^(['"])([\s\S]*)\1$/.exec(inner)
  return quoted ? quoted[2] : inner
}

// Codex has no per-tool allow list: its sandbox limits writes to the workspace
// (or forbids them) and blocks the network, and `exec` never asks for more. It
// still reads $CODEX_HOME/AGENTS.md, which no flag turns off.
const codex = {
  command: "codex",
  needsShell: process.platform === "win32", // npm installs a .cmd file
  defaultModel: null,
  args: ({ model, tools }) => [
    "exec",
    "--json",
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    "--no-subagents",
    "--sandbox",
    tools.includes("Edit") ? "workspace-write" : "read-only",
    // The default on Windows installs machine-wide accounts and rules.
    "--config",
    "windows.sandbox=unelevated",
    ...(model ? ["--model", model] : []),
    "-",
  ],
  loginProblem(env) {
    const result = spawnSync("codex login status", {
      env,
      shell: true,
      encoding: "utf8",
      windowsHide: true,
    })
    return /using ChatGPT/i.test(`${result.stdout}${result.stderr}`)
      ? null
      : "Log in with `codex login` (ChatGPT account) first."
  },
  parse(events) {
    const started = new Map()
    const transcript = { calls: [], final: "", turns: 0, usageLimit: null }
    for (const event of events) {
      const item = event.item
      if (event.type === "item.started") started.set(item.id, event.at)
      if (event.type === "item.completed") {
        const start = started.get(item.id) ?? event.at
        if (item.type === "agent_message") transcript.final = item.text
        if (item.type === "command_execution") {
          transcript.calls.push(
            toolCall({
              tool: SHELL_TOOL,
              input: { command: item.command },
              command: unwrapShell(item.command),
              output: item.aggregated_output,
              error: item.exit_code !== 0,
              denied: item.status === "declined",
              start,
              end: event.at,
            })
          )
        }
        if (item.type === "file_change") {
          transcript.calls.push(
            toolCall({ tool: "Edit", input: item, start, end: event.at })
          )
        }
      }
      if (event.type === "turn.completed") {
        const usage = event.usage ?? {}
        const cacheRead = usage.cached_input_tokens ?? 0
        transcript.turns += 1
        transcript.tokens = {
          input: (usage.input_tokens ?? 0) - cacheRead,
          cacheWrite: 0,
          cacheRead,
          output: usage.output_tokens ?? 0,
        }
      }
      if (event.type === "turn.failed") {
        transcript.failed = event.error?.message ?? "turn.failed"
      }
    }
    return transcript
  },
}

export const AGENTS = { claude, codex }

/** Stops the process we started and its children, nothing else. */
function stopTree(child) {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
    })
    return
  }
  try {
    process.kill(-child.pid, "SIGKILL")
  } catch {
    child.kill("SIGKILL")
  }
}

/**
 * Runs one CLI to its end or to the time limit. The prompt goes in through
 * stdin, so it is never quoted for a shell.
 */
export function runCli({ command, args, cwd, env, prompt, timeoutMs, shell }) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now()
    const child = spawn(command, args, {
      cwd,
      env,
      shell,
      windowsHide: true,
      detached: process.platform !== "win32",
    })
    const events = []
    let pending = ""
    let stderr = ""
    let timedOut = false
    const read = (line) => {
      if (!line.trim()) return
      try {
        events.push({ ...JSON.parse(line), at: Date.now() - startedAt })
      } catch {
        stderr += `${line}\n`
      }
    }
    const timer = setTimeout(() => {
      timedOut = true
      stopTree(child)
    }, timeoutMs)
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      const lines = (pending + chunk).split("\n")
      pending = lines.pop()
      lines.forEach(read)
    })
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk))
    child.stdin.on("error", () => {}) // The CLI may exit without reading it.
    child.on("error", (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on("close", (exitCode) => {
      clearTimeout(timer)
      read(pending)
      const seconds = (Date.now() - startedAt) / 1000
      resolve({ events, stderr, exitCode, timedOut, seconds })
    })
    child.stdin.end(prompt)
  })
}
