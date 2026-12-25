#!/usr/bin/env node

// Decides whether a CI run needs the phone app's Android and iOS jobs, and
// writes `phone` ("true" or "false") to GITHUB_OUTPUT. Whatever it cannot
// find out means that they run. Only Node built-ins: it runs without an
// install.
//
// A branch leaves them out when the phone app uses none of the files it
// changed. It is compared with where it left main, not with its previous
// push, whose phone jobs may have failed. main runs them unless they passed
// for exactly the same files before, on the branch that was merged. Pull
// requests from forks and manual runs always run them.

import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

/** Files the phone app does not use. Everything else counts as used. */
export const DESKTOP_ONLY = [
  /^apps\/(?:ui|backend|shell)\/(?!package\.json$)/,
  /^docs\//,
  /^licenses\//,
  /^[A-Za-z_]+\.md$/,
]
export const PHONE_JOBS = ["Phone app on Android (emulator)", "Phone app on iOS (simulator)"]
/** How long a passed run counts: the runner images change. */
export const REUSE_DAYS = 7

/** `files`: what changed, or null when that is not known. */
export function usesPhone(files) {
  return files === null || files.some((file) => !DESKTOP_ONLY.some((pattern) => pattern.test(file)))
}

/** The successful runs that tested these files (a Git tree) in the last days. */
export function runsOfTree(runs, { tree, now }) {
  return runs.filter(
    (run) => run.head_commit?.tree_id === tree && now - Date.parse(run.created_at) < REUSE_DAYS * 86_400_000
  )
}

/** Whether both phone jobs ran in this run and passed; skipped is not passed. */
export function phonePassed(jobs) {
  return PHONE_JOBS.every((name) => jobs.some((job) => job.name === name && job.conclusion === "success"))
}

function git(...args) {
  const result = spawnSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  return result.status === 0 ? result.stdout.trim() : null
}

/** What the branch changed since it left main, with both names of a renamed file. */
function changedFiles() {
  const base = git("merge-base", "origin/main", "HEAD")
  const names = base && git("diff", "--name-only", "--no-renames", "-z", base, "HEAD")
  return names === null ? null : names.split("\0").filter(Boolean)
}

async function api(env, route) {
  const response = await fetch(`${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/${route}`, {
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${env.GH_TOKEN}` },
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`GET ${route}: HTTP ${response.status}`)
  return response.json()
}

async function phonePassedBefore(env) {
  const tree = git("rev-parse", "HEAD^{tree}")
  const query = "event=push&status=success&per_page=100"
  const { workflow_runs: runs } = await api(env, `actions/workflows/ci.yml/runs?${query}`)
  for (const run of runsOfTree(runs, { tree, now: Date.now() })) {
    const { jobs } = await api(env, `actions/runs/${run.id}/jobs?filter=latest&per_page=100`)
    if (!phonePassed(jobs)) continue
    process.stdout.write(`The phone jobs passed for these files in ${run.html_url}\n`)
    return true
  }
  return false
}

export async function needsPhone(env, { passedBefore = phonePassedBefore, changed = changedFiles } = {}) {
  if (env.GITHUB_EVENT_NAME !== "push") return true
  try {
    return env.GITHUB_REF === "refs/heads/main" ? !(await passedBefore(env)) : usesPhone(changed())
  } catch (error) {
    process.stdout.write(`::warning::The phone jobs run: ${error.message}\n`)
    return true
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const line = `phone=${await needsPhone(process.env)}\n`
  process.stdout.write(line)
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, line)
}
