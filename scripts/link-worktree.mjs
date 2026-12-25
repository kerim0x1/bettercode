#!/usr/bin/env node

// Makes a new `git worktree` usable in seconds instead of a second `npm ci`
// (5 GB): links the packages installed in the main checkout and builds the
// shared schema.
//
//   npm run worktree:link          in the new worktree
//   npm run worktree:link unlink   take all links out again
//
// Only real symbolic links, never junctions: `git worktree remove` on Windows
// deletes the files behind a junction, so it would empty the main checkout's
// node_modules. Windows allows symbolic links in Developer Mode.
//
// @betterc0de/* points at this worktree. One link for all of node_modules
// would test the main checkout's packages/schema instead.
//
// Run `npm ci` here instead, which replaces the links, before changing a
// dependency or packaging: both write into the packages.

import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "..")
const WORKSPACES = ["apps/backend", "apps/mobile", "apps/shell", "apps/ui", "packages/schema", "packages/util"]
const FOLDERS = ["node_modules", ...WORKSPACES.map((workspace) => `${workspace}/node_modules`)]
const SKIP = new Set([".cache", ".tmp", ".vite", ".vite-temp", ".package-lock.json", "@betterc0de"])
// `npm run dev` rebuilds it in place when Node's version changes.
const COPY = new Set([".bin", "better-sqlite3"])

const entry = (file) => fs.lstatSync(file, { throwIfNoEntry: false })

function link(target, file) {
  if (entry(file)) return
  try {
    fs.symlinkSync(target, file, "dir")
  } catch (error) {
    if (process.platform !== "win32" || error.code !== "EPERM") throw error
    throw new Error("Windows refuses symbolic links. Turn on Developer Mode (Settings > System > For developers), or run `npm ci` here.")
  }
}

function linkFolder(source, target) {
  if (!fs.existsSync(source)) return
  if (entry(target)?.isSymbolicLink()) throw new Error(`${target} is one link to a whole folder. Run \`npm run worktree:link unlink\` first.`)
  fs.mkdirSync(target, { recursive: true })
  for (const name of fs.readdirSync(source)) {
    if (SKIP.has(name)) continue
    const from = path.join(source, name)
    const to = path.join(target, name)
    if (COPY.has(name) || !fs.statSync(from).isDirectory()) {
      if (!entry(to)) fs.cpSync(from, to, { recursive: true, dereference: name !== ".bin", verbatimSymlinks: name === ".bin" })
    } else if (name.startsWith("@")) linkFolder(from, to)
    else link(from, to)
  }
}

function unlink(folder) {
  if (entry(folder)?.isSymbolicLink()) return fs.unlinkSync(folder)
  if (!entry(folder)) return
  for (const name of fs.readdirSync(folder)) {
    const file = path.join(folder, name)
    if (entry(file).isSymbolicLink()) fs.unlinkSync(file)
    else if (name.startsWith("@")) unlink(file)
  }
}

/** Packages this branch's lockfile wants in a version that is not installed. */
function differences(source) {
  const read = (file) => JSON.parse(fs.readFileSync(file, "utf8")).packages
  const installed = read(path.join(source, "node_modules", ".package-lock.json"))
  return Object.entries(read(path.join(root, "package-lock.json")))
    .filter(([name, wanted]) => name.includes("node_modules/") && !wanted.link && !(wanted.optional && !installed[name]))
    .filter(([name, wanted]) => installed[name]?.version !== wanted.version)
    .map(([name]) => name.slice(name.lastIndexOf("node_modules/") + "node_modules/".length))
}

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" })
  if (result.status !== 0) throw new Error(`node ${args.join(" ")} failed.`)
}

function main([mode]) {
  if (mode === "unlink") {
    for (const folder of FOLDERS) unlink(path.join(root, folder))
    console.log("Links removed.")
    return
  }
  if (mode) throw new Error(`Unknown argument ${mode}. Use no argument, or \`unlink\`.`)

  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" })
  if (common.status !== 0) throw new Error(common.stderr.trim())
  const source = path.dirname(common.stdout.trim())
  if (fs.realpathSync(source) === fs.realpathSync(root)) throw new Error("This is the main checkout. Run it in a git worktree.")
  if (!fs.existsSync(path.join(source, "node_modules", ".package-lock.json"))) {
    throw new Error(`No packages are installed in ${source}. Run \`npm ci\` here instead.`)
  }
  const different = differences(source)
  if (different.length > 0) {
    throw new Error(`${different.length} package(s) of this branch are not installed in ${source} in the same version (${different.slice(0, 5).join(", ")}). Run \`npm ci\` here instead.`)
  }

  for (const folder of FOLDERS) linkFolder(path.join(source, folder), path.join(root, folder))
  const scope = path.join(root, "node_modules", "@betterc0de")
  fs.mkdirSync(scope, { recursive: true })
  for (const workspace of WORKSPACES) link(path.join(root, workspace), path.join(scope, path.basename(workspace)))

  // The git hooks folder is generated per checkout; `npm ci` would do this too.
  run(["node_modules/husky/bin.js"])
  run(["scripts/prune-build-output.mjs", "schema"])
  run(["node_modules/typescript/bin/tsc", "-p", "packages/schema"])
  console.log(`Linked the packages of ${source} and built packages/schema.`)
}

try {
  main(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
