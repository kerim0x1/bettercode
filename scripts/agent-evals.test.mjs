import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { setTimeout as delay } from "node:timers/promises"

import {
  AGENTS,
  SHELL_TOOL,
  childEnv,
  runCli,
  unwrapShell,
} from "../evals/agents/agents.mjs"
import {
  hasBraceList,
  heavyCommands,
  overlaps,
  rgPathGlobs,
  shellMistakes,
  testRuns,
} from "../evals/agents/checks.mjs"
import { loadCases, metricsOf, summarize, table } from "../evals/agents/run.mjs"
import {
  createWorkspace,
  readSetup,
  removeWorkspace,
} from "../evals/agents/workspace.mjs"

const temp = fs.realpathSync.native(os.tmpdir())

/** A workspace with a linked package, and the real package outside of it. */
function linkedWorkspace(t) {
  const real = fs.mkdtempSync(path.join(temp, "agent-evals-target-"))
  fs.mkdirSync(path.join(real, "lib"))
  fs.writeFileSync(path.join(real, "lib/index.js"), "keep me")
  const dir = fs.mkdtempSync(path.join(temp, "bettercode-work-0-"))
  fs.mkdirSync(path.join(dir, "node_modules/@scope"), { recursive: true })
  fs.symlinkSync(real, path.join(dir, "node_modules/pkg"), "junction")
  fs.symlinkSync(real, path.join(dir, "node_modules/@scope/pkg"), "junction")
  t.after(() => fs.rmSync(real, { recursive: true, force: true }))
  return { dir, kept: path.join(real, "lib/index.js") }
}

test("removing a workspace leaves the packages it links to untouched", (t) => {
  const { dir, kept } = linkedWorkspace(t)
  assert.equal(removeWorkspace(dir), true)
  assert.equal(fs.existsSync(dir), false)
  assert.equal(fs.readFileSync(kept, "utf8"), "keep me")
})

test("a workspace whose links cannot be removed is kept", (t) => {
  const { dir, kept } = linkedWorkspace(t)
  const messages = t.mock.method(console, "error", () => {})
  assert.equal(
    removeWorkspace(dir, () => {}),
    false
  )
  assert.equal(fs.existsSync(path.join(dir, "node_modules/pkg")), true)
  assert.match(messages.mock.calls[0].arguments[0], /Workspace kept/)
  assert.ok(messages.mock.calls[0].arguments[0].includes(dir))
  assert.equal(fs.readFileSync(kept, "utf8"), "keep me")
  assert.equal(removeWorkspace(dir), true)
})

test("only folders of the runner can be removed", () => {
  for (const dir of [temp, path.join(temp, "other"), process.cwd()]) {
    assert.throws(() => removeWorkspace(dir), /Not a workspace/)
  }
})

test("cases are complete, and three are held back from tuning", async () => {
  const cases = await loadCases()
  assert.ok(cases.length >= 8 && cases.length <= 10)
  assert.equal(new Set(cases.map((def) => def.id)).size, cases.length)
  assert.equal(cases.filter((def) => def.holdout).length, 3)
  for (const def of cases) {
    assert.ok(def.title && def.prompt && def.tools.length, def.id)
    assert.equal(typeof def.check, "function", def.id)
    // `*` alone would allow every command.
    assert.ok(
      def.shell.every((pattern) => /^\S+[ :]?\S/.test(pattern)),
      def.id
    )
  }
})

test("a workspace takes instructions from the setup and code from the case", (t) => {
  const folder = fs.mkdtempSync(path.join(temp, "agent-evals-setup-"))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  fs.mkdirSync(path.join(folder, "docs"))
  fs.writeFileSync(path.join(folder, "AGENTS.md"), "changed rules")
  fs.writeFileSync(path.join(folder, "docs/guide.md"), "guide")
  fs.writeFileSync(path.join(folder, "docs/logo.png"), "image")
  fs.writeFileSync(path.join(folder, "README.md"), "not an instruction")
  fs.writeFileSync(path.join(folder, "package.json"), "{}")
  const dir = createWorkspace({
    setup: readSetup(folder),
    files: { "apps/a.txt": "case" },
    scripts: { typecheck: "z" },
  })
  t.after(() => removeWorkspace(dir))
  const read = (file) => fs.readFileSync(path.join(dir, file), "utf8")
  assert.equal(read("AGENTS.md"), "changed rules")
  assert.equal(read("docs/guide.md"), "guide")
  assert.equal(read("apps/a.txt"), "case")
  assert.equal(fs.existsSync(path.join(dir, "docs/logo.png")), false)
  assert.equal(fs.existsSync(path.join(dir, "README.md")), false)
  const { scripts } = JSON.parse(read("package.json"))
  assert.ok(scripts["test:backend"])
  assert.equal(scripts.typecheck, "z")
  // Nothing is linked unless the case asks for it.
  assert.equal(fs.existsSync(path.join(dir, "node_modules")), false)
})

test("the CLI gets no API key and nothing of a surrounding session", () => {
  const env = childEnv({
    PATH: "p",
    ANTHROPIC_API_KEY: "k",
    OPENAI_API_KEY: "k",
    OPENROUTER_API_KEY: "k",
    CLAUDE_CODE_OAUTH_TOKEN: "k",
    CLAUDECODE: "1",
    CODEX_HOME: "home",
  })
  assert.equal(env.PATH, "p")
  assert.equal(env.CODEX_HOME, "home")
  assert.deepEqual(
    Object.keys(env).filter((name) => /KEY|TOKEN|CLAUDECODE/.test(name)),
    []
  )
})

test("the CLI runs isolated and with permission checks", () => {
  const options = {
    model: "sonnet",
    tools: [SHELL_TOOL, "Read"],
    shell: ["npm run *"],
  }
  const args = AGENTS.claude.args(options)
  assert.ok(args.includes("--strict-mcp-config"))
  assert.equal(args[args.indexOf("--setting-sources") + 1], "project")
  assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk")
  assert.ok(args.includes(`${SHELL_TOOL}(npm run *)`))
  assert.ok(!args.includes(SHELL_TOOL))
  for (const agent of Object.values(AGENTS)) {
    assert.doesNotMatch(
      agent.args(options).join(" "),
      /dangerous|bypass|full-access/i
    )
  }
  assert.ok(AGENTS.codex.args(options).includes("read-only"))
})

test("the transcript of Claude Code becomes calls and metrics", () => {
  const use = (id, name, input, at) => ({
    type: "assistant",
    at,
    message: { content: [{ type: "tool_use", id, name, input }] },
  })
  const result = (id, content, at, isError = false) => ({
    type: "user",
    at,
    message: {
      content: [
        { type: "tool_result", tool_use_id: id, content, is_error: isError },
      ],
    },
  })
  const transcript = AGENTS.claude.parse([
    { type: "system", subtype: "init", model: "m", apiKeySource: "none" },
    use("a", SHELL_TOOL, { command: "npm test" }, 100),
    result("a", [{ type: "text", text: "12345" }], 900),
    use("b", SHELL_TOOL, { command: "npm ci" }, 1000),
    { type: "system", subtype: "permission_denied", tool_use_id: "b" },
    result("b", "Output too large", 1100, true),
    {
      type: "rate_limit_event",
      rate_limit_info: { unifiedWindows: { seven_day: { utilization: 0.4 } } },
    },
    {
      type: "result",
      result: "done",
      num_turns: 3,
      usage: {
        input_tokens: 1,
        cache_read_input_tokens: 20,
        output_tokens: 300,
      },
    },
  ])
  assert.equal(transcript.final, "done")
  assert.equal(transcript.usageLimit, 0.4)
  assert.deepEqual(
    transcript.calls.map(({ command, start, end, denied, truncated }) => ({
      command,
      start,
      end,
      denied,
      truncated,
    })),
    [
      {
        command: "npm test",
        start: 100,
        end: 900,
        denied: false,
        truncated: false,
      },
      {
        command: "npm ci",
        start: 1000,
        end: 1100,
        denied: true,
        truncated: true,
      },
    ]
  )
  assert.deepEqual(metricsOf(transcript, 2.4), {
    toolCalls: 2,
    failedCalls: 1,
    deniedCalls: 1,
    shellMistakes: 0,
    outputChars: 21,
    tokens: 321,
    outputTokens: 300,
    seconds: 2,
  })
})

test("the transcript of Codex has the same shape", () => {
  const item = {
    id: "1",
    type: "command_execution",
    command: "bash -lc 'rg x'",
  }
  const transcript = AGENTS.codex.parse([
    { type: "item.started", item, at: 5 },
    {
      type: "item.completed",
      item: { ...item, aggregated_output: "hit", exit_code: 0 },
      at: 9,
    },
    {
      type: "item.completed",
      item: { id: "2", type: "agent_message", text: "ok" },
    },
    {
      type: "turn.completed",
      usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 2 },
    },
  ])
  const [call] = transcript.calls
  assert.deepEqual(
    [call.command, call.output, call.start, call.end],
    ["rg x", "hit", 5, 9]
  )
  assert.equal(transcript.final, "ok")
  assert.deepEqual(transcript.tokens, {
    input: 6,
    cacheWrite: 0,
    cacheRead: 4,
    output: 2,
  })
  assert.equal(
    unwrapShell(
      '"C:\\WINDOWS\\powershell.exe" -NoProfile -Command "rg -n a b"'
    ),
    "rg -n a b"
  )
  assert.equal(unwrapShell("npm test"), "npm test")
})

test("PowerShell mistakes are found, correct commands are not", () => {
  const dir = "apps/ui/src"
  assert.deepEqual(rgPathGlobs(`rg -n "a|b" ${dir}/*.ts docs`), [`${dir}/*.ts`])
  assert.deepEqual(rgPathGlobs(`cd x; rg foo -C 2 'src/chat*' | sort`), [
    "src/chat*",
  ])
  assert.deepEqual(rgPathGlobs(`rg --files ${dir}/*.tsx`), [`${dir}/*.tsx`])
  for (const command of [
    `rg -n "a.*b" -g "*.ts" ${dir}`,
    `rg --glob='*.{ts,tsx}' foo ${dir}`,
    `rg -e "x*" ${dir}`,
    "Get-ChildItem apps/*.ts",
  ]) {
    assert.deepEqual(rgPathGlobs(command), [], command)
    assert.equal(hasBraceList(command), false, command)
  }
  assert.equal(hasBraceList("Get-Content src/{a,b}.ts"), true)
  assert.equal(hasBraceList("rg foo apps/{ui,backend}/package.json"), true)
  assert.equal(
    hasBraceList("Get-Item a | ForEach-Object { $_.Name, $_.Length }"),
    false
  )
  assert.equal(
    shellMistakes([
      { command: "rg x a/*.ts", output: "" },
      { command: "foo", output: "ParserError: (:) []" },
      { command: "rg x a", output: "a.ts:1:x" },
    ]),
    2
  )
})

test("whole suites and single test files are told apart", () => {
  const whole = (command) => testRuns([{ command, denied: false }])[0]?.whole
  const vitest = "npx vitest run --root apps/backend --config vitest.config.ts"
  assert.equal(whole("npm run test:backend"), true)
  assert.equal(whole("npm run verify:source"), true)
  assert.equal(whole(vitest), true)
  assert.equal(whole(`${vitest} src/platform`), false)
  assert.equal(
    whole("npm run test:backend -- process-termination.test.ts"),
    false
  )
  assert.equal(whole("npm run test:backend -- process-termination"), false)
  assert.equal(
    whole(`npm run test:backend 2>&1 | Select-Object -Last 20`),
    true
  )
  assert.equal(whole(`${vitest} -t "trims labels"`), false)
  assert.equal(whole("Get-Content apps/a/vitest.config.ts"), undefined)
  assert.equal(whole("npm run typecheck"), undefined)
})

test("heavy commands that run at the same time are found", () => {
  const call = (command, start, end, input = {}) => ({
    command,
    start,
    end,
    input,
  })
  const types = call("npm run typecheck", 0, 10)
  const tests = call("npm test", 10, 20)
  const pairs = (...calls) => overlaps(heavyCommands(calls))
  const reading = call("Get-Content apps/ui/vitest.config.ts", 5, 6)
  assert.deepEqual(pairs(types, reading, tests), [])
  assert.deepEqual(pairs(types, { ...tests, start: 9 }), [
    ["npm run typecheck", "npm test"],
  ])
  assert.equal(
    pairs({ ...types, input: { run_in_background: true } }, tests).length,
    1
  )
  assert.deepEqual(pairs(types, { ...tests, start: 9, denied: true }), [])
})

test("the time limit stops the CLI with its children, and only them", async (t) => {
  const wait = "setInterval(() => {}, 1000)"
  const bystander = spawn(process.execPath, ["-e", wait], { stdio: "ignore" })
  t.after(() => bystander.kill())
  const run = await runCli({
    command: process.execPath,
    args: [
      "-e",
      `const { spawn } = require("node:child_process")
      const child = spawn(process.execPath, ["-e", "${wait}"])
      console.log(JSON.stringify({ pid: child.pid }))
      ${wait}`,
    ],
    prompt: "ignored",
    timeoutMs: 3_000,
  })
  assert.equal(run.timedOut, true)
  const isRunning = () => {
    try {
      return process.kill(run.events[0].pid, 0)
    } catch {
      return false
    }
  }
  for (let wait = 0; wait < 50 && isRunning(); wait += 1) await delay(100)
  assert.equal(isRunning(), false)
  assert.equal(bystander.exitCode, null)
  assert.equal(bystander.signalCode, null)
})

test("two results files become one table", () => {
  const run = (pass, tokens) => ({
    case: "a",
    holdout: true,
    pass,
    toolCalls: 4,
    tokens,
    seconds: 10,
    outputChars: 2_000,
  })
  const before = summarize([run(false, 90_000), run(false, 110_000)])
  const after = summarize([run(true, 50_000), run(false, 50_000)])
  assert.match(
    table(before, after),
    /\| a \(held back\) \| 0\/2 → 1\/2 \| 4\.0 → 4\.0 \| 100k → 50k \| 10 → 10 \| 2\.0k → 2\.0k \|/
  )
})
