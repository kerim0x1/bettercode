import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

import YAML from "yaml"

import { PHONE_JOBS, REUSE_DAYS, needsPhone, phonePassed, runsOfTree, usesPhone } from "./ci-plan.mjs"

const push = (ref) => ({ GITHUB_EVENT_NAME: "push", GITHUB_REF: ref })

test("the phone jobs are left out only for files the phone app does not use", () => {
  assert.equal(
    usesPhone(["apps/ui/src/app.tsx", "apps/backend/src/index.ts", "apps/shell/main.cjs", "docs/a.md", "README.md"]),
    false
  )
  for (const file of [
    "apps/mobile/src/app/index.tsx",
    "packages/schema/src/chat.ts",
    "package.json",
    "package-lock.json",
    "apps/ui/package.json",
    ".npmrc",
    ".nvmrc",
    "tsconfig.base.json",
    "scripts/prune-build-output.mjs",
    "scripts/mobile-ios.mjs",
    ".github/workflows/ci.yml",
    ".github/actions/prepare/action.yml",
    "a-new-folder/file.ts",
  ]) {
    assert.equal(usesPhone(["docs/a.md", file]), true, file)
  }
  assert.equal(usesPhone(null), true, "an unknown difference runs them")
})

test("branches follow their files; forks, manual runs and errors always run the phone jobs", async () => {
  const docs = { changed: () => ["docs/a.md"], passedBefore: () => assert.fail("only main asks for earlier runs") }
  assert.equal(await needsPhone(push("refs/heads/feature"), docs), false)
  assert.equal(await needsPhone(push("refs/heads/feature"), { ...docs, changed: () => ["package.json"] }), true)
  assert.equal(await needsPhone(push("refs/heads/feature"), { ...docs, changed: () => null }), true)
  assert.equal(await needsPhone({ GITHUB_EVENT_NAME: "pull_request", GITHUB_REF: "refs/pull/1/merge" }, docs), true)
  assert.equal(await needsPhone({ GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/feature" }, docs), true)
})

test("main runs the phone jobs unless they passed for the same files", async () => {
  const main = push("refs/heads/main")
  const changed = () => assert.fail("main does not go by its files")
  assert.equal(await needsPhone(main, { changed, passedBefore: async () => true }), false)
  assert.equal(await needsPhone(main, { changed, passedBefore: async () => false }), true)
  assert.equal(await needsPhone(main, { changed, passedBefore: async () => Promise.reject(new Error("HTTP 502")) }), true)
})

test("a run counts for main when it is recent, has the same files and ran both phone jobs", () => {
  const now = Date.parse("2026-12-25T00:00:00Z")
  const run = { id: 7, created_at: "2026-12-24T00:00:00Z", head_commit: { tree_id: "t" } }
  const old = { ...run, created_at: new Date(now - (REUSE_DAYS + 1) * 86_400_000).toISOString() }
  const other = { ...run, head_commit: { tree_id: "other" } }
  assert.deepEqual(runsOfTree([other, old, run], { tree: "t", now }), [run])
  assert.deepEqual(runsOfTree([{ ...run, head_commit: null }], { tree: null, now }), [])

  const jobs = (android, ios) => [
    { name: "release:check (Linux x64)", conclusion: "success" },
    { name: PHONE_JOBS[0], conclusion: android },
    { name: PHONE_JOBS[1], conclusion: ios },
  ]
  assert.equal(phonePassed(jobs("success", "success")), true)
  assert.equal(phonePassed(jobs("success", "skipped")), false)
  assert.equal(phonePassed(jobs("skipped", "skipped")), false)
  assert.equal(phonePassed([]), false)
})

test("ci.yml follows the plan, and runs the phone jobs when it says nothing", () => {
  const file = path.join(import.meta.dirname, "..", ".github", "workflows", "ci.yml")
  const { jobs } = YAML.parse(fs.readFileSync(file, "utf8"))
  assert.deepEqual(PHONE_JOBS, [jobs["mobile-android"].name, jobs["mobile-ios"].name])
  for (const name of ["mobile-android", "mobile-ios"]) {
    assert.equal(jobs[name].needs, "plan", name)
    assert.ok(jobs[name].if.startsWith("needs.plan.outputs.phone != 'false' && ("), name)
    // A status function would let the job run although the plan failed.
    assert.doesNotMatch(jobs[name].if, /always\(|failure\(|cancelled\(/, name)
  }
  for (const name of ["source-check", "release-check", "node-compat"]) {
    assert.equal(jobs[name].needs, undefined, `${name} runs whatever the plan says`)
  }
  assert.deepEqual(jobs.plan.permissions, { actions: "read", contents: "read" })
})
