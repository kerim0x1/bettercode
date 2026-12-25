import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

const SCRIPT = path.join(import.meta.dirname, "link-worktree.mjs")

function canLink() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "bc-symlink-"))
  try {
    fs.symlinkSync(folder, path.join(folder, "link"), "dir")
    return true
  } catch {
    return false
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
}

/** A main checkout with installed packages, and a linked git worktree. */
function setup(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bc-worktree-")))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const main = path.join(base, "main")
  const worktree = path.join(base, "tree")
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(main, file)), { recursive: true })
    fs.writeFileSync(path.join(main, file), text)
  }
  // A git hook sets GIT_DIR, which would lead to the real repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")))
  const git = (...args) => {
    const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.autocrlf=false", ...args], { cwd: main, encoding: "utf8", env })
    assert.equal(result.status, 0, result.stderr)
  }
  const packages = { "node_modules/plain": { version: "1.0.0" }, "node_modules/better-sqlite3": { version: "2.0.0" } }
  write("package-lock.json", JSON.stringify({ packages: { "": {}, ...packages, "node_modules/other-os": { version: "1.0.0", optional: true } } }))
  write(".gitignore", "node_modules\n")
  write("packages/schema/package.json", "{}")
  write("scripts/prune-build-output.mjs", "")
  write("scripts/link-worktree.mjs", fs.readFileSync(SCRIPT, "utf8"))
  git("init", "-q")
  git("add", ".")
  git("commit", "-qm", "start")
  write("node_modules/.package-lock.json", JSON.stringify({ packages }))
  for (const file of ["plain/index.js", "@scope/part/index.js", "better-sqlite3/build.node", ".bin/tool"]) write(`node_modules/${file}`, file)
  for (const file of ["husky/bin.js", "typescript/bin/tsc"]) write(`node_modules/${file}`, "")
  git("worktree", "add", "-q", "-b", "side", worktree)
  const run = (...args) => spawnSync(process.execPath, [path.join(worktree, "scripts/link-worktree.mjs"), ...args], { encoding: "utf8", env })
  return { main, worktree, run, git }
}

const isLink = (...parts) => fs.lstatSync(path.join(...parts)).isSymbolicLink()

test("links packages, and git removes the worktree without touching them", { skip: !canLink() && "no permission for symbolic links" }, (t) => {
  const { main, worktree, run, git } = setup(t)
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  assert.ok(isLink(worktree, "node_modules/plain"))
  assert.ok(isLink(worktree, "node_modules/@scope/part"))
  assert.ok(!isLink(worktree, "node_modules/better-sqlite3"))
  assert.equal(fs.realpathSync(path.join(worktree, "node_modules/@betterc0de/schema")), path.join(worktree, "packages/schema"))

  git("worktree", "remove", "--force", worktree)
  assert.ok(!fs.existsSync(worktree))
  assert.equal(fs.readFileSync(path.join(main, "node_modules/plain/index.js"), "utf8"), "plain/index.js")
  assert.equal(fs.readFileSync(path.join(main, "node_modules/@scope/part/index.js"), "utf8"), "@scope/part/index.js")
})

test("unlink takes out every link and leaves the packages", { skip: !canLink() && "no permission for symbolic links" }, (t) => {
  const { main, worktree, run } = setup(t)
  assert.equal(run().status, 0)
  assert.equal(run("unlink").status, 0)
  assert.ok(!fs.existsSync(path.join(worktree, "node_modules/plain")))
  assert.ok(fs.existsSync(path.join(main, "node_modules/plain/index.js")))
})

test("refuses a lockfile that needs other versions", (t) => {
  const { worktree, run } = setup(t)
  const file = path.join(worktree, "package-lock.json")
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('"node_modules/plain":{"version":"1.0.0"', '"node_modules/plain":{"version":"1.1.0"'))
  const result = run()
  assert.equal(result.status, 1)
  assert.match(result.stderr, /1 package\(s\).*\(plain\).*npm ci/)
  assert.ok(!fs.existsSync(path.join(worktree, "node_modules")))
})
