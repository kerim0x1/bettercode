import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

import YAML from "yaml"

import { SCOPES, parseOptions } from "./release-check.mjs"
import { DEFAULT_AVD, MINIMUM_XCODE, androidRequirements } from "./mobile-toolchain.mjs"

const root = path.resolve(import.meta.dirname, "..")

function readWorkflow(name) {
  return YAML.parse(fs.readFileSync(path.join(root, ".github", "workflows", name), "utf8"))
}

const runs = (job) => job.steps.map((step) => step.run ?? step.with?.script).filter(Boolean)

function workflowFiles() {
  const files = []
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) visit(file)
      else if (/\.ya?ml$/.test(entry.name)) files.push(file)
    }
  }
  visit(path.join(root, ".github", "workflows"))
  visit(path.join(root, ".github", "actions"))
  return files
}

function collectUses(node, found = []) {
  if (Array.isArray(node)) node.forEach((item) => collectUses(item, found))
  else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "uses" && typeof value === "string") found.push(value)
      else collectUses(value, found)
    }
  }
  return found
}

test("third-party actions are pinned to a full commit SHA with a version comment", () => {
  for (const file of workflowFiles()) {
    const source = fs.readFileSync(file, "utf8")
    for (const uses of collectUses(YAML.parse(source))) {
      if (uses.startsWith("./")) continue
      assert.match(uses, /^[\w.-]+\/[\w.-]+(?:\/[\w./-]+)?@[0-9a-f]{40}$/, `${path.relative(root, file)}: ${uses}`)
      const line = source.split("\n").find((candidate) => candidate.includes(uses))
      assert.match(line, /#\s*v\d+/, `${path.relative(root, file)}: ${uses} needs a "# vX.Y.Z" comment`)
    }
  }
})

test("jobs run on pinned runner images, not moving -latest labels", () => {
  for (const file of workflowFiles().filter((candidate) => candidate.includes("workflows"))) {
    const source = fs.readFileSync(file, "utf8")
    assert.doesNotMatch(source, /-latest\b/, `${path.relative(root, file)} uses a -latest runner label`)
  }
})

test("CI and release run release:check on Linux, Windows and both Mac architectures", () => {
  for (const name of ["ci.yml", "release.yml"]) {
    const workflow = YAML.parse(fs.readFileSync(path.join(root, ".github", "workflows", name), "utf8"))
    const targets = workflow.jobs["release-check"].strategy.matrix.include.map(
      ({ os, arch }) => `${os}/${arch}`
    )
    assert.deepEqual(
      targets.sort(),
      ["macos-15-intel/x64", "macos-15/arm64", "ubuntu-24.04/x64", "windows-2025/x64"],
      name
    )
  }
})

test("macOS legs turn off Spotlight before release:check builds the DMG", () => {
  for (const name of ["ci.yml", "release.yml"]) {
    const workflow = YAML.parse(fs.readFileSync(path.join(root, ".github", "workflows", name), "utf8"))
    const steps = workflow.jobs["release-check"].steps
    const spotlight = steps.findIndex((step) => step.run === "sudo mdutil -a -i off")
    assert.notEqual(spotlight, -1, `${name} turns off Spotlight`)
    assert.equal(steps[spotlight].if, "runner.os == 'macOS'", name)
    const check = steps.findIndex((step) => String(step.run ?? "").startsWith("npm run release:check"))
    assert.ok(spotlight < check, `${name} turns it off before release:check`)
  }
})

test("Windows legs keep Defender out of the checkout and the temp folders", () => {
  const prepare = YAML.parse(fs.readFileSync(path.join(root, ".github", "actions", "prepare", "action.yml"), "utf8"))
  const step = prepare.runs.steps.find((candidate) => String(candidate.run ?? "").includes("Add-MpPreference"))
  assert.ok(step, "the prepare action excludes the work folders from Defender")
  assert.equal(step.if, "runner.os == 'Windows'")
  for (const folder of ["GITHUB_WORKSPACE", "RUNNER_TEMP", "env:TEMP", "LOCALAPPDATA"]) {
    assert.match(step.run, new RegExp(folder), `it excludes ${folder}`)
  }
  // An image without Defender warns instead of failing the job.
  assert.match(step.run, /::warning::/)
})

test("publishing waits for every platform, the Node compatibility leg and the phone app", () => {
  const release = YAML.parse(fs.readFileSync(path.join(root, ".github", "workflows", "release.yml"), "utf8"))
  assert.deepEqual(release.jobs.publish.needs.sort(), [
    "mobile-android",
    "mobile-ios",
    "node-compat",
    "release-check",
    "tag",
  ])
  // A phone app job that is switched off is skipped and must not block the
  // desktop release; a failed one must.
  assert.match(release.jobs.publish.if, /!failure\(\)/)
  assert.match(release.jobs.publish.if, /!cancelled\(\)/)
  // Neither function sees a job that got no runner: it ends as "cancelled".
  for (const name of ["tag", "release-check", "node-compat"]) {
    assert.ok(release.jobs.publish.if.includes(`needs.${name}.result == 'success'`), name)
  }
  for (const name of ["mobile-android", "mobile-ios"]) {
    assert.ok(
      release.jobs.publish.if.includes(`contains(fromJSON('["success", "skipped"]'), needs.${name}.result)`),
      name
    )
  }
  const [first] = release.jobs.publish.steps
  assert.match(first.run, /actions\/runs\/\$GITHUB_RUN_ID\/jobs\?filter=latest/, "every matrix leg is checked first")
  assert.equal(release.jobs["release-check"].strategy["fail-fast"], false)
  assert.deepEqual(release.permissions, { contents: "read" })
  assert.deepEqual(release.jobs.publish.permissions, { actions: "read", contents: "write" })
})

test("the phone app joins releases only when switched on, and only tags reach its secrets", () => {
  const source = fs.readFileSync(path.join(root, ".github", "workflows", "release.yml"), "utf8")
  const release = YAML.parse(source)
  for (const name of ["mobile-android", "mobile-ios", "testflight"]) {
    assert.match(release.jobs[name].if, /vars\.BETTERC0DE_MOBILE_RELEASE == 'true'/, name)
  }
  const signing = Object.entries(release.jobs)
    .filter(([, job]) => job.environment === "release")
    .map(([name]) => name)
    .sort()
  assert.deepEqual(signing, ["mobile-android", "testflight"])
  for (const name of signing) assert.match(release.jobs[name].if, /startsWith\(github\.ref, 'refs\/tags\/v'\)/, name)
  // Secrets appear only in the jobs of the release environment.
  for (const [name, job] of Object.entries(release.jobs)) {
    if (job.environment === "release") continue
    assert.doesNotMatch(JSON.stringify(job), /secrets\./, `${name} reads a secret outside the release environment`)
  }
  assert.equal(release.jobs.testflight.needs, "publish")
  assert.deepEqual(runs(release.jobs["mobile-android"]).filter((run) => run.includes("mobile-android.mjs")), [
    "node scripts/mobile-android.mjs build --signing release",
    "node scripts/mobile-android.mjs e2e",
  ])
  const assemble = release.jobs.publish.steps.find((step) => step.name === "Assemble and verify the release")
  assert.match(assemble.env.ANDROID, /BETTERC0DE_MOBILE_RELEASE == 'true' && '--android'/)
  assert.match(assemble.run, /release:assemble -- artifacts dist-release \$ANDROID/)
})

test("the desktop legs leave the phone app to its own jobs", () => {
  for (const name of ["ci.yml", "release.yml"]) {
    const command = runs(readWorkflow(name).jobs["release-check"]).find((run) => run.includes("release:check"))
    assert.match(command, /--mobile none\b/, name)
  }
})

/** Every `release:check` a job runs, as "<runner>: <scope>" for each matrix leg. */
function scopesPerRunner(job) {
  const matrix = job.strategy.matrix
  const legs = matrix.include ?? matrix.os.map((os) => ({ os }))
  return legs.flatMap((leg) =>
    job.steps
      .filter((step) => String(step.run ?? "").startsWith("npm run release:check"))
      .filter((step) => !step.if || step.if === `matrix.os == '${leg.os}'`)
      .map((step) => {
        const command = step.run.replace(/\$\{\{ matrix\.(\w+) \}\}/g, (_, key) => leg[key]).replace(/\$\{\{.*?\}\}/g, "")
        const args = command.replace("npm run release:check --", "").trim().split(/\s+/)
        return { os: leg.os, ...parseOptions(args, {}) }
      })
  )
}

test("CI splits the release gate without leaving a part or a platform out", () => {
  const { jobs } = readWorkflow("ci.yml")
  const platforms = ["ubuntu-24.04", "windows-2025", "macos-15", "macos-15-intel"]
  const runs = [...scopesPerRunner(jobs["source-check"]), ...scopesPerRunner(jobs["release-check"])]
  const ran = (scope) => runs.filter((run) => run.scope === scope && !run.from && !run.until).map((run) => run.os)
  assert.deepEqual(ran("tests").sort(), [...platforms].sort(), "the tests run on every platform")
  assert.deepEqual(ran("platform").sort(), [...platforms].sort(), "the build and installers run on every platform")
  assert.ok(ran("static").includes("ubuntu-24.04"), "the checks of tracked files run")
  assert.deepEqual([...new Set(runs.map((run) => run.scope))].sort(), Object.keys(SCOPES).sort())

  const next = scopesPerRunner(jobs["node-compat"])
  for (const os of new Set(next.map((run) => run.os))) {
    assert.deepEqual(next.filter((run) => run.os === os).map((run) => [run.scope, run.until]), [["tests", null], ["platform", "build"]], os)
  }
})

test("a release runs the gate in one piece", () => {
  const { jobs } = readWorkflow("release.yml")
  for (const name of ["release-check", "node-compat"]) {
    for (const command of runs(jobs[name])) assert.doesNotMatch(command, /--(scope|from|skip-install)\b/, name)
  }
})

test("CI builds the phone app and runs its device tests on Android and iOS", () => {
  const ci = readWorkflow("ci.yml")
  const android = ci.jobs["mobile-android"]
  assert.equal(android["runs-on"], "ubuntu-24.04")
  assert.deepEqual(runs(android).filter((run) => run.includes("mobile-android.mjs")), [
    "node scripts/mobile-android.mjs build --signing test-key",
    "node scripts/mobile-android.mjs e2e",
  ])
  const emulator = android.steps.find((step) => step.uses?.startsWith("reactivecircus/android-emulator-runner@"))
  assert.equal(emulator.with["api-level"], androidRequirements().targetSdk, "the emulator runs the app's targetSdk")
  assert.equal(emulator.with.arch, "x86_64")
  assert.equal(emulator.with["avd-name"], DEFAULT_AVD, "the device tests only use the test AVD")

  const ios = ci.jobs["mobile-ios"]
  assert.match(ios["runs-on"], /^macos-\d+$/)
  assert.deepEqual(runs(ios).filter((run) => run.includes("mobile-ios.mjs")), ["node scripts/mobile-ios.mjs all"])
  const xcode = /Xcode_(\d+)\.[\d.]+\.app/.exec(ios.env.DEVELOPER_DIR)
  assert.ok(xcode && Number(xcode[1]) >= MINIMUM_XCODE, `iOS builds need Xcode ${MINIMUM_XCODE}+`)
})

test("CI uses no secrets, so pull requests from forks run everything", () => {
  const source = fs.readFileSync(path.join(root, ".github", "workflows", "ci.yml"), "utf8")
  assert.doesNotMatch(source, /secrets\./)
})

test("checkouts that never push keep the token out of .git/config", () => {
  for (const name of ["ci.yml", "release.yml"]) {
    const workflow = readWorkflow(name)
    for (const [jobName, job] of Object.entries(workflow.jobs)) {
      for (const step of job.steps ?? []) {
        if (!String(step.uses ?? "").startsWith("actions/checkout@")) continue
        assert.equal(step.with?.["persist-credentials"], false, `${name} ${jobName}`)
      }
    }
  }
})

test("releases read caches and never save one, which only their own tag could read", () => {
  const { jobs } = readWorkflow("release.yml")
  for (const [name, job] of Object.entries(jobs)) {
    for (const step of job.steps) {
      const uses = String(step.uses ?? "")
      if (uses.startsWith("./.github/actions/prepare")) assert.equal(step.with?.["save-caches"], "false", name)
      assert.doesNotMatch(uses, /^actions\/cache@/, name)
      if (uses.startsWith("actions/setup-node@")) assert.equal(step.with?.cache, undefined, name)
    }
  }
  for (const action of ["prepare", "prepare-android"]) {
    const { runs: composite } = YAML.parse(
      fs.readFileSync(path.join(root, ".github", "actions", action, "action.yml"), "utf8")
    )
    // Maestro's key names its version, not the lockfile: a release finds main's
    // cache under it, and a cache that was found is not saved again.
    const saving = composite.steps.filter((step) => /^actions\/cache@/.test(step.uses ?? "") && !/Maestro/.test(step.name))
    for (const step of saving) assert.match(step.if ?? "", /inputs\.save-caches == 'true'/, `${action}: ${step.name}`)
    const reading = composite.steps.filter((step) => /^actions\/cache\/restore@/.test(step.uses ?? ""))
    assert.deepEqual(
      reading.map((step) => step.with),
      saving.map((step) => step.with),
      `${action}: both name the same cache`
    )
  }
})

test("Dependabot updates the actions pinned inside the composite actions too", () => {
  const config = YAML.parse(fs.readFileSync(path.join(root, ".github", "dependabot.yml"), "utf8"))
  const actions = config.updates.find((update) => update["package-ecosystem"] === "github-actions")
  assert.ok(actions, "github-actions ecosystem is configured")
  assert.deepEqual([...actions.directories].sort(), ["/", "/.github/actions/*"])
})
