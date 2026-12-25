#!/usr/bin/env node

// Checks what a change can break: formatting and lint of the changed files,
// the type-checks of their projects, and the tests that reach them. Prints
// one line per step and, at the end, what it left to CI.
//
//   npm run check:changed                    everything since the merge-base with origin/main
//   npm run check:changed apps/ui/src/x.ts   only these files
//   npm run check:changed all-tests          every test that reaches them, not only the nearest
//
// Words instead of --flags: PowerShell drops the `--` that npm needs to pass
// a flag on.

import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { chunk, resolveBase, selectFormattableFiles } from "./check-format.mjs"

const root = path.resolve(import.meta.dirname, "..")
const cache = path.join(root, "node_modules", ".cache", "check-changed")
const NEAREST_TESTS = 20
const SHOWN_LINES = 60
const WORKERS = Number(process.env.VITEST_MAX_WORKERS) || Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 4)))
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/
const SOURCE = /\.[cm]?[jt]sx?$/
// One of these can change the result for files nobody touched.
const CONFIG = /(?:^|\/)(?:package(?:-lock)?\.json|tsconfig[^/]*\.json|[^/]+\.config\.[^/]+|\.npmrc|\.nvmrc|\.prettier(?:rc|ignore))$/
const IMPORT =
  /\b(?:import|export)\s[^"'`;]*?\bfrom\s*["']([^"'\n]+)["']|\bimport\s*["']([^"'\n]+)["']|\b(?:import|require|requireActual|importActual|mock|doMock|URL)\s*(?:<[^>]*>)?\(\s*["']([^"'\n]+)["']/g
const EXTENSIONS = ["", ".ts", ".tsx", ".d.ts", ".cjs", ".mjs", ".js", ".json", "/index.ts", "/index.tsx", "/index.js"]

/**
 * The tests that reach `changed`, nearest first, as [file, distance] pairs.
 * Follows imports, mocks and the files a test names as text. A test that is
 * itself changed, or that scans a folder with a changed file, has distance 0.
 */
export function affectedTests(changed, files, read) {
  const known = new Set(files)
  const folders = new Set()
  for (const file of files) {
    for (let folder = path.posix.dirname(file); folder !== "." && !folders.has(folder); folder = path.posix.dirname(folder)) folders.add(folder)
  }
  const byName = Map.groupBy(files, (file) => path.posix.basename(file))
  const find = (candidate) => {
    const base = path.posix.normalize(candidate)
    const hit = EXTENSIONS.map((extension) => base + extension).find((file) => known.has(file))
    if (hit || !base.endsWith(".js")) return hit
    return [".ts", ".tsx"].map((extension) => base.slice(0, -3) + extension).find((file) => known.has(file))
  }
  const resolveImport = (from, specifier) => {
    const [target] = specifier.split("?")
    if (target.startsWith(".")) return find(path.posix.join(path.posix.dirname(from), target))
    if (target.startsWith("@/")) return find(`${from.split("/").slice(0, 2).join("/")}/src/${target.slice(2)}`)
    if (target.startsWith("@betterc0de/")) {
      const [name, ...rest] = target.slice("@betterc0de/".length).split("/")
      return find(`packages/${name}/src/${rest.join("/") || "index"}`)
    }
  }
  const importers = new Map()
  const link = (target, from) => {
    if (!target || target === from) return
    if (!importers.has(target)) importers.set(target, new Set())
    importers.get(target).add(from)
  }
  const distance = new Map(changed.map((file) => [file, 0]))

  for (const file of files) {
    if (!SOURCE.test(file)) continue
    const source = read(file)
    for (const match of source.matchAll(IMPORT)) {
      if (/^(?:import|export)\s+type\b/.test(match[0])) continue
      link(resolveImport(file, match[1] ?? match[2] ?? match[3]), file)
    }
    const script = file.startsWith("scripts/")
    if (!script && !TEST_FILE.test(file)) continue
    const readsFiles = /readFile|readdir|globSync/.test(source)
    const scans = /readdir|globSync/.test(source) && /import\.meta\.(?:dirname|url)|__dirname/.test(source)
    const fromRoot = script || source.includes("../../..")
    const texts = new Set([...source.matchAll(/["'`]([\w.@][\w.@/()[\]-]*)["'`/]/g)].map((match) => match[1]))
    for (const literal of texts) {
      const text = literal.replace(/\/$/, "")
      const places = [path.posix.join(path.posix.dirname(file), text)]
      if (fromRoot) places.push(text)
      for (const place of places) {
        if (known.has(place)) link(place, file)
        // A folder the test lists, or the start of a path it reads.
        else if (folders.has(place) && TEST_FILE.test(file) && (scans || (readsFiles && text !== literal))) {
          if (changed.some((target) => target.startsWith(`${place}/`))) distance.set(file, 0)
        }
      }
      // path.join(root, "docs", "remote-access.md"): match the file name.
      const named = readsFiles || script ? (byName.get(path.posix.basename(text)) ?? []) : []
      if (named.length <= 3) for (const target of named) link(target, file)
    }
  }
  for (const [file, steps] of distance) {
    for (const importer of importers.get(file) ?? []) {
      if (!distance.has(importer)) distance.set(importer, steps + 1)
    }
  }
  return [...distance].filter(([file]) => TEST_FILE.test(file)).sort((a, b) => a[1] - b[1])
}

function git(...args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 })
  if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr?.trim() || result.error?.message}`)
  return result.stdout.split("\0").filter(Boolean)
}

const onDisk = (file) => fs.existsSync(path.join(root, file))

/** A path typed by a person: relative to where they are, or to the root. */
function repositoryPath(name, tracked) {
  const from = process.env.INIT_CWD ?? process.cwd()
  const candidates = [path.resolve(from, name), path.resolve(root, name)].map((file) => path.relative(root, file).replaceAll("\\", "/"))
  const file = candidates.find((candidate) => tracked.has(candidate) || (onDisk(candidate) && fs.statSync(path.join(root, candidate)).isFile()))
  if (!file || file.startsWith("..")) throw new Error(`Not a file of this repository: ${name}`)
  return file
}

const bin = (name, ...parts) => [process.execPath, path.join(root, "node_modules", name, ...parts)]
let failed = 0

function step(label, commands, relevant, cwd = root) {
  const started = performance.now()
  const log = path.join(cache, `${label.replaceAll(/[^\w-]+/g, "-")}.log`)
  let output = ""
  let ok = true
  for (const [command, ...args] of commands) {
    const result = spawnSync(command, args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 1 << 28,
      env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
    })
    output += (result.stdout ?? "") + (result.stderr ?? "") + (result.error?.message ?? "")
    if (result.status !== 0) ok = false
  }
  fs.writeFileSync(log, output)
  console.log(`${ok ? "ok  " : "FAIL"} ${label} (${((performance.now() - started) / 1000).toFixed(1)}s)`)
  if (ok) return true
  failed += 1
  const lines = output.split("\n").filter((line) => line.trim())
  const start = relevant ? Math.max(0, lines.findIndex((line) => relevant.test(line))) : 0
  const shown = lines.slice(start, start + SHOWN_LINES)
  console.log(shown.map((line) => `     ${line.trimEnd().slice(0, 300)}`).join("\n"))
  if (shown.length < lines.length) console.log(`     ${shown.length} of ${lines.length} lines; all of them: ${path.relative(root, log)}`)
  return false
}

function typecheck(name, configs = [`apps/${name}`]) {
  // The phone app has its own TypeScript version.
  const own = path.join(root, "apps", name, "node_modules", "typescript", "bin", "tsc")
  const tsc = fs.existsSync(own) ? [process.execPath, own] : bin("typescript", "bin", "tsc")
  // Build info makes the second run three to four times faster.
  const commands = configs.map((config, index) => [
    ...tsc, "--noEmit", "-p", config, "--incremental", "--tsBuildInfoFile", path.join(cache, `${name}-${index}.tsbuildinfo`),
  ])
  step(`types ${name}`, commands, /error TS/)
}

/** The backend's types, the shell and scripts/*.test.mjs read dist/. */
function schemaIsStale() {
  const built = fs.statSync(path.join(root, "packages/schema/dist/index.js"), { throwIfNoEntry: false })
  if (!built) return true
  const source = path.join(root, "packages/schema/src")
  return fs.readdirSync(source, { recursive: true }).some((file) => fs.statSync(path.join(source, file)).mtimeMs > built.mtimeMs)
}

function main(argv) {
  if (!fs.existsSync(path.join(root, "node_modules", "vitest"))) {
    throw new Error("No packages are installed here. Run `npm ci`, or `npm run worktree:link` in a git worktree.")
  }
  const dashed = argv.find((arg) => arg.startsWith("-")) ?? (process.env.npm_config_all_tests === undefined ? null : "--all-tests")
  if (dashed) throw new Error(`Unknown option ${dashed}. Give file names, or the word \`all-tests\` without dashes.`)

  const files = [...new Set(git("ls-files", "-z", "-c", "-o", "--exclude-standard"))]
  const names = argv.filter((arg) => arg !== "all-tests")
  let changed
  let reason = "named"
  if (names.length > 0) {
    const tracked = new Set(files)
    changed = [...new Set(names.map((name) => repositoryPath(name, tracked)))]
  } else {
    const base = resolveBase()
    reason = `since ${base.base.slice(0, 9)}, ${base.reason}`
    // Without rename detection a moved file also counts as deleted, so what
    // still imports the old path is checked.
    changed = [...new Set([...git("diff", "-z", "--name-only", "--no-renames", base.base, "--"), ...git("ls-files", "-z", "-o", "--exclude-standard")])]
  }
  const present = changed.filter(onDisk)
  const deleted = changed.length - present.length
  console.log(`${changed.length} changed file(s) (${reason})${deleted ? `, ${deleted} of them deleted` : ""}`)
  if (changed.length === 0) return

  fs.mkdirSync(cache, { recursive: true })
  const typed = (prefix) =>
    changed.some((file) => file.startsWith(prefix) && (SOURCE.test(file) || file.endsWith(".json") || !onDisk(file))) ||
    changed.includes("tsconfig.base.json")

  step("guides and versions", [
    [process.execPath, "scripts/check-contributor-contract.mjs"],
    [process.execPath, "scripts/check-workspace-versions.mjs"],
  ])
  const formattable = selectFormattableFiles(present)
  if (formattable.length > 0) {
    step("format", chunk(formattable, 80).map((batch) => [...bin("prettier", "bin", "prettier.cjs"), "--check", ...batch]), /^\[/)
  }
  const lintable = present.filter((file) => SOURCE.test(file))
  if (lintable.length > 0) {
    step("lint", chunk(lintable, 80).map((batch) => [...bin("eslint", "bin", "eslint.js"), "--quiet", "--no-warn-ignored", ...batch]))
  }

  const schema = typed("packages/schema/")
  if (schema || schemaIsStale()) {
    const built = step("build schema", [
      [process.execPath, "scripts/prune-build-output.mjs", "schema"],
      [...bin("typescript", "bin", "tsc"), "-p", "packages/schema"],
    ], /error TS/)
    if (!built) {
      console.log("Types and tests did not run: the schema has to build first.")
      return
    }
  }
  if (schema || typed("apps/backend/")) typecheck("backend")
  if (schema || typed("apps/ui/")) typecheck("ui")
  if (typed("apps/shell/")) typecheck("shell", ["apps/shell/tsconfig.gate.json"])
  if (schema || typed("apps/mobile/")) {
    typecheck("mobile", ["tsconfig.json", "tsconfig.config.json", "tsconfig.e2e.json", "tsconfig.pages.json"].map((config) => `apps/mobile/${config}`))
  }

  // Deleted files stay in the graph, or their importers would not be found.
  const read = (file) => (onDisk(file) ? fs.readFileSync(path.join(root, file), "utf8") : "")
  const reached = affectedTests(changed, [...new Set([...files, ...changed])], read).filter(([file]) => onDisk(file))
  const needsBackend = ([file]) => file.startsWith("apps/mobile/e2e/")
  const runnable = reached.filter((entry) => !needsBackend(entry))
  const always = runnable.filter(([, steps]) => steps === 0).length
  const selected = (argv.includes("all-tests") ? runnable : runnable.slice(0, Math.max(always, NEAREST_TESTS))).map(([file]) => file)
  const run = (label, command, own, cwd) => {
    if (own.length === 0) return
    step(`tests ${label} (${own.length} files)`, [[...command, ...own]], /⎯ (?:Failed|Unhandled)|^FAIL |^\s*● /, cwd)
  }
  const component = (file) => file.startsWith("apps/mobile/") && file.endsWith(".tsx")
  run(
    "vitest",
    [...bin("vitest", "vitest.mjs"), "run", `--maxWorkers=${WORKERS}`, "--silent=passed-only"],
    selected.filter((file) => file.startsWith("apps/") && !component(file))
  )
  run(
    "phone components",
    [...bin("jest", "bin", "jest.js"), "--config", "jest.config.cjs", "--silent", `--maxWorkers=${WORKERS}`, "--runTestsByPath"],
    selected.filter(component).map((file) => file.slice("apps/mobile/".length)),
    path.join(root, "apps", "mobile")
  )
  run("scripts", [process.execPath, "--test", "--test-reporter=./scripts/quiet-reporter.mjs"], selected.filter((file) => file.startsWith("scripts/")))

  console.log("Left to CI: lint of unchanged files, the production build with its size limits, the phone app's bundle, packaging, other platforms.")
  const skipped = runnable.length - selected.length
  if (skipped > 0) console.log(`Not run: ${skipped} more test files that reach this change. Add \`all-tests\` to run them.`)
  if (reached.some(needsBackend) || schema || typed("apps/backend/")) console.log("Not run: the phone app against a real backend, `npm run test:e2e:remote`.")
  const configs = changed.filter((file) => CONFIG.test(file))
  if (configs.length > 0) {
    console.log(`Configuration changed (${configs.slice(0, 3).join(", ")}${configs.length > 3 ? ", …" : ""}): it can affect files not checked here. \`npm run verify:source\` covers them.`)
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    failed += 1
  }
  if (failed > 0) process.exitCode = 1
}
