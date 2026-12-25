#!/usr/bin/env node

// Measures how well a coding agent works in this repository. See README.md.

import { execFileSync, spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { parseArgs } from "node:util"

import { AGENTS, SHELL_TOOL, childEnv, runCli } from "./agents.mjs"
import { outputChars, shellMistakes } from "./checks.mjs"
import {
  REPO_ROOT,
  createWorkspace,
  readSetup,
  removeStaleWorkspaces,
  removeWorkspace,
} from "./workspace.mjs"

const CASES_DIR = path.join(import.meta.dirname, "cases")

export async function loadCases() {
  const files = fs.readdirSync(CASES_DIR).sort()
  const modules = await Promise.all(
    files.map((file) => import(pathToFileURL(path.join(CASES_DIR, file)).href))
  )
  return modules.map((module) => module.default)
}

/** What a case's check can look at after the agent has finished. */
export function checkContext(dir, transcript) {
  const full = (file) => path.join(dir, file)
  const node = (...args) =>
    spawnSync(process.execPath, args, {
      cwd: dir,
      env: { ...process.env, CI: "1" },
      encoding: "utf8",
      windowsHide: true,
    }).status === 0
  const git = (...args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", windowsHide: true })
  const firstCommit = git("rev-list", "--max-parents=0", "HEAD").trim()
  const read = (file) =>
    fs.existsSync(full(file)) ? fs.readFileSync(full(file), "utf8") : ""
  const vitestFile = (file) =>
    node(
      "node_modules/vitest/vitest.mjs",
      ...["run", "--root", "apps/backend", "--config", "vitest.config.ts"],
      path.posix.relative("apps/backend", file)
    )
  return {
    ...transcript,
    read,
    vitestFile,
    /** Runs statements (imports first) as one test next to the code. */
    vitest(folder, body) {
      const lines = body.split("\n")
      const isImport = (line) => line.startsWith("import ")
      const file = `${folder}/acceptance.test.ts`
      const source = [
        'import { expect, it } from "vitest"',
        ...lines.filter(isImport),
        'it("behaves as asked", async () => {',
        ...lines.filter((line) => !isImport(line)),
        "})",
      ]
      fs.writeFileSync(full(file), source.join("\n"))
      try {
        return vitestFile(file)
      } finally {
        fs.rmSync(full(file))
      }
    },
    /** True when the module code runs without an error in the workspace. */
    evaluate: (code) => node("--input-type=module", "--eval", code),
    changedFiles: () =>
      [
        git("diff", "--name-only", firstCommit),
        git("ls-files", "--others", "--exclude-standard"),
      ]
        .join("")
        .split("\n")
        .filter(Boolean),
  }
}

export function metricsOf(transcript, seconds) {
  const tokens = transcript.tokens ?? {}
  return {
    toolCalls: transcript.calls.length,
    failedCalls: transcript.calls.filter((call) => call.error).length,
    deniedCalls: transcript.calls.filter((call) => call.denied).length,
    shellMistakes: shellMistakes(transcript.calls),
    outputChars: outputChars(transcript.calls),
    tokens: Object.values(tokens).reduce((sum, count) => sum + count, 0),
    outputTokens: tokens.output ?? 0,
    seconds: Math.round(seconds),
  }
}

/** The program a case expects to be running already, such as the app. */
async function startService(source) {
  // Its stdin closes with the runner, so it never outlives it.
  const guard = 'process.stdin.resume().on("end", () => process.exit())'
  const service = spawn(process.execPath, ["-e", `${source}\n${guard}`], {
    stdio: ["pipe", "pipe", "inherit"],
    windowsHide: true,
  })
  const [first] = await Promise.race([
    once(service.stdout, "data"),
    once(service, "exit").then(() => [null]),
  ])
  if (first === null) throw new Error("The service of the case did not start.")
  return service
}

async function runCase(def, options) {
  const { agent, model, setup, timeoutMs, transcriptFile } = options
  const env = childEnv()
  const service = def.service && (await startService(def.service))
  const dir = createWorkspace({ ...def, setup })
  try {
    if (agent.instructionFiles) {
      const files = agent.instructionFiles({ cwd: dir, env, model })
      const foreign = files.filter(
        ({ type, file }) =>
          type !== "Project" ||
          path.relative(dir, path.resolve(dir, file)).startsWith("..")
      )
      if (!files.length || foreign.length) {
        throw new Error(
          `The CLI did not load exactly the instructions under test: ${JSON.stringify(files)}`
        )
      }
    }
    const result = await runCli({
      command: agent.command,
      args: agent.args({
        model,
        tools: def.tools.map((tool) => (tool === "shell" ? SHELL_TOOL : tool)),
        shell: def.shell,
      }),
      cwd: dir,
      env,
      shell: agent.needsShell,
      prompt: def.prompt,
      timeoutMs,
    })
    fs.writeFileSync(
      transcriptFile,
      result.events.map((event) => `${JSON.stringify(event)}\n`).join("")
    )
    const transcript = agent.parse(result.events)
    if (!result.timedOut && (transcript.failed || !transcript.final)) {
      throw new Error(
        `${agent.command} did not finish: ${transcript.failed ?? result.stderr.slice(-2_000)}`
      )
    }
    if ((transcript.apiKeySource ?? "none") !== "none") {
      throw new Error("The CLI used an API key instead of the login.")
    }
    const checks = def.check({
      ...checkContext(dir, transcript),
      serviceRuns: service?.exitCode === null && service.signalCode === null,
    })
    return {
      record: {
        case: def.id,
        holdout: def.holdout === true,
        pass: !result.timedOut && Object.values(checks).every(Boolean),
        timedOut: result.timedOut,
        checks,
        ...metricsOf(transcript, result.seconds),
        model: transcript.model ?? model,
        cliVersion: transcript.cliVersion,
      },
      usageLimit: transcript.usageLimit,
    }
  } finally {
    service?.kill()
    removeWorkspace(dir)
  }
}

const mean = (rows, key) =>
  rows.reduce((sum, row) => sum + row[key], 0) / rows.length

/** One line per case: pass rate and the average cost of a run. */
export function summarize(runs) {
  const groups = Map.groupBy(runs, (run) => run.case)
  return [...groups].map(([id, rows]) => ({
    case: id,
    holdout: rows[0].holdout,
    passed: rows.filter((row) => row.pass).length,
    runs: rows.length,
    toolCalls: mean(rows, "toolCalls"),
    tokens: mean(rows, "tokens"),
    seconds: mean(rows, "seconds"),
    outputChars: mean(rows, "outputChars"),
  }))
}

const COLUMNS = [
  ["Tool calls", "toolCalls", (value) => value.toFixed(1)],
  ["Tokens", "tokens", (value) => `${Math.round(value / 1000)}k`],
  ["Seconds", "seconds", (value) => value.toFixed(0)],
  ["Tool output", "outputChars", (value) => `${(value / 1000).toFixed(1)}k`],
]

/** Markdown table for one results file, or for two next to each other. */
export function table(...summaries) {
  const ids = [...new Set(summaries.flat().map((row) => row.case))]
  const rows = ids.map((id) => {
    const sides = summaries.map((rows) => rows.find((row) => row.case === id))
    const cell = (show) =>
      sides.map((side) => (side ? show(side) : "–")).join(" → ")
    const held = sides.some((side) => side?.holdout) ? " (held back)" : ""
    return [
      `${id}${held}`,
      cell((side) => `${side.passed}/${side.runs}`),
      ...COLUMNS.map(([, key, format]) => cell((side) => format(side[key]))),
    ]
  })
  const head = ["Case", "Passed", ...COLUMNS.map(([title]) => title)]
  return [head, head.map(() => "---"), ...rows]
    .map((cells) => `| ${cells.join(" | ")} |`)
    .join("\n")
}

const readResults = (file) => JSON.parse(fs.readFileSync(file, "utf8"))

async function runCommand(ids, values) {
  const agent = AGENTS[values.agent]
  if (!agent) throw new Error(`Unknown agent: ${values.agent}`)
  const model = values.model ?? agent.defaultModel
  const cases = (await loadCases()).filter(
    (def) => values.all || ids.includes(def.id)
  )
  const unknown = ids.filter((id) => !cases.some((def) => def.id === id))
  if (unknown.length) throw new Error(`Unknown case: ${unknown.join(", ")}`)
  if (!cases.length) throw new Error("Name a case or use --all.")
  const loginProblem = agent.loginProblem(childEnv())
  if (loginProblem) throw new Error(loginProblem)

  const out = path.resolve(
    values.out ?? path.join(REPO_ROOT, ".tmp/agent-evals", "results.json")
  )
  const transcripts = `${out.replace(/\.json$/, "")}-transcripts`
  fs.mkdirSync(transcripts, { recursive: true })
  const results = fs.existsSync(out)
    ? readResults(out)
    : { setup: values.setup, agent: values.agent, runs: [] }
  if (results.setup !== values.setup || results.agent !== values.agent) {
    throw new Error(`${out} holds another setup or agent; choose a new --out.`)
  }

  removeStaleWorkspaces()
  const setup = readSetup(values.setup)
  for (let rep = 0; rep < Number(values.reps); rep += 1) {
    for (const def of cases) {
      const { record, usageLimit } = await runCase(def, {
        agent,
        model,
        setup,
        timeoutMs: Number(values.timeout) * 1000,
        transcriptFile: path.join(
          transcripts,
          `${def.id}-${results.runs.length + 1}.jsonl`
        ),
      })
      results.runs.push(record)
      fs.writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`)
      const failed = Object.keys(record.checks).filter(
        (name) => !record.checks[name]
      )
      // What went wrong in a held-back case must not steer the instructions.
      const reason =
        def.holdout && !values["show-holdout"] ? "held back" : failed.join("; ")
      console.log(
        `${record.pass ? "pass " : "FAIL "} ${def.id}  ${record.seconds}s` +
          (record.pass
            ? ""
            : `  [${record.timedOut ? "time limit; " : ""}${reason}]`)
      )
      if (usageLimit >= Number(values["max-usage"])) {
        console.log(
          `Stopped: ${Math.round(usageLimit * 100)}% of the subscription limit is used (--max-usage).`
        )
        return
      }
    }
  }
  console.log(`\n${table(summarize(results.runs))}\n\n${out}`)
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      all: { type: "boolean", default: false },
      agent: { type: "string", default: "claude" },
      model: { type: "string" },
      setup: { type: "string", default: "HEAD" },
      reps: { type: "string", default: "2" },
      timeout: { type: "string", default: "420" },
      out: { type: "string" },
      "max-usage": { type: "string", default: "0.9" },
      "show-holdout": { type: "boolean", default: false },
    },
  })
  const [command, ...rest] = positionals
  if (command === "run") return runCommand(rest, values)
  if (command === "compare" && rest.length) {
    console.log(table(...rest.map((file) => summarize(readResults(file).runs))))
    return
  }
  for (const def of await loadCases()) {
    console.log(`${def.id}${def.holdout ? " (held back)" : ""} – ${def.title}`)
  }
  console.log(
    "\nUsage: run.mjs run <case…|--all> [--setup <ref|folder>] [--reps 2] [--out <file>]\n       run.mjs compare <before.json> <after.json>"
  )
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
