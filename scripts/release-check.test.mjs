import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import {
  MOBILE_MODES,
  SCOPES,
  STEP_IDS,
  STEP_SCRIPTS,
  assessNodeVersion,
  detectMobileToolchains,
  linkedPackagesProblem,
  parseOptions,
  parseVersion,
  planSteps,
  runningAppProblem,
  satisfiesRange,
} from "./release-check.mjs"

const root = path.resolve(import.meta.dirname, "..")
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))
const pinnedNode = fs.readFileSync(path.join(root, ".nvmrc"), "utf8").trim()

test("the release check runs its gates in the documented order", () => {
  assert.deepEqual(STEP_IDS, [
    "preflight",
    "install",
    "versions",
    "format",
    "lint",
    "typecheck",
    "test",
    "build",
    "mobile-android",
    "mobile-ios",
    "package",
    "smoke",
    "installers",
    "installer-smoke",
  ])
})

test("every npm script the release check calls exists", () => {
  const source = fs.readFileSync(path.join(root, "scripts", "release-check.mjs"), "utf8")
  const called = new Set()
  for (const match of source.matchAll(/npm\(\["run", "([^"]+)"/g)) called.add(match[1])
  for (const match of source.matchAll(/for \(const script of \[([^\]]+)\]\)/g)) {
    for (const name of match[1].matchAll(/"([^"]+)"/g)) called.add(name[1])
  }
  for (const scripts of Object.values(STEP_SCRIPTS)) for (const name of scripts) called.add(name)
  const missing = [...called].filter((script) => !(script in manifest.scripts))
  assert.deepEqual(missing, [])
  assert.ok(called.has("format:check") && called.has("typecheck:shell") && called.has("test:mobile"))
  assert.ok(called.has("mobile:check"), "the build step checks the mobile app's config and bundles")
  assert.ok(called.has("test:e2e:remote"), "the test step runs the phone app's client against a real backend")
})

test(".nvmrc pins an exact Node version inside the engines range", () => {
  assert.match(pinnedNode, /^\d+\.\d+\.\d+$/)
  assert.equal(satisfiesRange(pinnedNode, manifest.engines.node), true)
  assert.equal(
    fs.readFileSync(path.join(root, ".node-version"), "utf8").trim(),
    pinnedNode,
    ".node-version and .nvmrc must name the same version"
  )
})

test("version ranges follow the engines semantics", () => {
  assert.deepEqual(parseVersion("v22.23.2"), [22, 23, 2])
  assert.equal(parseVersion("latest"), null)

  const range = "^22.15.0 || ^24.0.0"
  assert.equal(satisfiesRange("v22.15.0", range), true)
  assert.equal(satisfiesRange("22.14.9", range), false)
  assert.equal(satisfiesRange("23.0.0", range), false)
  assert.equal(satisfiesRange("24.21.0", range), true)
  assert.equal(satisfiesRange("26.0.0", range), false)

  assert.equal(satisfiesRange("10.9.8", ">=10"), true)
  assert.equal(satisfiesRange("9.9.9", ">=10"), false)
  assert.equal(satisfiesRange("5.0.0", ">=4 <6"), true)
  assert.equal(satisfiesRange("6.0.0", ">=4 <6"), false)
  assert.throws(() => satisfiesRange("1.0.0", "~1.0.0"), /Unsupported version range/)
})

test("Node outside the range fails; off-pin fails only for strict release builds", () => {
  const base = { pinned: "22.23.2", engines: "^22.15.0 || ^24.0.0" }
  assert.equal(assessNodeVersion({ ...base, current: "v20.19.0", strict: false }).level, "error")
  assert.equal(assessNodeVersion({ ...base, current: "v22.23.2", strict: true }).level, "ok")
  assert.equal(assessNodeVersion({ ...base, current: "v22.15.0", strict: false }).level, "warn")
  assert.equal(assessNodeVersion({ ...base, current: "v22.15.0", strict: true }).level, "error")
  assert.equal(assessNodeVersion({ ...base, current: "v24.21.0", strict: false }).level, "warn")
})

test("the installer smoke defaults on in CI and off on a workstation", () => {
  assert.equal(parseOptions([], { CI: "true" }).installerSmoke, true)
  assert.equal(parseOptions([], {}).installerSmoke, false)
  assert.equal(parseOptions(["--installer-smoke"], {}).installerSmoke, true)
  assert.equal(parseOptions(["--no-installer-smoke"], { CI: "true" }).installerSmoke, false)
})

test("options reject unknown steps, reversed ranges and unsupported architectures", () => {
  assert.throws(() => parseOptions(["--until", "deploy"], {}), /--until must be one of/)
  assert.throws(() => parseOptions(["--from", "smoke", "--until", "lint"], {}), /--from must not come after/)
  assert.throws(() => parseOptions(["--arch", "ia32"], {}), /x64 or arm64/)
  assert.throws(() => parseOptions(["--until"], {}), /needs a value/)
  assert.throws(() => parseOptions(["--frobnicate"], {}), /Unknown option/)
  assert.throws(() => parseOptions(["--platform", "beos"], {}), /--platform must be one of/)
  assert.equal(parseOptions(["--platform", "mac"], {}).platform, "mac")
  assert.equal(parseOptions([], {}).platform, null)
})

test("local packaging scripts go through the release check for the host platform", () => {
  for (const name of ["package", "package:dir"]) {
    assert.match(manifest.scripts[name], /^npm run build && node scripts\/release-check\.mjs --skip-install --from package --until (installers|smoke) --mobile none$/, name)
  }
  for (const name of ["build:electron", "electron:build"]) {
    assert.equal(manifest.scripts[name], "npm run package", name)
  }
  for (const platform of ["win", "mac", "linux"]) {
    assert.equal(manifest.scripts[`build:${platform}`], `npm run package -- --platform ${platform}`)
    assert.equal(manifest.scripts[`package:dir:${platform}`], `npm run package:dir -- --platform ${platform}`)
  }
  for (const script of Object.values(manifest.scripts)) {
    assert.doesNotMatch(script, /pack-electron|vendor-workspace|restore-workspace|strip-packaging/)
  }
})

test("plans keep preflight and explain every skipped step", () => {
  const plan = planSteps(parseOptions(["--from", "lint", "--until", "build", "--skip-install"], {}))
  assert.deepEqual(
    plan.filter((step) => step.run).map((step) => step.id),
    ["preflight", "lint", "typecheck", "test", "build"]
  )
  for (const step of plan.filter((candidate) => !candidate.run)) {
    assert.ok(step.reason, `${step.id} is skipped without a reason`)
  }

  const full = planSteps(parseOptions([], { CI: "true" }), { android: null, ios: null })
  assert.equal(full.every((step) => step.run), true)
})

test("the phone app steps run where their toolchain is, and say why they do not elsewhere", () => {
  const onWindows = { android: null, ios: "iOS builds need macOS with Xcode." }
  const plan = planSteps(parseOptions([], {}), onWindows)
  const step = (id) => plan.find((candidate) => candidate.id === id)
  assert.deepEqual(step("mobile-android"), { id: "mobile-android", run: true })
  assert.deepEqual(step("mobile-ios"), {
    id: "mobile-ios",
    run: false,
    reason: "no iOS toolchain: iOS builds need macOS with Xcode.",
  })

  const noSdk = planSteps(parseOptions([], {}), { android: "The Android SDK was not found.", ios: null })
  assert.equal(noSdk.find((candidate) => candidate.id === "mobile-android").reason, "no Android toolchain: The Android SDK was not found.")
})

test("--mobile names the platforms, and a named platform is not skipped for a missing toolchain", () => {
  const missing = { android: "JDK 17 was not found.", ios: "iOS builds need macOS with Xcode." }
  const runs = (mode) =>
    planSteps(parseOptions(["--mobile", mode], {}), missing)
      .filter((step) => step.id.startsWith("mobile-") && step.run)
      .map((step) => step.id)
  // Preflight reports the missing toolchain of a platform asked for by name.
  assert.deepEqual(runs("android"), ["mobile-android"])
  assert.deepEqual(runs("ios"), ["mobile-ios"])
  assert.deepEqual(runs("all"), ["mobile-android", "mobile-ios"])
  assert.deepEqual(runs("none"), [])
  assert.deepEqual(runs("auto"), [])
  const none = planSteps(parseOptions(["--mobile", "none"], {}), missing)
  assert.equal(none.find((step) => step.id === "mobile-android").reason, "--mobile none")
  assert.deepEqual(MOBILE_MODES, ["auto", "android", "ios", "all", "none"])
  assert.throws(() => parseOptions(["--mobile", "windows-phone"], {}), /--mobile must be one of/)
})

test("the scopes together are the whole gate, and each part belongs to one", () => {
  const parts = STEP_IDS.filter((id) => !["preflight", "install", "mobile-android", "mobile-ios"].includes(id)).flatMap(
    (id) => STEP_SCRIPTS[id] ?? [id]
  )
  assert.deepEqual(Object.values(SCOPES).flat().sort(), parts.sort())

  const steps = (scope) =>
    planSteps(parseOptions(["--scope", scope], { CI: "true" }), { android: null, ios: null })
      .filter((step) => step.run)
      .map((step) => step.id)
  assert.deepEqual(steps("static"), ["preflight", "install", "versions", "format", "lint", "typecheck", "test", "build"])
  assert.deepEqual(steps("tests"), ["preflight", "install", "test"])
  assert.deepEqual(steps("platform"), ["preflight", "install", "build", "package", "smoke", "installers", "installer-smoke"])
  assert.equal(parseOptions([], {}).scope, null)
  assert.throws(() => parseOptions(["--scope", "half"], {}), /--scope must be one of/)
})

/** The npm commands a release:check runs, with a stand-in that only names them. */
function npmCommands(...args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-check-npm-"))
  try {
    const npmCli = path.join(dir, "npm-cli.js")
    fs.writeFileSync(npmCli, 'console.log(process.argv[2] === "--version" ? "10.9.8" : `NPM ${process.argv.slice(2).join(" ")}`)')
    const result = spawnSync(process.execPath, ["scripts/release-check.mjs", ...args], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, npm_execpath: npmCli },
    })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    return [...result.stdout.matchAll(/^NPM (?:run )?(.*?)\r?$/gm)].map((match) => match[1])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test("the tests use a backend compiled in the same run, and compile it once", () => {
  const builds = (commands) => commands.filter((command) => /^(?:build:backend|test:e2e:remote)\b/.test(command))
  const tests = npmCommands("--scope", "tests", "--mobile", "none")
  assert.deepEqual(tests, [
    "ci --no-audit --no-fund",
    "clean:buildinfo",
    "build:backend",
    "test:packaging",
    "test",
    "test:backend",
    "test:e2e --workspace @betterc0de/mobile",
  ])
  for (const from of ["typecheck", "test"]) {
    const commands = npmCommands("--from", from, "--until", "test", "--mobile", "none")
    assert.deepEqual(builds(commands), ["build:backend"], `--from ${from}`)
    assert.ok(commands.indexOf("build:backend") < commands.indexOf("test:packaging"), `--from ${from}`)
  }
})

test("the first build of a run starts without tsc's records, and only the first", () => {
  for (const [args, build] of [
    [["--from", "typecheck", "--until", "build"], "build:backend"],
    [["--from", "build", "--until", "build"], "build"],
  ]) {
    const commands = npmCommands(...args, "--mobile", "none")
    const cleaned = commands.filter((command) => command === "clean:buildinfo")
    assert.equal(cleaned.length, 1, args.join(" "))
    assert.equal(commands.indexOf(build), commands.indexOf("clean:buildinfo") + 1, args.join(" "))
  }
})

test("clean:buildinfo deletes the files that the two tsconfigs name", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-check-buildinfo-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const files = ["packages/schema/tsconfig.json", "apps/backend/tsconfig.build.json"].map((config) => {
    const [, name] = fs.readFileSync(path.join(root, config), "utf8").match(/"tsBuildInfoFile": "([^"]+)"/)
    const file = path.join(dir, path.dirname(config), name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, "{}")
    return file
  })
  const result = spawnSync(manifest.scripts["clean:buildinfo"], { cwd: dir, shell: true, encoding: "utf8" })
  assert.equal(result.status, 0, result.stderr)
  for (const file of files) assert.equal(fs.existsSync(file), false, file)
})

test("preflight reports a running BetterC0de only when the packaged app will be started", async () => {
  const plan = (...argv) => planSteps(parseOptions(argv, {}))
  const running = async () => ({ port: 3774 })
  assert.match(await runningAppProblem(plan(), running), /running \(port 3774\).*--until package/)
  assert.match(await runningAppProblem(plan("--from", "installer-smoke", "--installer-smoke"), running), /port 3774/)
  assert.equal(await runningAppProblem(plan(), async () => null), null)

  const unexpected = () => assert.fail("no step starts the packaged app, so nothing may be probed")
  for (const argv of [["--until", "package"], ["--scope", "tests"]]) {
    assert.equal(await runningAppProblem(plan(...argv), unexpected), null)
  }
})

test("packaging refuses packages that are links into another checkout", (t) => {
  const modules = fs.mkdtempSync(path.join(os.tmpdir(), "bc-linked-"))
  t.after(() => fs.rmSync(modules, { recursive: true, force: true }))
  const plan = (...argv) => planSteps(parseOptions(argv, {}))
  const packaging = plan("--skip-install", "--from", "package")
  assert.equal(linkedPackagesProblem(packaging, modules), null)
  const target = path.join(modules, "elsewhere")
  fs.mkdirSync(target)
  fs.symlinkSync(target, path.join(modules, "node-pty"), "junction")
  assert.match(linkedPackagesProblem(packaging, modules), /npm ci/)
  assert.equal(linkedPackagesProblem(plan(), modules), null, "`npm ci` replaces the links first")
  assert.equal(linkedPackagesProblem(plan("--until", "build"), modules), null)
})

test("toolchains are only probed for the platforms asked for", () => {
  assert.deepEqual(detectMobileToolchains("none"), { android: "not requested", ios: "not requested" })
  assert.equal(detectMobileToolchains("ios", { platform: "linux" }).android, "not requested")
  assert.equal(detectMobileToolchains("ios", { platform: "linux" }).ios, "iOS builds need macOS with Xcode.")
})

test("the phone app steps call scripts that exist", () => {
  const source = fs.readFileSync(path.join(root, "scripts", "release-check.mjs"), "utf8")
  const scripts = [...source.matchAll(/path\.join\(root, "scripts", "(mobile-[a-z]+\.mjs)"\)/g)].map((match) => match[1])
  assert.deepEqual(scripts.sort(), ["mobile-android.mjs", "mobile-ios.mjs"])
  for (const script of scripts) assert.equal(fs.existsSync(path.join(root, "scripts", script)), true, script)
})
